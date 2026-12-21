import { createHash, randomUUID } from "node:crypto";
import { LIMITES_DE_TABLERO, checkBlockAgainstSchemas, collectionsOf, coleccionesDelTablero, comprobarRespuesta, computeBlock, validateDashboard } from "@nodo/blocks";
import type { Schema } from "@nodo/core";
import { type BloqueNodo, type InfoColeccion, traducirTablero } from "./bloques.ts";
import { type ColeccionTraducida, traducirColeccion } from "./esquema.ts";
import type { Aviso, AreaYo, ExportacionYo, RenglonYo } from "./tipos.ts";

// El mapeo puro de la exportación de «yo» a lo que se escribe en Nodo. Sin base ni archivos: recibe lo ya leído y
// devuelve el plan, sus avisos y las cuentas con que luego se verifica.

export interface PlanColeccion extends ColeccionTraducida {
  ref: string;
  origen: { vivos: number; archivados: number };
}
export interface PlanTablero {
  ref: string;
  nombre: string;
  bloques: BloqueNodo[];
}
export interface PlanArea {
  ref: string;
  nombre: string;
  modulo: string;
  cerrada: boolean;
  colecciones: PlanColeccion[];
  tableros: PlanTablero[];
  /** Archivados en «yo» (Nodo no tiene tableros archivados) o sin ningún bloque que se pueda traducir. */
  tablerosFuera: { archivados: number; vacios: number };
  libro: RenglonYo[];
  fotos: number;
}
export interface Plan {
  fecha: string;
  areas: PlanArea[];
  avisos: Aviso[];
  omitidas: ExportacionYo["omitidas"];
}
export interface OpcionesPlan {
  /** Los registros que traen la huella de una fuente externa (Withings, Hevy, FatSecret) la conservan: la conexión de Nodo no los duplicará. */
  huellasOriginales?: boolean;
}

// el acento de Nodo lo da el módulo del área: el nombre decide si coincide con una plantilla
const MODULOS = ["salud", "casa", "trabajo", "proyectos", "deseados", "estudio", "viajes"];
const sinAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
export const moduloDe = (nombre: string): string => (MODULOS.includes(sinAcentos(nombre)) ? sinAcentos(nombre) : "libre");
export const refDe = (area: string, clave: string) => `@${area}/${clave}`;
const FUENTES_EXTERNAS = /^(withings|hevy|fatsecret|apple-health)\|/;
export const huellaDe = (id: string, original: string | null, opc: OpcionesPlan): string => (opc.huellasOriginales && original && FUENTES_EXTERNAS.test(original) ? original : `yo|registros|${id}`);

