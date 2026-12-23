import { normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Carga, Comprobante, DeduccionNodo, NotaDeCotejo, ReciboNodo } from "./cotejo.ts";
import { CLAVES_DE_COTEJO } from "./cotejo-esquema.ts";
import type { Datos, Fuente, Reg } from "./leer.ts";
import { areaDe, coleccionesDeOtro } from "./origen.ts";

// Lo que el cotejo lee: los recibos de Trabajo (con el permiso de quien mira, sin escribir allá) y lo que se guardó en las
// colecciones del cotejo de esta área.

const TOPE = 20_000;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

/** Las colecciones del cotejo del área, o null si el área todavía no se ha puesto al día. */
export async function coleccionesDeCotejo(tx: Tx, area: string): Promise<Record<string, string> | null> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'impuestos' and not archived and key = any($2)", [area, CLAVES_DE_COTEJO]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  return CLAVES_DE_COTEJO.every((k) => mapa[k]) ? mapa : null;
}

export interface LineaDeRecibo {
  tipo: string;
  concepto: string;
  clave: string | null;
  grupo: string | null;
  importe: number;
}
export interface ReciboConLineas extends ReciboNodo {
  deducciones: LineaDeRecibo[];
  fuente: string | null;
}

/** La fuente de ingreso a la que va un recibo: la de su empleo por nombre o, si no, la general de nómina. */
export function fuenteDeEmpleo(fuentes: Reg<Fuente>[], empleo: string): Reg<Fuente> | undefined {
  const deNomina = fuentes.filter((f) => f.d.tipo === "nomina");
  return deNomina.find((f) => f.d.valor && normalizeConcept(f.d.valor) === normalizeConcept(empleo)) ?? deNomina.find((f) => !f.d.valor);
}

export async function leerRecibosDeTrabajo(tx: Tx, datos: Pick<Datos, "fuentes">, ejercicio: number, areaElegida: string | null): Promise<{ area: { area: string; nombre: string } | null; recibos: ReciboConLineas[] }> {
  const area = await areaDe(tx, "trabajo", areaElegida, false, []);
  if (!area) return { area: null, recibos: [] };
  const cols = await coleccionesDeOtro(tx, area.area, "trabajo", ["recibos", "conceptos", "tipos_de_concepto", "empleos"]);
  if (!cols.recibos || !cols.conceptos) return { area, recibos: [] };
  const { rows } = await tx.query("select id, version, data from records where collection_id = $1 and not archived and data->>'fecha_pago' between $2 and $3 order by data->>'fecha_pago', id limit $4", [cols.recibos, `${ejercicio}-01-01`, `${ejercicio}-12-31`, TOPE]);
  if (!rows.length) return { area, recibos: [] };
  const { rows: conceptos } = await tx.query("select data from records where collection_id = $1 and not archived and data->>'clase' = 'deduccion' and data->>'recibo' = any($2::text[])", [cols.conceptos, rows.map((r) => r.id)]);
  const grupoDeTipo = new Map<string, string | undefined>();
  if (cols.tipos_de_concepto) for (const t of (await tx.query("select data from records where collection_id = $1 and not archived", [cols.tipos_de_concepto])).rows) grupoDeTipo.set(`${t.data.clase}|${t.data.clave}`, t.data.grupo);
  const nombres = new Map<string, string>();
  if (cols.empleos) for (const e of (await tx.query("select id, data->>'nombre' as nombre from records where collection_id = $1 and not archived", [cols.empleos])).rows) nombres.set(e.id, e.nombre ?? "");
  const lineas = new Map<string, LineaDeRecibo[]>();
  for (const c of conceptos) {
    const l: LineaDeRecibo = { tipo: String(c.data.tipo), concepto: String(c.data.concepto ?? c.data.tipo), clave: txt(c.data.clave), grupo: txt(c.data.grupo) ?? grupoDeTipo.get(`deduccion|${c.data.tipo}`) ?? null, importe: num(c.data.importe) ?? 0 };
    lineas.set(c.data.recibo, [...(lineas.get(c.data.recibo) ?? []), l]);
  }
  return {
    area,
    recibos: rows.map((r) => {
      const empleo = nombres.get(r.data.empleo) ?? "";
      const ds = lineas.get(r.id) ?? [];
      return { id: r.id, version: r.version, fecha: r.data.fecha_pago, folio: txt(r.data.folio_fiscal), ganado: num(r.data.total_percepciones) ?? 0, retenido: ds.filter((l) => l.grupo === "isr").reduce((a, l) => a + l.importe, 0), moneda: r.data.moneda ?? "MXN", empleo, deducciones: ds, fuente: fuenteDeEmpleo(datos.fuentes, empleo)?.id ?? null };
    }),
  };
}

export interface Guardado {
  comprobantes: (Comprobante & { id: string })[];
  cargas: (Carga & { id: string; version: number })[];
  notas: NotaDeCotejo[];
}

export async function leerGuardado(tx: Tx, cols: Record<string, string>, ejercicio: number): Promise<Guardado> {
  const q = (col: string, filtro = "data->>'ejercicio' = $2") => tx.query(`select id, version, data from records where collection_id = $1 and not archived and ${filtro} order by id limit ${TOPE}`, [col, String(ejercicio)]);
  const c = await q(cols.cotejo_comprobantes!);
  const g = await q(cols.cotejo_cargas!);
  const n = await q(cols.cotejo_notas!);
  return {
    comprobantes: c.rows.map((r) => ({ id: r.id, uuid: r.data.uuid, fecha: r.data.fecha, tipo: r.data.tipo, monto: num(r.data.monto) ?? 0, gravado: num(r.data.gravado), exento: num(r.data.exento), isr_retenido: num(r.data.isr_retenido), uso_cfdi: txt(r.data.uso_cfdi), forma_pago: txt(r.data.forma_pago), emisor: txt(r.data.emisor), moneda: txt(r.data.moneda) ?? "MXN" })),
    cargas: g.rows.map((r) => ({ id: r.id, version: r.version, ejercicio, via: r.data.via, corte: r.data.corte, recibos: num(r.data.recibos), ganado: num(r.data.ganado), retenido: num(r.data.retenido), traido: r.data.traido })),
    notas: n.rows.map((r) => ({ id: r.id, version: r.version, clave: r.data.clave, estado: r.data.estado, sobre: txt(r.data.en_estado), fecha: r.data.fecha, etiqueta: txt(r.data.etiqueta), detalle: txt(r.data.detalle), monto: num(r.data.monto) })),
  };
}

/** Las deducciones personales (sin régimen) del ejercicio, tal como las ve el cotejo. */
export const deduccionesDelCotejo = (datos: Pick<Datos, "deducciones">, ejercicio: number): DeduccionNodo[] =>
  datos.deducciones.filter((d) => d.d.regimen === null && d.d.ejercicio === ejercicio).map((d) => ({ id: d.id, concepto: d.d.concepto, monto: d.d.monto, fecha: d.d.fecha, comprobante: d.d.comprobante }));
