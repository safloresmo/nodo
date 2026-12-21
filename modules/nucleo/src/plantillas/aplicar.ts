import { randomUUID } from "node:crypto";
import { checkBlockAgainstSchemas, collectionsOf, validateDashboard } from "@nodo/blocks";
import { DomainError, type Schema, validateCollectionSchema, validateRecord } from "@nodo/core";
import { applyChange, createArea, createCollection, createDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import type { Plantilla, PlantillaTablero } from "@nodo/plugin-sdk";

const invalido = (m: string): never => {
  throw new DomainError("invalido", m);
};
const KEY = /^[a-z][a-z0-9_]*$/;
export const MARCA = "(ejemplo)";

const sumarDias = (hoy: string, n: number): string => {
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** «hoy+3» → la fecha; «@viajes:0» → el id del primer ejemplo de esa colección; lo demás queda igual. */
export function resolverValor(v: unknown, hoy: string, ids: Map<string, string[]>, donde: string): unknown {
  if (typeof v !== "string") return v;
  const f = /^hoy(?:([+-])(\d{1,4}))?$/.exec(v);
  if (f) return f[1] ? sumarDias(hoy, (f[1] === "-" ? -1 : 1) * Number(f[2])) : hoy;
  const r = /^@([a-z][a-z0-9_]*):(\d+)$/.exec(v);
  if (!r) return v;
  const id = ids.get(r[1]!)?.[Number(r[2])];
  return id ?? invalido(`${donde}: «${v}» apunta a un ejemplo que no existe o que va después`);
}

/** Cambia las claves de colección de los bloques por los ids reales (o de prueba). */
export function resolverTablero(t: PlantillaTablero, ids: Record<string, string>): { bloques: unknown[]; orden_movil?: string[] } {
  const idDe = (clave: unknown, bloque: string) => (typeof clave === "string" && ids[clave]) || invalido(`el bloque «${bloque}» lee la colección «${String(clave)}», que la plantilla no tiene`);
  const bloques = t.bloques.map((b) => {
    const o = { ...b.opciones } as Record<string, any>;
    if (b.tipo === "tira") o.cifras = (o.cifras ?? []).map((c: Record<string, unknown>) => (c.resumen ? c : { ...c, coleccion: idDe(c.coleccion, b.id) }));
    else if (!o.resumen) o.coleccion = idDe(o.coleccion, b.id);
    return { id: b.id, tipo: b.tipo, ...(b.ancho !== undefined && { ancho: b.ancho }), ...(b.plegado && { plegado: true }), opciones: o };
  });
  return { bloques, ...(t.orden_movil && { orden_movil: t.orden_movil }) };
}

/** Lo que una plantilla puede leer de las notas del área, que nacen con ella: el esquema que siembra la base. */
export const ESQUEMA_NOTAS: Schema = validateCollectionSchema({
  campos: { clase: { tipo: "texto", etiqueta: "Clase", requerido: true, opciones: ["regla", "observacion", "pendiente", "propuesta"] }, texto: { tipo: "texto", etiqueta: "Nota", requerido: true }, vence: { tipo: "fecha", etiqueta: "Vence" } },
  orden: ["clase", "texto", "vence"],
});

const esquemaDe = (p: Plantilla, clave: string): Schema => {
  const c = p.colecciones![clave]!;
  return validateCollectionSchema({ campos: c.campos, orden: Object.keys(c.campos) });
};

/**
 * Revisa una plantilla sin tocar la base, con los mismos validadores que usa cada escritura:
 * esquemas, tableros contra esos esquemas y registros de ejemplo. Lanza `invalido` con lo que falla.
 */
export function validarPlantilla(p: Plantilla): void {
  const dice = (m: string) => `plantilla «${p.id}»: ${m}`;
  if (!p.nombre.trim() || !p.descripcion.trim()) invalido(dice("falta el nombre o la descripción"));
  if (!KEY.test(p.modulo)) invalido(dice("el módulo no es un identificador válido"));
  if (p.via) {
    if (p.colecciones || p.tableros || p.ejemplos) invalido(dice("con «via» no lleva definición propia"));
    return;
  }
  const claves = Object.keys(p.colecciones ?? {});
  const esquemas = new Map<string, Schema>();
  const ids: Record<string, string> = {};
  for (const clave of claves) {
    if (!KEY.test(clave) || clave === "notas") invalido(dice(`la clave de colección «${clave}» no vale`));
    if (!p.colecciones![clave]!.para.trim()) invalido(dice(`la colección «${clave}» no dice para qué sirve`));
    esquemas.set(clave, esquemaDe(p, clave));
    ids[clave] = randomUUID();
    for (const [k, def] of Object.entries(p.colecciones![clave]!.campos)) {
      if (!def.etiqueta) invalido(dice(`el campo «${clave}.${k}» no tiene etiqueta`));
      // una relación solo puede apuntar a una colección que ya existe cuando se crea la suya
      if (def.tipo === "relacion" && claves.indexOf(def.coleccion ?? "") > claves.indexOf(clave)) invalido(dice(`«${clave}.${k}» apunta a «${def.coleccion}», que debe ir antes en la lista`));
      if (def.tipo === "relacion" && !claves.includes(def.coleccion ?? "")) invalido(dice(`«${clave}.${k}» apunta a «${def.coleccion}», que no existe`));
    }
  }
  ids.notas = randomUUID();
  const porId = new Map([...claves.map((c) => [ids[c]!, esquemas.get(c)!] as const), [ids.notas, ESQUEMA_NOTAS] as const]);
  const nombres = new Set<string>();
  for (const t of p.tableros ?? []) {
    if (nombres.has(t.nombre)) invalido(dice(`el tablero «${t.nombre}» está repetido`));
    nombres.add(t.nombre);
    if (!t.para.trim()) invalido(dice(`el tablero «${t.nombre}» no dice qué muestra`));
    const def = validateDashboard(resolverTablero(t, ids));
    for (const b of def.bloques) checkBlockAgainstSchemas(b, (c) => porId.get(c));
    for (const b of def.bloques) if (collectionsOf(b).length === 0) invalido(dice(`el bloque «${b.id}» no lee ninguna colección`));
  }
  const fantasma = new Map<string, string[]>(claves.map((c) => [c, (p.ejemplos?.[c] ?? []).map(() => randomUUID())]));
  for (const [clave, filas] of Object.entries(p.ejemplos ?? {})) {
    if (!esquemas.has(clave)) invalido(dice(`hay ejemplos de «${clave}», que no es una colección`));
    filas.forEach((fila, i) => {
      const donde = `ejemplo ${i + 1} de «${clave}»`;
      const datos = Object.fromEntries(Object.entries(fila).map(([k, v]) => [k, resolverValor(v, "2026-01-15", fantasma, dice(donde))]));
      const r = validateRecord(esquemas.get(clave)!, datos, { create: true, unit: "centavos" });
      if (!r.ok) invalido(dice(`${donde}: ${r.errors.map((e) => e.message).join("; ")}`));
      if (!Object.values(fila).some((v) => typeof v === "string" && v.includes(MARCA))) invalido(dice(`${donde} no lleva la marca «${MARCA}»`));
    });
  }
}

export interface Aplicada {
  area: string;
  nombre: string;
  version: number;
  colecciones: Record<string, string>;
  tableros: { tablero: string; nombre: string }[];
  /** El lote de los ejemplos, para quitarlos juntos; null si no se pusieron. */
  lote: string | null;
  ejemplos: number;
  renglon: string;
}

/** Lo que un armado trae además de una plantilla: notas del área y registros que no llevan la marca de ejemplo (una copia de datos propios). */
export interface Armado extends Plantilla {
  notas?: { clase: "observacion" | "pendiente" | "propuesta"; texto: string; vence?: string }[];
  registros?: Record<string, Record<string, unknown>[]>;
}

/** Las colecciones que el área ya tiene, por clave: los bloques y las relaciones de lo nuevo pueden apuntar a ellas. */
export type Previas = Map<string, { id: string; schema: Schema }>;

export interface Colocado {
  colecciones: Record<string, string>;
  tableros: { tablero: string; nombre: string }[];
  lote: string | null;
  ejemplos: number;
  notas: number;
}

/**
 * Pone en un área las colecciones, los tableros, las notas y, si se pide, los registros de una definición, todo dentro de la
 * transacción de quien llama. Con `lote` es un armado: cada pieza lleva ese lote en el libro y `deshacer_carga` lo quita entero.
 * Sin él, solo los ejemplos llevan el suyo (así se quitan las plantillas).
 */
export async function colocar(tx: Tx, areaId: string, p: Armado, previas: Previas, o: { motivo: string; ejemplos: boolean; hoy: string; lote?: string }): Promise<Colocado> {
  const batch = o.lote;
  const colecciones: Record<string, string> = {};
  const esquemas = new Map<string, Schema>();
  for (const [clave, def] of Object.entries(p.colecciones ?? {})) {
    const schema = esquemaDe(p, clave);
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: o.motivo, batch })).id;
    esquemas.set(colecciones[clave], schema);
  }
  const ids: Record<string, string> = Object.fromEntries([...previas].map(([clave, c]) => [clave, c.id]));
  for (const c of previas.values()) esquemas.set(c.id, c.schema);
  const notasId = previas.get("notas")?.id ?? ((await tx.query("select id from collections where area_id = $1 and key = 'notas'", [areaId])).rows[0]?.id as string | undefined);
  if (notasId) {
    ids.notas = notasId;
    if (!esquemas.has(notasId)) esquemas.set(notasId, ESQUEMA_NOTAS);
  }
  const tableros: Colocado["tableros"] = [];
  for (const t of p.tableros ?? []) {
    const def = validateDashboard(resolverTablero(t, { ...ids, ...colecciones }));
    for (const b of def.bloques) checkBlockAgainstSchemas(b, (c) => esquemas.get(c));
    tableros.push({ tablero: (await createDashboard(tx, { areaId, name: t.nombre, definition: def, reason: o.motivo, batch })).id, nombre: t.nombre });
  }

  let notas = 0;
  for (const n of p.notas ?? []) {
    if (!notasId) break;
    await applyChange(tx, { collectionId: notasId, change: { kind: "create", data: { clase: n.clase, texto: n.texto, ...(n.vence ? { vence: n.vence } : {}) } }, reason: o.motivo, batch });
    notas++;
  }

  let lote: string | null = batch ?? null;
  let ejemplos = 0;
  if (o.ejemplos && (p.ejemplos || p.registros)) {
    lote ??= randomUUID();
    const creados = new Map<string, string[]>();
    for (const clave of Object.keys(p.colecciones ?? {})) {
      for (const fila of [...(p.ejemplos?.[clave] ?? []), ...(p.registros?.[clave] ?? [])]) {
        const datos = Object.fromEntries(Object.entries(fila).map(([k, v]) => [k, resolverValor(v, o.hoy, creados, `ejemplo de «${clave}»`)]));
        const hecho = await applyChange(tx, { collectionId: colecciones[clave]!, change: { kind: "create", data: datos }, reason: p.registros?.[clave]?.includes(fila) ? o.motivo : `Ejemplo de la plantilla «${p.nombre}»`, unit: "centavos", batch: lote });
        creados.set(clave, [...(creados.get(clave) ?? []), hecho.recordId]);
        ejemplos++;
      }
    }
    if (notasId && p.ejemplos) {
      await applyChange(tx, {
        collectionId: notasId,
        change: { kind: "create", data: { clase: "pendiente", texto: `Quita los datos de ejemplo cuando ya no los necesites: son los que dicen «${MARCA}» y se deshacen juntos, como una sola carga (lote ${lote}).` } },
        reason: "Aviso de la plantilla sobre sus ejemplos",
        batch,
      });
    }
  }
  return { colecciones, tableros, lote, ejemplos, notas };
}

/**
 * Crea el área, sus colecciones, sus tableros y, si se pide, los ejemplos, todo dentro de la transacción
 * de quien llama: si cualquier paso falla no queda nada. Cada paso deja su renglón en el libro.
 */
export async function aplicarPlantilla(tx: Tx, p: Plantilla, o: { espacio: string; nombre: string; motivo: string; ejemplos: boolean; hoy: string }): Promise<Aplicada> {
  const area = await createArea(tx, { workspaceId: o.espacio, name: o.nombre, module: p.modulo, reason: o.motivo });
  const r = await colocar(tx, area.id, p, new Map(), { motivo: o.motivo, ejemplos: o.ejemplos, hoy: o.hoy });
  return { area: area.id, nombre: area.snapshot.name, version: area.snapshot.version, colecciones: r.colecciones, tableros: r.tableros, lote: r.lote, ejemplos: r.ejemplos, renglon: area.ledgerId };
}