export function planDeImportacion(exp: ExportacionYo, opc: OpcionesPlan = {}): Plan {
  const avisos: Aviso[] = [];
  const aviso = (codigo: string, donde: string, detalle?: string) => void avisos.push({ codigo, donde, ...(detalle ? { detalle } : {}) });

  // 1. colecciones y registros de cada área
  const porArea = new Map<string, { area: AreaYo; colecciones: PlanColeccion[] }>();
  for (const a of exp.areas) {
    if (a.cerrada) aviso("area_cerrada_en_yo", a.id);
    const usadas = new Set<string>();
    const colecciones: PlanColeccion[] = [];
    for (const c of a.colecciones) {
      const t = traducirColeccion(a.id, c, avisos);
      let clave = t.clave;
      if (!t.existente) for (let i = 2; usadas.has(clave) || clave === "notas"; i++) clave = `${t.clave}_${i}`;
      if (clave !== t.clave) aviso("clave_repetida", `${a.id}.${c.nombre}`, clave);
      usadas.add(clave);
      const vivos = c.registros.filter((r) => !r.archivado).length;
      colecciones.push({ ...t, clave, ref: c.id, origen: { vivos, archivados: c.registros.length - vivos } });
      for (const r of t.rechazados) aviso("registros_rechazados", `${a.id}.${c.nombre}.${r.campo}`, String(r.n));
    }
    if (a.fotos) aviso("fotos_sin_importar", a.id, String(a.fotos));
    porArea.set(a.id, { area: a, colecciones });
  }

  // 2. tableros, con las colecciones ya traducidas
  const esquemas = new Map([...porArea].flatMap(([id, p]) => p.colecciones.map((c) => [refDe(id, c.clave), c.esquema] as const)));
  const buscarEn = (areaId: string, nombre: string): InfoColeccion | undefined => {
    const p = porArea.get(areaId);
    const yo = p?.area.colecciones.find((c) => c.nombre === nombre);
    const c = yo && p?.colecciones.find((x) => x.ref === yo.id);
    return c ? { ref: refDe(areaId, c.clave), esquema: c.esquema, campos: c.campos } : undefined;
  };
  const areaPorNombre = (n: string) => exp.areas.find((a) => a.id === n || sinAcentos(a.nombre) === sinAcentos(n))?.id;

  const areas: PlanArea[] = exp.areas.map((a) => {
    const { colecciones } = porArea.get(a.id)!;
    const tableros: PlanTablero[] = [];
    const fuera = { archivados: 0, vacios: 0 };
    let n = 0;
    for (const t of a.tableros) {
      n++;
      const cual = `${a.id}/tablero ${n}`;
      if (t.archivado) {
        fuera.archivados++;
        continue;
      }
      const bloques = traducirTablero(
        t.definicion,
        {
          buscar: (coleccion, area) => {
            const destino = area === undefined ? a.id : areaPorNombre(area);
            if (!destino) return undefined;
            return buscarEn(destino, coleccion);
          },
          aviso,
        },
        cual,
      ).filter((b) => {
        const mal = validarBloque(b, esquemas);
        if (mal) aviso("bloque_no_valido", `${cual}/${b.id}`, mal);
        return !mal;
      });
      const vistos = new Set<string>();
      for (const b of bloques) {
        while (vistos.has(b.id)) b.id = `${b.id}x`;
        vistos.add(b.id);
      }
      if (!bloques.length) {
        fuera.vacios++;
        continue;
      }
      // un tablero de Nodo lee a lo más LIMITES_DE_TABLERO.colecciones colecciones: los bloques seguidos que caben van juntos
      const partes: BloqueNodo[][] = [];
      let leidas = new Set<string>();
      for (const b of bloques) {
        const nuevas = new Set([...leidas, ...collectionsOf(b)]);
        if (!partes.length || nuevas.size > LIMITES_DE_TABLERO.colecciones) {
          partes.push([]);
          leidas = new Set(collectionsOf(b));
        } else leidas = nuevas;
        partes.at(-1)!.push(b);
      }
      if (partes.length > 1) aviso("tablero_repartido", cual, String(partes.length));
      const nombre = String(t.definicion.titulo ?? t.nombre);
      for (const [i, p] of partes.entries()) tableros.push({ ref: i ? `${t.id}#${i + 1}` : t.id, nombre: (i ? `${nombre.slice(0, 54)} (${i + 1})` : nombre).slice(0, 60), bloques: p });
    }
    if (fuera.archivados) aviso("tableros_archivados_sin_importar", a.id, String(fuera.archivados));
    if (fuera.vacios) aviso("tableros_sin_bloques_traducibles", a.id, String(fuera.vacios));
    return { ref: a.id, nombre: a.nombre, modulo: moduloDe(a.nombre), cerrada: a.cerrada, colecciones, tableros, tablerosFuera: fuera, libro: a.libro, fotos: a.fotos };
  });

  return { fecha: exp.fecha, areas, avisos, omitidas: exp.omitidas };
}

/** Pone el id de cada colección donde el bloque la nombraba con «@área/clave». */
export function resolverBloque(b: BloqueNodo, ids: ReadonlyMap<string, string>): BloqueNodo {
  const poner = (o: Record<string, any>): Record<string, any> => (typeof o.coleccion === "string" ? { ...o, coleccion: ids.get(o.coleccion) ?? o.coleccion } : o);
  const opciones = { ...poner(b.opciones), ...(b.tipo === "tira" ? { cifras: (b.opciones.cifras as Record<string, any>[]).map(poner) } : {}) };
  return { ...b, opciones };
}

