import { type OpcionesDeRed, descargar } from "@nodo/plugin-sdk";
import type { Hono } from "hono";

// Consultas a servicios públicos sin llave, siempre desde este servidor (la página nunca pide nada a un tercero):
// Open Food Facts (código de barras), RxNorm (nombre genérico), NHTSA (VIN y llamados a revisión), Nager.Date (festivos),
// Open-Meteo (aire) y Nominatim (lugares). Todo es un adorno: si el servicio no responde se dice y lo manual sigue sirviendo.
// Agente propio, caché, y los topes de cada servicio (Open Food Facts 15 por minuto, Nominatim 1 por segundo).

const AGENTE = "Nodo/1.0 (nodo.safloresmo.com)";

export const fuentes = {
  /** Se cambia en las pruebas: nunca sale a la red real. */
  descargar: descargar as typeof descargar,
  red: undefined as OpcionesDeRed | undefined,
  ahora: () => Date.now(),
};

const texto = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const https = (v: unknown): string | null => (typeof v === "string" && /^https:\/\/[^\s]{1,1900}$/.test(v) ? v : null);
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export class Sin extends Error {
  motivo: "no_hay" | "espera" | "sin_servicio";
  constructor(motivo: "no_hay" | "espera" | "sin_servicio", mensaje: string) {
    super(mensaje);
    this.motivo = motivo;
  }
}

// ---- lo que se pide y se guarda un rato ----
const cache = new Map<string, { hasta: number; valor: unknown }>();
async function conCache<T>(clave: string, vida: number, obtener: () => Promise<T>): Promise<T> {
  const ahora = fuentes.ahora();
  const dentro = cache.get(clave);
  if (dentro && dentro.hasta > ahora) return dentro.valor as T;
  const valor = await obtener();
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  cache.set(clave, { hasta: ahora + vida, valor });
  return valor;
}
export const vaciarCache = (): void => {
  cache.clear();
  turnos.clear();
};

const turnos = new Map<string, number[]>();
/** ¿cabe otra petición a este servicio? Ventana deslizante de todo el servidor. */
function hayTurno(servicio: string, tope: number, ventana = 60_000): boolean {
  const ahora = fuentes.ahora();
  const hechas = (turnos.get(servicio) ?? []).filter((t) => t > ahora - ventana);
  if (hechas.length >= tope) return false;
  turnos.set(servicio, [...hechas, ahora]);
  return true;
}

async function json(servicio: string, url: URL, tope?: number, ventana?: number): Promise<unknown> {
  if (tope && !hayTurno(servicio, tope, ventana)) throw new Sin("espera", "Hay muchas consultas seguidas. Espera un momento.");
  let r: Awaited<ReturnType<typeof fuentes.descargar>>;
  try {
    r = await fuentes.descargar(url, { tiempoMs: 8_000, ...fuentes.red }, { maxBytes: 800_000, parcial: false, agente: AGENTE, aceptar: "application/json" });
  } catch {
    throw new Sin("sin_servicio", "El servicio no responde ahora.");
  }
  if (r.estado === 404) throw new Sin("no_hay", "No se encontró.");
  if (r.estado !== 200) throw new Sin("sin_servicio", `El servicio respondió ${r.estado}.`);
  try {
    return JSON.parse(new TextDecoder().decode(r.cuerpo));
  } catch {
    throw new Sin("sin_servicio", "El servicio contestó algo que no se entiende.");
  }
}
const url = (base: string, params: Record<string, string>): URL => {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
};

