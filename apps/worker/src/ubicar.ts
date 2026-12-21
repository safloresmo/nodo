import { DomainError } from "@nodo/core";
import { type Pool, applyChange } from "@nodo/db";
import type { Manejador } from "./cola.ts";
import { type OpcionesDeRed, descargar } from "./logos.ts";

// Ubica las casas al guardarlas (migración 0048, docs/adr/0016-ubicar.md): con OpenStreetMap (Nominatim) saca lat y lng del texto
// de dirección, colonia, municipio y zona, y con las paradas del área llena la parada más cercana de cada ruta. Solo escribe
// campos vacíos, por la puerta de escritura normal y como la persona que guardó.

export interface ConfigDeUbicar {
  pool: Pool;
  red?: OpcionesDeRed;
  /** Las pruebas apuntan a un servidor de mentira. */
  base?: string;
  /** Las pruebas no esperan de verdad. */
  dormir?: (ms: number) => Promise<void>;
}

const BASE = "https://nominatim.openstreetmap.org/search";
const AGENTE = "Nodo (https://nodo.safloresmo.com)";
const REGISTRO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TEXTOS = ["direccion", "colonia", "municipio", "zona"] as const;
const MOTIVO = "Ubicada con OpenStreetMap";

type Datos = Record<string, unknown>;
export interface Punto {
  lat: number;
  lng: number;
}
export interface Parada extends Punto {
  nombre: string;
  ruta: string;
}

export function haversineKm(a: Punto, b: Punto): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** «Ruta 5A» -> «5a»; «Ruta CENTRO» -> «centro». */
export function slugDeRuta(ruta: string): string {
  return ruta.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/^ruta\s+/, "").replace(/[^a-z0-9]/g, "");
}

const texto = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const vacio = (v: unknown): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const ruta = (o: Punto, d: Punto) => `https://www.google.com/maps/dir/?api=1&origin=${o.lat},${o.lng}&destination=${d.lat},${d.lng}&travelmode=walking`;

/** El texto que se pregunta a Nominatim: dirección (o colonia si no hay) y municipio. La zona es texto libre
 * («Colonia Uno y alrededores») que hace fallar la búsqueda: solo se usa si no hay nada más. */
export function consultaDe(d: Datos): Consulta | null {
  return consultasDe(d)[0] ?? null;
}

type Consulta = { q: string; aproximada: boolean; por?: string };

/** Las consultas en orden de precisión: la dirección, la calle sin número (OpenStreetMap casi no tiene números de casa
 * en México) y la colonia. Se prueba la siguiente solo si la anterior no da nada. */