/** null si el bloque vale; si no, por qué (con nombres de campos, nunca valores). */
export function validarBloque(b: BloqueNodo, esquemas: ReadonlyMap<string, Schema>): string | null {
  try {
    const ids = new Map<string, string>([...esquemas.keys()].map((k) => [k, randomUUID()]));
    const porId = new Map<string, Schema>([...esquemas].map(([k, e]) => [ids.get(k)!, e]));
    const [v] = validateDashboard({ bloques: [resolverBloque(b, ids)] }).bloques;
    checkBlockAgainstSchemas(v!, (c) => porId.get(c));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message.slice(0, 200) : "no vale";
  }
}

export const canonico = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canonico).join(",")}]` : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v));

/** Un resumen del contenido que no depende de ningún id: cada registro (datos y estado) en un hash, ordenados y vueltos a juntar. */
export function sumaDeControl(items: { datos: Record<string, unknown>; archivado: boolean }[]): string {
  const hashes = items.map((i) => createHash("sha256").update(canonico([i.datos, i.archivado])).digest("hex")).sort();
  return createHash("sha256").update(hashes.join("\n")).digest("hex").slice(0, 16);
}

/**
 * Calcula cada bloque de cada tablero con los registros vivos que se le darían y cuenta los que fallan. `datos`
 * da, por referencia de colección, su esquema y sus registros vivos; sirve igual con los del plan que con los de la base.
 */
export function calcularTableros(tableros: { donde: string; bloques: BloqueNodo[] }[], datos: ReadonlyMap<string, { esquema: Schema; registros: Record<string, unknown>[] }>, hoy: string): { bloques: number; errores: { donde: string; mensaje: string }[] } {
  const ids = new Map<string, string>([...datos.keys()].map((k) => [k, randomUUID()]));
  const porId = new Map<string, { esquema: Schema; registros: Record<string, unknown>[] }>([...datos].map(([k, d]) => [ids.get(k)!, d]));
  const errores: { donde: string; mensaje: string }[] = [];
  let bloques = 0;
  for (const t of tableros) {
    let def;
    try {
      def = validateDashboard({ bloques: t.bloques.map((b) => resolverBloque(b, ids)) });
    } catch (e) {
      errores.push({ donde: t.donde, mensaje: e instanceof Error ? e.message.slice(0, 200) : "no vale" });
      continue;
    }
    // los topes con que `ver_tablero` lee y responde: lo que no cabe se avisa aquí y no al abrir el tablero
    try {
      const leidas = coleccionesDelTablero(def.bloques);
      const registros = leidas.map((c) => porId.get(c)?.registros.length ?? 0);
      if (registros.some((n) => n > LIMITES_DE_TABLERO.registrosPorColeccion) || registros.reduce((a, n) => a + n, 0) > LIMITES_DE_TABLERO.registrosPorTablero) errores.push({ donde: t.donde, mensaje: "lee más registros de los que un tablero admite" });
    } catch (e) {
      errores.push({ donde: t.donde, mensaje: e instanceof Error ? e.message.slice(0, 200) : "no vale" });
    }
    const calculados: Record<string, unknown> = {};
    for (const b of def.bloques) {
      bloques++;
      const r = computeBlock(b, (c) => {
        const d = porId.get(c);
        return d && { esquema: d.esquema, registros: d.registros.map((datos, i) => ({ id: String(i), version: 1, datos, creado: "2000-01-01T00:00:00Z" })) };
      }, hoy);
      calculados[b.id] = r;
      if (r.estado !== "ok") errores.push({ donde: `${t.donde}/${b.id}`, mensaje: r.estado === "error" ? r.mensaje.slice(0, 200) : r.estado });
    }
    try {
      comprobarRespuesta(calculados);
    } catch (e) {
      errores.push({ donde: t.donde, mensaje: e instanceof Error ? e.message.slice(0, 200) : "no vale" });
    }
  }
  return { bloques, errores };
}

/** Los registros vivos y esquemas del plan, por referencia de colección, para `calcularTableros`. */
export const datosDelPlan = (plan: Plan): Map<string, { esquema: Schema; registros: Record<string, unknown>[] }> =>
  new Map(plan.areas.flatMap((a) => a.colecciones.map((c) => [refDe(a.ref, c.clave), { esquema: c.esquema, registros: c.registros.filter((r) => !r.archivado).map((r) => r.datos) }] as const)));