// ---- Open Food Facts ----
export interface Producto {
  codigo: string;
  nombre: string | null;
  marca: string | null;
  cantidad: string | null;
  foto: string | null;
  /** Por cada 100 g o 100 ml. */
  nutricion: { kcal: number | null; grasa: number | null; carbohidratos: number | null; azucar: number | null; proteina: number | null; sal: number | null };
  nutriscore: string | null;
}
export function leerProducto(codigo: string, crudo: unknown): Producto | null {
  const raiz = objeto(crudo);
  const p = objeto(raiz.product);
  if (raiz.status === 0 || !Object.keys(p).length) return null;
  const n = objeto(p.nutriments);
  const marcas = texto(p.brands, 120);
  const nombre = texto(p.product_name_es, 120) ?? texto(p.product_name, 120);
  if (!nombre && !marcas) return null;
  const grado = texto(p.nutriscore_grade, 1)?.toUpperCase() ?? null;
  return {
    codigo,
    nombre,
    marca: marcas ? marcas.split(",")[0]!.trim() : null,
    cantidad: texto(p.quantity, 40),
    foto: https(p.image_front_small_url),
    nutricion: { kcal: numero(n["energy-kcal_100g"]), grasa: numero(n.fat_100g), carbohidratos: numero(n.carbohydrates_100g), azucar: numero(n.sugars_100g), proteina: numero(n.proteins_100g), sal: numero(n.salt_100g) },
    nutriscore: grado && /^[A-E]$/.test(grado) ? grado : null,
  };
}
export const producto = (codigo: string): Promise<Producto | null> =>
  conCache(`off:${codigo}`, 86_400_000, async () => {
    const crudo = await json("off", url(`https://world.openfoodfacts.org/api/v2/product/${codigo}.json`, { fields: "product_name,product_name_es,brands,quantity,image_front_small_url,nutriments,nutriscore_grade" }), 12);
    return leerProducto(codigo, crudo);
  });

// ---- RxNorm ----
export interface Medicina {
  generico: string;
  clases: string[];
}
const RX = "https://rxnav.nlm.nih.gov/REST";
const rxcuiDe = (crudo: unknown): string | null => {
  const c = objeto(crudo).approximateGroup && objeto(objeto(crudo).approximateGroup).candidate;
  return Array.isArray(c) ? (texto(objeto(c[0]).rxcui, 12) ?? null) : null;
};
export function leerNombreRx(crudo: unknown): { nombre: string | null; tipo: string | null } {
  const p = objeto(objeto(crudo).properties);
  return { nombre: texto(p.name, 120), tipo: texto(p.tty, 8) };
}
export function leerIngrediente(crudo: unknown): { rxcui: string; nombre: string } | null {
  const grupos = objeto(objeto(crudo).relatedGroup).conceptGroup;
  for (const g of Array.isArray(grupos) ? grupos : []) {
    const c = objeto(g).conceptProperties;
    const primero = objeto(Array.isArray(c) ? c[0] : null);
    const rxcui = texto(primero.rxcui, 12);
    const nombre = texto(primero.name, 120);
    if (rxcui && nombre) return { rxcui, nombre };
  }
  return null;
}
/** Solo las clases del ingrediente mismo: la respuesta trae también las de sus combinaciones. */
export function leerClases(crudo: unknown, rxcui: string): string[] {
  const lista = objeto(objeto(crudo).rxclassDrugInfoList).rxclassDrugInfo;
  const nombres = (Array.isArray(lista) ? lista : []).filter((x) => objeto(objeto(x).minConcept).rxcui === rxcui).map((x) => texto(objeto(objeto(x).rxclassMinConceptItem).className, 80)).filter((x): x is string => !!x);
  return [...new Set(nombres)].slice(0, 3);
}
export const medicina = (nombre: string): Promise<Medicina | null> =>
  conCache(`rx:${nombre.toLowerCase()}`, 43_200_000, async () => {
    const id = rxcuiDe(await json("rx", url(`${RX}/approximateTerm.json`, { term: nombre, maxEntries: "3" }), 600));
    if (!id) return null;
    const { nombre: nom, tipo } = leerNombreRx(await json("rx", new URL(`${RX}/rxcui/${id}/properties.json`), 600));
    let ingrediente = nom && tipo === "IN" ? { rxcui: id, nombre: nom } : null;
    // una marca («Tylenol») o una presentación: el genérico es su ingrediente
    ingrediente ??= leerIngrediente(await json("rx", url(`${RX}/rxcui/${id}/related.json`, { tty: "IN" }), 600));
    if (!ingrediente) return null;
    const clases = leerClases(await json("rx", url(`${RX}/rxclass/class/byRxcui.json`, { rxcui: ingrediente.rxcui, relaSource: "ATC" }), 600), ingrediente.rxcui);
    return { generico: ingrediente.nombre, clases };
  });