export function consultasDe(d: Datos): Consulta[] {
  const direccion = texto(d.direccion) || direccionDeMapa(d.ubicacion);
  const municipio = texto(d.municipio);
  const con = (t: string) => [t, municipio && !normalizar(t).includes(normalizar(municipio)) ? municipio : ""].filter(Boolean).join(", ");
  const lista: Consulta[] = [];
  if (direccion) {
    lista.push({ q: con(direccion), aproximada: false });
    const calle = direccion.replace(/(^|\s)(#\s*)?\d+[a-z]?(?=[\s,]|$)/gi, "").replace(/\s+,/g, ",").replace(/\s+/g, " ").trim();
    if (calle && calle !== direccion) lista.push({ q: con(calle), aproximada: false, por: "calle" });
  }
  const colonia = texto(d.colonia);
  if (colonia || municipio) lista.push({ q: [colonia, municipio].filter(Boolean).join(", "), aproximada: true });
  else if (!direccion && texto(d.zona)) lista.push({ q: texto(d.zona), aproximada: true });
  return lista.filter((c, i) => lista.findIndex((o) => normalizar(o.q) === normalizar(c.q)) === i);
}

/** La dirección escrita en un enlace de búsqueda de mapas («…/maps/search/?api=1&query=Calle 1, Colonia, Ciudad»); no coordenadas. */
export function direccionDeMapa(v: unknown): string {
  if (typeof v !== "string") return "";
  try {
    const u = new URL(v);
    const q = (u.searchParams.get("query") ?? u.searchParams.get("q") ?? "").trim();
    return /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(q) ? "" : q;
  } catch {
    return "";
  }
}

/** La misma consulta escrita distinto (mayúsculas, acentos, espacios) es una sola en la caché. */
export const normalizar = (q: string): string => q.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Los campos de paradas que faltan por llenar, según los campos que la colección tiene y los que el registro ya trae. */
export function camposDeParadas(casa: Punto, datos: Datos, campos: Record<string, unknown>, paradas: Parada[]): Datos {
  const porRuta = new Map<string, Parada[]>();
  for (const p of paradas) if (p.ruta) porRuta.set(p.ruta, [...(porRuta.get(p.ruta) ?? []), p]);
  const patch: Datos = {};
  const cercanas: Parada[] = [];
  const poner = (k: string, v: unknown) => {
    if (k in campos && vacio(datos[k])) patch[k] = v;
  };
  for (const [nombreRuta, lista] of porRuta) {
    const slug = slugDeRuta(nombreRuta);
    if (!slug) continue;
    const cerca = lista.map((p) => ({ p, km: haversineKm(casa, p) })).sort((a, b) => a.km - b.km)[0]!;
    cercanas.push(cerca.p);
    poner(`parada_${slug}`, cerca.p.nombre);
    poner(`km_${slug}`, Math.round(cerca.km * 100) / 100);
    poner(`a_pie_${slug}`, ruta(casa, cerca.p));
  }
  if (cercanas.length === 2) {
    const [a, b] = cercanas as [Parada, Parada];
    poner("ver_ruta", `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lng}&destination=${b.lat},${b.lng}&waypoints=${casa.lat},${casa.lng}&travelmode=walking`);
  }
  return patch;
}

/** Todo lo que se escribe en un registro: coordenadas, enlace al mapa y paradas; solo donde hay un hueco. */
export function parchoDeUbicacion(datos: Datos, campos: Record<string, unknown>, hallado: Punto, paradas: Parada[]): Datos {
  const patch: Datos = {};
  if (vacio(datos.lat)) patch.lat = Number(hallado.lat.toFixed(6));
  if (vacio(datos.lng)) patch.lng = Number(hallado.lng.toFixed(6));
  const casa = { lat: Number(patch.lat ?? datos.lat), lng: Number(patch.lng ?? datos.lng) };
  if ("ubicacion" in campos && vacio(datos.ubicacion)) patch.ubicacion = `https://www.google.com/maps?q=${casa.lat},${casa.lng}`;
  return { ...patch, ...camposDeParadas(casa, datos, campos, paradas) };
}

/** Pregunta a Nominatim; null si no hay resultado. Lo transitorio (red, 429, 5xx) lanza para que la cola reintente. */
export async function buscar(q: string, config: Pick<ConfigDeUbicar, "red" | "base">, caja?: string): Promise<Punto | null> {
  const url = `${config.base ?? BASE}?format=jsonv2&limit=1&countrycodes=mx&q=${encodeURIComponent(q)}${caja ? `&viewbox=${caja}&bounded=1` : ""}`;
  const r = await descargar(url, { tiempoMs: 10_000, ...config.red }, { maxBytes: 200_000, parcial: false, agente: AGENTE, aceptar: "application/json" });
  if (r.estado !== 200) throw new Error(`Nominatim respondió ${r.estado}`);
  let lista: unknown;
  try {
    lista = JSON.parse(new TextDecoder().decode(r.cuerpo));
  } catch {
    throw new Error("Nominatim respondió algo ilegible");
  }
  const primero = Array.isArray(lista) ? (lista[0] as { lat?: unknown; lon?: unknown } | undefined) : undefined;
  const lat = Number(primero?.lat);
  const lng = Number(primero?.lon);
  return primero && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Más lejos que esto de toda parada del área, el resultado es de otro lugar con el mismo nombre. */
export const MAX_KM_DE_PARADAS = 50;

/** La caja de búsqueda alrededor de las paradas (unos 20 km de margen), en el formato de Nominatim: oeste,norte,este,sur. */
export function cajaDeParadas(ps: Punto[]): string | undefined {
  if (!ps.length) return undefined;
  const m = 0.2;
  const lats = ps.map((p) => p.lat), lngs = ps.map((p) => p.lng);
  return [Math.min(...lngs) - m, Math.max(...lats) + m, Math.max(...lngs) + m, Math.min(...lats) - m].map((x) => x.toFixed(4)).join(",");
}

export function manejadorDeUbicar(config: ConfigDeUbicar): Manejador {
  const dormir = config.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return async (t) => {
    const registro = t.key.replace(/^ubicar:/, "");
    if (!REGISTRO.test(registro)) return;
    const leer = () =>
      t.actuar(async (tx) => {
        const r = (await tx.query("select r.data, r.version, r.collection_id, r.area_id, c.schema from records r join collections c on c.id = r.collection_id where r.id = $1 and not r.archived and not c.archived", [registro])).rows[0];
        if (!r) return null;
        const paradas = (await tx.query("select p.data from records p join collections c on c.id = p.collection_id where c.area_id = $1 and c.key = 'paradas' and not c.archived and not p.archived", [r.area_id])).rows;
        return { ...r, paradas: paradas.map((p: { data: Datos }) => p.data) } as { data: Datos; version: number; collection_id: string; schema: { campos?: Record<string, { tipo?: string }> }; paradas: Datos[] };
      });
    for (let vuelta = 0; vuelta < 3; vuelta++) {
      const r = await leer();
      const campos = r?.schema.campos ?? {};
      if (!r || campos.lat?.tipo !== "numero" || campos.lng?.tipo !== "numero") return;
      let consulta: Consulta | undefined;
      const paradas = r.paradas.flatMap((d): Parada[] => (typeof d.lat === "number" && typeof d.lng === "number" && texto(d.ruta) ? [{ lat: d.lat, lng: d.lng, ruta: texto(d.ruta), nombre: texto(d.nombre) }] : []));
      let hallado: Punto | null = null;
      if (vacio(r.data.lat) || vacio(r.data.lng)) {
        for (consulta of consultasDe(r.data)) {
        const clave = normalizar(consulta.q);
        const guardada = (await t.actuar((tx) => tx.query("select * from app.ubicar_cache($1)", [clave]))).rows[0] as { hallada: boolean; lat: number; lng: number } | undefined;
        if (guardada) hallado = guardada.hallada ? { lat: guardada.lat, lng: guardada.lng } : null;
        else {
          // 1 petición por segundo en toda la instalación: la base reparte los turnos
          const espera = (await t.actuar((tx) => tx.query("select app.ubicar_turno() as ms"))).rows[0].ms as number;
          if (espera > 30_000) throw new Error("hay muchas ubicaciones en espera");
          await dormir(espera);
          hallado = await buscar(consulta.q, config, cajaDeParadas(paradas));
          if (hallado && paradas.length && Math.min(...paradas.map((p) => haversineKm(hallado!, p))) > MAX_KM_DE_PARADAS) hallado = null;
          await t.actuar((tx) => tx.query("select app.ubicar_guardar($1, $2, $3)", [clave, hallado?.lat ?? null, hallado?.lng ?? null]));
        }
        if (hallado) break;
        }
        if (!hallado) return;
      }
      const patch = parchoDeUbicacion(r.data, campos, hallado ?? { lat: Number(r.data.lat), lng: Number(r.data.lng) }, paradas);
      if (Object.keys(patch).length === 0) return;
      const motivo = !hallado ? MOTIVO : consulta?.aproximada ? `${MOTIVO} (aproximada por colonia)` : consulta?.por ? `${MOTIVO} (aproximada por ${consulta.por})` : MOTIVO;
      try {
        await t.actuar((tx) => applyChange(tx, { collectionId: r.collection_id, recordId: registro, change: { kind: "update", patch, version: r.version }, reason: motivo }));
        return;
      } catch (e) {
        // alguien guardó mientras tanto: se vuelve a leer y se escribe solo lo que siga vacío
        if (!(e instanceof DomainError && e.code === "conflicto")) throw e;
      }
    }
  };
}