// ---- NHTSA ----
export interface Vehiculo {
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  motor: string | null;
  combustible: string | null;
  carroceria: string | null;
}
const bonito = (t: string | null) => (t && t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t);
export function leerVin(crudo: unknown): Vehiculo | null {
  const r = objeto(Array.isArray(objeto(crudo).Results) ? (objeto(crudo).Results as unknown[])[0] : null);
  const marca = bonito(texto(r.Make, 60));
  const modelo = texto(r.Model, 60);
  if (!marca && !modelo) return null;
  const litros = Number(r.DisplacementL);
  const cilindros = texto(r.EngineCylinders, 3);
  const anio = Number(r.ModelYear);
  return {
    marca,
    modelo,
    anio: Number.isInteger(anio) && anio > 1950 && anio < 2100 ? anio : null,
    motor: Number.isFinite(litros) && litros > 0 ? `${litros.toFixed(1)} L${cilindros ? `, ${cilindros} cilindros` : ""}` : null,
    combustible: texto(r.FuelTypePrimary, 40),
    carroceria: texto(r.BodyClass, 60),
  };
}
export const vin = (v: string): Promise<Vehiculo | null> =>
  conCache(`vin:${v}`, 604_800_000, async () => leerVin(await json("vpic", url(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${v}`, { format: "json" }), 60)));

export interface Llamado {
  campana: string;
  fecha: string | null;
  componente: string | null;
  resumen: string | null;
  remedio: string | null;
}
export function leerLlamados(crudo: unknown): Llamado[] {
  const lista = objeto(crudo).results;
  return (Array.isArray(lista) ? lista : []).slice(0, 10).flatMap((x) => {
    const r = objeto(x);
    const campana = texto(r.NHTSACampaignNumber, 20);
    return campana ? [{ campana, fecha: texto(r.ReportReceivedDate, 12), componente: texto(r.Component, 120), resumen: texto(r.Summary, 400), remedio: texto(r.Remedy, 300) }] : [];
  });
}
export const llamados = (marca: string, modelo: string, anio: number): Promise<Llamado[]> =>
  conCache(`nhtsa:${marca}|${modelo}|${anio}`, 86_400_000, async () => leerLlamados(await json("nhtsa", url("https://api.nhtsa.gov/recalls/recallsByVehicle", { make: marca, model: modelo, modelYear: String(anio) }), 60)));

// ---- Nager.Date ----
export interface Festivo {
  fecha: string;
  nombre: string;
}
export function leerFestivos(crudo: unknown): Festivo[] {
  return (Array.isArray(crudo) ? crudo : []).flatMap((x) => {
    const r = objeto(x);
    const fecha = texto(r.date, 10);
    const nombre = texto(r.localName, 100) ?? texto(r.name, 100);
    return fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) && nombre && r.global !== false ? [{ fecha, nombre }] : [];
  });
}
export const festivos = (anio: number): Promise<Festivo[]> => conCache(`nager:${anio}`, 604_800_000, async () => leerFestivos(await json("nager", new URL(`https://date.nager.at/api/v3/PublicHolidays/${anio}/MX`), 60)));

// ---- Open-Meteo ----
export interface Aire {
  indice: number;
  nivel: string;
  pm25: number | null;
  pm10: number | null;
  ozono: number | null;
  hora: string | null;
}
export const nivelDeAire = (i: number): string => (i <= 50 ? "Buena" : i <= 100 ? "Moderada" : i <= 150 ? "Dañina para personas sensibles" : i <= 200 ? "Dañina" : i <= 300 ? "Muy dañina" : "Peligrosa");
export function leerAire(crudo: unknown): Aire | null {
  const c = objeto(objeto(crudo).current);
  const indice = numero(c.us_aqi);
  return indice === null ? null : { indice: Math.round(indice), nivel: nivelDeAire(indice), pm25: numero(c.pm2_5), pm10: numero(c.pm10), ozono: numero(c.ozone), hora: texto(c.time, 20) };
}
export const aire = (lat: number, lon: number): Promise<Aire | null> => {
  const [a, o] = [lat.toFixed(2), lon.toFixed(2)];
  return conCache(`aire:${a}|${o}`, 1_800_000, async () => leerAire(await json("meteo", url("https://air-quality-api.open-meteo.com/v1/air-quality", { latitude: a, longitude: o, current: "us_aqi,pm2_5,pm10,ozone", timezone: "auto" }), 100)));
};

// ---- Nominatim ----
export interface Lugar {
  nombre: string;
  lat: number;
  lon: number;
  pais: string | null;
}
export function leerLugares(crudo: unknown): Lugar[] {
  return (Array.isArray(crudo) ? crudo : []).flatMap((x) => {
    const r = objeto(x);
    const [lat, lon] = [Number(r.lat), Number(r.lon)];
    const nombre = texto(r.display_name, 200);
    return nombre && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [{ nombre, lat, lon, pais: texto(objeto(r.address).country_code, 2)?.toUpperCase() ?? null }] : [];
  });
}
export const lugares = (q: string): Promise<Lugar[]> =>
  // 1 por segundo: aquí, una cada 1.2 s de todo el servidor; lo ya buscado sale de la caché sin gastar turno
  conCache(`osm:${q.toLowerCase()}`, 2_592_000_000, async () => leerLugares(await json("osm", url("https://nominatim.openstreetmap.org/search", { q, format: "jsonv2", limit: "3", addressdetails: "1", "accept-language": "es" }), 1, 1_200)));

// ---- la ruta ----
const entero = (v: string | undefined, min: number, max: number): number | null => {
  const n = Number(v);
  return v && Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const decimal = (v: string | undefined, max: number): number | null => {
  const n = Number(v);
  return v && Number.isFinite(n) && Math.abs(n) <= max ? n : null;
};

/** Qué se pide en cada consulta y cómo se resuelve; null es una petición mal hecha. */
export function resolver(tipo: string, q: (k: string) => string | undefined): Promise<unknown> | null {
  const t = (k: string) => q(k)?.trim();
  switch (tipo) {
    case "barras": {
      const c = t("codigo");
      return c && /^\d{8,14}$/.test(c) ? producto(c) : null;
    }
    case "medicina": {
      const n = t("nombre");
      return n && n.length >= 3 && n.length <= 60 && /^[\p{L}\p{N} .'+-]+$/u.test(n) ? medicina(n) : null;
    }
    case "vin": {
      const v = t("vin")?.toUpperCase();
      return v && /^[A-HJ-NPR-Z0-9]{17}$/.test(v) ? vin(v) : null;
    }
    case "llamados": {
      const [marca, modelo, anio] = [t("marca"), t("modelo"), entero(t("anio"), 1950, 2100)];
      return marca && modelo && anio && marca.length <= 40 && modelo.length <= 60 ? llamados(marca, modelo, anio) : null;
    }
    case "festivos": {
      const anio = entero(t("anio"), 2000, 2100);
      return anio ? festivos(anio) : null;
    }
    case "aire": {
      const [lat, lon] = [decimal(t("lat"), 90), decimal(t("lon"), 180)];
      return lat !== null && lon !== null ? aire(lat, lon) : null;
    }
    case "lugar": {
      const n = t("q");
      return n && n.length >= 3 && n.length <= 80 ? lugares(n) : null;
    }
    default:
      return null;
  }
}

export interface OpcionesConsultas {
  /** El id de la persona con sesión, o null. */
  sesion: (headers: Headers) => Promise<string | null>;
  /** Cuenta de peticiones por clave y minuto: true si aún cabe. */
  limite: (clave: string, tope: number) => boolean;
}

/** GET /api/consulta/<tipo>: con sesión; responde {ok, datos} o {ok: false, motivo, error}. Nunca guarda nada. */
export function montarConsultas(app: Hono, { sesion, limite }: OpcionesConsultas): void {
  app.get("/api/consulta/:tipo", async (c) => {
    const persona = await sesion(c.req.raw.headers);
    if (!persona) return c.json({ error: "Entra a tu cuenta." }, 401);
    if (!limite(`consulta:${persona}`, 30)) return c.json({ ok: false, motivo: "espera", error: "Hay muchas consultas seguidas. Espera un momento." });
    const pedido = resolver(c.req.param("tipo"), (k) => c.req.query(k));
    if (!pedido) return c.json({ error: "La consulta no está bien escrita." }, 400);
    c.header("cache-control", "private, no-store");
    try {
      return c.json({ ok: true, datos: await pedido });
    } catch (e) {
      return c.json(e instanceof Sin ? { ok: false, motivo: e.motivo, error: e.message } : { ok: false, motivo: "sin_servicio", error: "El servicio no responde ahora." });
    }
  });
}
