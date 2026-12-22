import { type FieldDef, type FieldType, type Schema, redondeoMitad } from "@nodo/core";
import { DIAS_MAXIMOS_DE_UN_EVENTO, type Rango, type VistaDeCalendario, diasEntre, rangoVisible, tocaElRango } from "./calendario.ts";
import { checkBlockAgainstSchemas, collectionsOf, resumenesOf } from "./index.ts";

// Lo que se pinta en cada bloque, calculado en el momento a partir de los registros.
// Puro: no toca base, red ni reloj; la fecha de hoy llega como argumento.

export interface SourceRecord {
  id: string;
  version: number;
  datos: Record<string, unknown>;
  creado: string;
  /** Quién lo creó; solo lo pone quien lee en un área compartida. */
  autor?: string;
}
export interface Source {
  esquema: Schema;
  registros: SourceRecord[];
  /** Para los campos «relacion»: el texto de cada registro apuntado (su primer campo), por id. Lo arma quien lee de la base. */
  etiquetas?: Record<string, string>;
}
/** Da la colección si quien mira puede leerla; undefined si no puede o no existe. */
export type Sources = (coleccion: string) => Source | undefined;

/** Lo que da el módulo de un área a un bloque que lee un «resumen»: una cifra o una tabla ya calculadas. */
export type SummarySource =
  | { cifra: { valor: number | null; formato: Format; moneda?: string; nota?: string; meta?: number } }
  /** «periodos»: las mismas columnas en otros lapsos, para que quien mira un reparto elija cuál ver. */
  | { tabla: { columnas: Column[]; filas: FilaDeResumen[]; periodos?: { etiqueta: string; filas: FilaDeResumen[] }[]; nota?: string } }
  | { serie: { puntos: Point[]; formato: Format; moneda?: string; nombre?: string; nota?: string } };
interface FilaDeResumen {
  registro: string;
  version: number;
  valores: Record<string, unknown>;
}
/** Una ruta interna de la app («/a/…»): lo único que un resumen puede ofrecer como enlace de una parte. */
const rutaInterna = (v: unknown): string | undefined => (typeof v === "string" && /^\/a\/[^/\s]+\/[^\s:]*$/.test(v) && !v.includes("//") ? v : undefined);
export interface Point {
  fecha: string;
  valor: number;
  /** Qué pasó ese día: se marca en la línea y se lee al tocarlo. */
  detalle?: string;
}
/** Da el resumen si quien mira puede leer el área; undefined si no puede. Lanza si la clave no existe. */
export type Summaries = (clave: string, area?: string) => SummarySource | undefined;

/** «porcentaje»: el número ya viene en por ciento (10.91 es 10.91 %). */
export type Format = "dinero" | "numero" | "porcentaje";
export interface Figure {
  valor: number | null;
  formato: Format;
  moneda?: string;
  meta?: number;
  /** La minigráfica bajo la cifra: un punto por periodo. */
  serie?: Point[];
  /** Una aclaración del módulo sobre cómo se calculó la cifra. */
  nota?: string;
}
export interface Column {
  campo: string;
  etiqueta: string;
  tipo: FieldType;
  /** Solo en dinero con moneda fija. */
  moneda?: string;
}

interface Reparto {
  partes: { etiqueta: string; valor: number; enlace?: string }[];
  total: number;
  descartadas: number;
}

export type BlockData =
  | { estado: "sin_acceso" }
  | { estado: "error"; mensaje: string }
  | { estado: "ok"; tipo: "cifra" } & Figure
  | { estado: "ok"; tipo: "tira"; cifras: ({ titulo: string } & Figure)[] }
  | { estado: "ok"; tipo: "lista"; columnas: Column[]; filas: { registro: string; version: number; valores: Record<string, unknown>; autor?: string }[]; total: number }
  | { estado: "ok"; tipo: "fichas"; fichas: { registro: string; version: number; titulo: string; campos: (Column & { valor: unknown })[] }[]; total: number }
  | { estado: "ok"; tipo: "galeria"; campo_imagen: string; campo_enlace?: string; tarjetas: TarjetaDeGaleria[]; total: number }
  | { estado: "ok"; tipo: "linea"; puntos: Point[]; formato: Format; moneda?: string; meta?: number; nombre?: string; referencia?: { nombre: string; puntos: Point[] }; nota?: string }
  | { estado: "ok"; tipo: "barras"; barras: { etiqueta: string; valor: number }[]; formato: Format; moneda?: string; nota?: string }
  | { estado: "ok"; tipo: "progreso"; valor: number; meta: number; formato: Format; moneda?: string; filas?: { etiqueta: string; valor: number; meta: number | null; nota?: string }[] }
  | { estado: "ok"; tipo: "composicion"; formato: Format; moneda?: string; periodos?: ({ etiqueta: string } & Reparto)[] } & Reparto
  | { estado: "ok"; tipo: "comparacion"; periodo: "semana" | "mes"; desde: string; desde_anterior: string; actual: number[]; anterior: number[]; dia: number; formato: Format; moneda?: string }
  | { estado: "ok"; tipo: "mapa"; desde: string; hasta: string; valores: number[]; formato: Format; moneda?: string; unidad?: string }
  | { estado: "ok"; tipo: "calendario"; desde: string; hasta: string; eventos: EventoDeCalendario[]; categorias?: CategoriaDeCalendario[] };
/** Una tarjeta de la galería: la foto no viaja aquí (la web la pide al servidor por registro y campo); solo si el registro tiene una. */
export interface TarjetaDeGaleria {
  registro: string;
  version: number;
  titulo: string;
  /** El texto alternativo de la foto. */
  alt: string;
  imagen: boolean;
  enlace: string | null;
  campos: (Column & { valor: unknown })[];
}
export interface EventoDeCalendario {
  registro: string;
  version: number;
  fecha: string;
  /** El último día de un evento de varios días. */
  hasta?: string;
  titulo: string;
  /** El valor de «color_por» de este evento, si lo tiene. */
  categoria?: string;
}
/** Un valor de «color_por» con su color: 1 a 6 es de la paleta categórica; 0, el gris de «Otros». */
export interface CategoriaDeCalendario {
  nombre: string;
  clase: number;
}

type Opts = Record<string, any>;
type Block = { id: string; tipo: string; opciones: Opts };

/** Un error que se explica a quien mira; cualquier otro también acaba en un bloque de error, nunca en una excepción. */
class BlockFailure extends Error {}
const fail = (m: string): never => {
  throw new BlockFailure(m);
};

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Primer día del periodo que contiene la fecha; la semana empieza en lunes. */
function periodStart(fecha: string, periodo: "dia" | "semana" | "mes"): string {
  if (periodo === "dia") return fecha;
  if (periodo === "mes") return `${fecha.slice(0, 7)}-01`;
  const d = day(fecha);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return iso(d);
}

const isDate = (v: unknown): v is string => typeof v === "string";

function matches(r: SourceRecord, esquema: Schema, filtros: Opts[], hoy: string): boolean {
  return filtros.every((f) => {
    const def = esquema.campos[f.campo];
    const valor = r.datos[f.campo] ?? null;
    const buscado = def?.tipo === "fecha" && f.valor === "hoy" ? hoy : f.valor;
    if (f.op === "igual") return valor === buscado;
    if (valor === null || typeof valor !== typeof buscado) return false;
    return f.op === "desde" ? (valor as string | number) >= buscado : (valor as string | number) <= buscado;
  });
}

const label = (esquema: Schema, key: string) => esquema.campos[key]?.etiqueta ?? key;
// un campo «relacion» llega ya como el texto del registro apuntado
const column = (esquema: Schema, key: string): Column => {
  const { tipo, moneda } = esquema.campos[key]!;
  return { campo: key, etiqueta: label(esquema, key), tipo: tipo === "relacion" ? "texto" : tipo, ...(tipo === "dinero" && moneda ? { moneda } : {}) };
};
const shown = (f: Source, key: string, valor: unknown): unknown => (f.esquema.campos[key]?.tipo === "relacion" ? (typeof valor === "string" ? (f.etiquetas?.[valor] ?? null) : null) : (valor ?? null));
const newestFirst = (a: SourceRecord, b: SourceRecord) => (a.creado < b.creado ? 1 : a.creado > b.creado ? -1 : 0);

/** Los campos que nombra un bloque (o una cifra de una tira), para saber si alguno se ocultó. */
function namedFields(o: Opts): string[] {
  const keys = [o.campo, o.campo_etiqueta, o.campo_meta, o.campo_titulo, o.campo_imagen, o.campo_enlace, o.campo_alt, o.campo_fecha, o.campo_valor, o.orden?.campo, o.agrupar_por?.campo, o.agrupar_por?.campo_fecha, o.tendencia?.campo_fecha, ...(o.campos ?? []), ...(o.filtro ?? []).map((f: Opts) => f.campo)];
  return keys.filter((k): k is string => typeof k === "string");
}

/** La moneda de un campo de dinero: la fija, la única que traen los registros o, si hay varias, un error. */
function currencyOf(def: FieldDef | undefined, key: string, rows: SourceRecord[]): { moneda?: string } {
  if (def?.tipo !== "dinero") return {};
  if (def.moneda) return { moneda: def.moneda };
  if (!def.moneda_en) return {};
  const monedas = new Set(rows.filter((r) => r.datos[key] != null).map((r) => r.datos[def.moneda_en!]));
  if (monedas.size > 1) fail(`el campo «${key}» trae monedas distintas (${[...monedas].join(", ")}) y no se pueden sumar sin convertir`);
  const [moneda] = monedas;
  return typeof moneda === "string" ? { moneda } : {};
}

/** Un punto por día, semana o mes con la operación pedida; lo que no trae fecha o valor se ignora. */
function seriesBy(filas: SourceRecord[], o: { campo_fecha: string; campo_valor?: string | undefined; operacion: string; agrupar: "dia" | "semana" | "mes" }, formato: Format): Point[] {
  const grupos = new Map<string, SourceRecord[]>();
  for (const r of filas) {
    const fecha = r.datos[o.campo_fecha];
    if (!isDate(fecha) || (o.operacion !== "cuenta" && typeof r.datos[o.campo_valor!] !== "number")) continue;
    const p = periodStart(fecha, o.agrupar);
    const grupo = grupos.get(p);
    if (grupo) grupo.push(r);
    else grupos.set(p, [r]);
  }
  return [...grupos].sort(([x], [y]) => compare(x, y)).map(([fecha, rs]) => {
    const nums = rs.map((r) => r.datos[o.campo_valor!] as number);
    const valor = o.operacion === "cuenta" ? rs.length : o.operacion === "suma" ? nums.reduce((a, c) => a + c, 0) : o.operacion === "promedio" ? reduceMean(nums, formato) : (rs.reduce((a, c) => (newestFirst(a, c) <= 0 ? a : c)).datos[o.campo_valor!] as number);
    return { fecha, valor };
  });
}

function figure(o: Opts, fuente: Source, hoy: string): Figure {
  const filas = fuente.registros.filter((r) => matches(r, fuente.esquema, o.filtro ?? [], hoy));
  const def = o.campo ? fuente.esquema.campos[o.campo] : undefined;
  const formato: Format = def?.tipo === "dinero" && o.operacion !== "cuenta" ? "dinero" : "numero";
  const serie = o.tendencia?.campo_fecha ? seriesBy(filas, { campo_fecha: o.tendencia.campo_fecha, campo_valor: o.campo, operacion: o.operacion, agrupar: o.tendencia.agrupar }, formato).slice(-24) : undefined;
  const extra = { ...(formato === "dinero" ? currencyOf(def, o.campo, filas) : {}), ...(o.meta !== undefined ? { meta: o.meta } : {}), ...(serie ? { serie } : {}) };
  if (o.operacion === "cuenta") return { valor: filas.length, formato, ...extra };
  const con = filas.filter((r) => typeof r.datos[o.campo] === "number");
  const nums = con.map((r) => r.datos[o.campo] as number);
  let valor: number | null;
  if (o.operacion === "suma") valor = nums.reduce((a, b) => a + b, 0);
  else if (o.operacion === "promedio") valor = nums.length ? reduceMean(nums, formato) : null;
  else valor = con.length ? (con.reduce((a, b) => (newestFirst(a, b) <= 0 ? a : b)).datos[o.campo] as number) : null;
  return { valor, formato, ...extra };
}

// el dinero se guarda en centavos enteros, así que su promedio también
const reduceMean = (nums: number[], formato: Format) => {
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  return formato === "dinero" ? redondeoMitad(mean) : mean;
};

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return (a as number | string) < (b as number | string) ? -1 : 1;
}

/** Una cifra leída del resumen del módulo, con la meta del bloque si la lleva. */
function summaryFigure(o: Opts, resumenes: Summaries | undefined): Figure {
  const r = resumenes?.(o.resumen.clave, o.resumen.area);
  if (!r || !("cifra" in r)) return fail(`el resumen «${o.resumen.clave}» no es una cifra`);
  const serie = o.tendencia?.resumen ? summarySeries(o.tendencia.resumen, resumenes).puntos.slice(-24) : undefined;
  return { ...r.cifra, ...(o.meta !== undefined ? { meta: o.meta } : {}), ...(serie ? { serie } : {}) };
}

function summarySeries(ref: { clave: string; area?: string }, resumenes: Summaries | undefined): Extract<SummarySource, { serie: unknown }>["serie"] {
  const r = resumenes?.(ref.clave, ref.area);
  if (!r || !("serie" in r)) return fail(`el resumen «${ref.clave}» no es una serie`);
  return r.serie;
}

type Table = Extract<SummarySource, { tabla: unknown }>["tabla"];
function summaryTable(o: Opts, resumenes: Summaries | undefined): Table {
  const r = resumenes?.(o.resumen.clave, o.resumen.area);
  if (!r || !("tabla" in r)) return fail(`el resumen «${o.resumen.clave}» no es una tabla`);
  return r.tabla;
}

/** El formato de una columna de una tabla de resumen: dinero con su moneda, o número. */
function tableFormat(t: Table, key: string): { formato: Format; moneda?: string } {
  const col = t.columnas.find((c) => c.campo === key) ?? fail(`la tabla del resumen no tiene la columna «${key}»`);
  if (!["dinero", "numero", "entero"].includes(col.tipo)) fail(`la columna «${key}» no es numérica`);
  const moneda = t.filas.map((f) => f.valores.moneda).find((m): m is string => typeof m === "string");
  return col.tipo === "dinero" ? { formato: "dinero", ...(moneda ? { moneda } : {}) } : { formato: "numero" };
}

const number = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Las partes de un reparto: de mayor a menor, sin las que no suman (cero o negativas) y con el resto junto en «Otros». */
function split(items: { etiqueta: string; valor: number; enlace?: string }[], partes: number): Reparto {
  const validas = items.filter((p) => p.valor > 0).sort((a, b) => b.valor - a.valor || compare(a.etiqueta, b.etiqueta));
  const visibles = validas.length > partes ? [...validas.slice(0, partes - 1), { etiqueta: "Otros", valor: validas.slice(partes - 1).reduce((a, p) => a + p.valor, 0) }] : validas;
  return { partes: visibles, total: validas.reduce((a, p) => a + p.valor, 0), descartadas: items.length - validas.length };
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addDays = (fecha: string, n: number) => iso(new Date(day(fecha).getTime() + n * 86_400_000));
const addMonths = (fecha: string, n: number) => {
  const d = day(fecha);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
};

/** El acumulado día a día de un periodo, de su primer día hasta `dias`. */
function accumulate(puntos: Point[], desde: string, dias: number): number[] {
  const porDia = new Map<string, number>();
  for (const p of puntos) porDia.set(p.fecha, (porDia.get(p.fecha) ?? 0) + p.valor);
  let suma = 0;
  return Array.from({ length: dias }, (_, i) => (suma += porDia.get(addDays(desde, i)) ?? 0));
}

/** Este periodo contra el anterior, día a día. El actual llega solo hasta hoy; el anterior, entero. */
function comparePeriods(puntos: Point[], hoy: string, periodo: "semana" | "mes"): { desde: string; desde_anterior: string; actual: number[]; anterior: number[]; dia: number } {
  if (periodo === "mes") {
    const desde = `${hoy.slice(0, 7)}-01`;
    const desde_anterior = addMonths(desde, -1);
    const dia = Number(hoy.slice(8));
    return { desde, desde_anterior, dia, actual: accumulate(puntos, desde, dia), anterior: accumulate(puntos, desde_anterior, daysInMonth(Number(desde_anterior.slice(0, 4)), Number(desde_anterior.slice(5, 7)))) };
  }
  const desde = periodStart(hoy, "semana");
  const dia = (day(hoy).getUTCDay() + 6) % 7 + 1;
  return { desde, desde_anterior: addDays(desde, -7), dia, actual: accumulate(puntos, desde, dia), anterior: accumulate(puntos, addDays(desde, -7), 7) };
}

/** Los valores de cada día desde el lunes de hace `semanas` semanas hasta hoy. */
function heat(puntos: Point[], hoy: string, semanas: number): { desde: string; hasta: string; valores: number[] } {
  const desde = periodStart(addDays(hoy, -(semanas - 1) * 7), "semana");
  const dias = (day(hoy).getTime() - day(desde).getTime()) / 86_400_000 + 1;
  const porDia = new Map<string, number>();
  for (const p of puntos) porDia.set(p.fecha, (porDia.get(p.fecha) ?? 0) + p.valor);
  return { desde, hasta: hoy, valores: Array.from({ length: dias }, (_, i) => porDia.get(addDays(desde, i)) ?? 0) };
}

const pointsOf = (filas: SourceRecord[], o: Opts): Point[] =>
  filas.flatMap((r) => {
    const fecha = r.datos[o.campo_fecha];
    const valor = o.campo_valor ? r.datos[o.campo_valor] : 1;
    return isDate(fecha) && typeof valor === "number" ? [{ fecha, valor }] : [];
  });

const withCurrency = (formato: Format, moneda: string | undefined): { moneda?: string } => (formato === "dinero" && moneda ? { moneda } : {});

/** Las gráficas que leen una serie o una tabla ya calculadas por el módulo del área. */
function buildFromSummary(b: Block, resumenes: Summaries | undefined, hoy: string): BlockData {
  const o = b.opciones;
  const rows = (t: Pick<Table, "filas">, etiqueta: string, valor: string) => t.filas.map((f) => ({ etiqueta: String(f.valores[etiqueta] ?? ""), valor: number(f.valores[valor]) ?? 0 }));
  switch (b.tipo) {
    case "linea": {
      const s = summarySeries(o.resumen, resumenes);
      const ordenados = (xs: Point[]) => [...xs].sort((x, y) => compare(x.fecha, y.fecha));
      const ref = o.referencia ? { nombre: o.referencia.nombre ?? "Referencia", puntos: ordenados(summarySeries(o.referencia.resumen, resumenes).puntos) } : undefined;
      return { estado: "ok", tipo: "linea", puntos: ordenados(s.puntos), formato: s.formato, ...withCurrency(s.formato, s.moneda), ...(o.meta !== undefined ? { meta: o.meta } : {}), ...(o.nombre ?? s.nombre ? { nombre: (o.nombre ?? s.nombre) as string } : {}), ...(ref ? { referencia: ref } : {}), ...(s.nota ? { nota: s.nota } : {}) };
    }
    case "comparacion": {
      const s = summarySeries(o.resumen, resumenes);
      return { estado: "ok", tipo: "comparacion", periodo: o.periodo ?? "mes", ...comparePeriods(s.puntos, hoy, o.periodo ?? "mes"), formato: s.formato, ...withCurrency(s.formato, s.moneda) };
    }
    case "mapa": {
      const s = summarySeries(o.resumen, resumenes);
      return { estado: "ok", tipo: "mapa", ...heat(s.puntos, hoy, o.semanas ?? 12), formato: s.formato, ...withCurrency(s.formato, s.moneda), ...(o.unidad ? { unidad: o.unidad } : {}) };
    }
    case "barras": {
      const t = summaryTable(o, resumenes);
      const { formato, moneda } = tableFormat(t, o.campo_valor);
      return { estado: "ok", tipo: "barras", barras: rows(t, o.campo_etiqueta, o.campo_valor).slice(0, o.limite ?? 12), formato, ...withCurrency(formato, moneda), ...(t.nota ? { nota: t.nota } : {}) };
    }
    case "composicion": {
      const t = summaryTable(o, resumenes);
      const { formato, moneda } = tableFormat(t, o.campo_valor);
      // el enlace de cada parte lo ofrece el resumen del módulo; «Otros» junta varias y no lleva
      const conEnlace = (x: Pick<Table, "filas">) => rows(x, o.campo_etiqueta, o.campo_valor).map((p, i) => { const enlace = rutaInterna(x.filas[i]!.valores.enlace); return enlace ? { ...p, enlace } : p; });
      const reparto = (x: Pick<Table, "filas">) => split(conEnlace(x), o.partes ?? 6);
      return { estado: "ok", tipo: "composicion", ...reparto(t), formato, ...withCurrency(formato, moneda), ...(t.periodos ? { periodos: t.periodos.map((p) => ({ etiqueta: p.etiqueta, ...reparto(p) })) } : {}) };
    }
    default: {
      // progreso: una sola cifra contra su meta, o una tabla con una meta por fila
      if (!o.campo_etiqueta) {
        const f = summaryFigure(o, resumenes);
        return { estado: "ok", tipo: "progreso", valor: f.valor ?? 0, meta: o.meta, formato: f.formato, ...withCurrency(f.formato, f.moneda) };
      }
      const t = summaryTable(o, resumenes);
      const { formato, moneda } = tableFormat(t, o.campo_valor);
      // la frase puede llevar importes: solo va con cifras de dinero, que un enlace público sin montos oculta enteras
      const filas = t.filas.map((f) => ({ etiqueta: String(f.valores[o.campo_etiqueta] ?? ""), valor: number(f.valores[o.campo_valor]) ?? 0, meta: number(f.valores[o.campo_meta]), ...(formato === "dinero" && typeof f.valores.nota_de_avance === "string" ? { nota: f.valores.nota_de_avance } : {}) }));
      const conMeta = filas.filter((f) => f.meta !== null && f.meta > 0);
      // la suma de metas de monedas distintas no significa nada: se falla, como con una colección
      const monedas = new Set(t.filas.filter((f) => (number(f.valores[o.campo_meta]) ?? 0) > 0).map((f) => f.valores.moneda).filter((m): m is string => typeof m === "string"));
      if (formato === "dinero" && monedas.size > 1) fail(`las filas traen monedas distintas (${[...monedas].join(", ")}) y no se pueden sumar sin convertir`);
      return { estado: "ok", tipo: "progreso", valor: conMeta.reduce((a, f) => a + f.valor, 0), meta: conMeta.reduce((a, f) => a + f.meta!, 0), formato, ...withCurrency(formato, [...monedas][0] ?? moneda), filas };
    }
  }
}

/**
 * Los eventos de un calendario que caen en un rango: el pedido (`ventana`) o, sin él, lo que ve la vista inicial alrededor de
 * `hoy` (el mes con las semanas enteras que toca, la semana o las seis semanas de la agenda). Sale de una colección o de una
 * tabla de resumen. Un evento con «campo_hasta» dura varios días. Con «color_por» cada valor recibe una clase de color: el orden es
 * el de «categorias», el de las opciones del campo o el alfabético, y los que pasan de seis quedan en gris (clase 0).
 */
function buildCalendar(o: Opts, hoy: string, ventana: Rango | undefined, filas: SourceRecord[], f?: Source): BlockData {
  const visible = rangoVisible((o.vista ?? "mes") as VistaDeCalendario, hoy, o.semana_inicia ?? "lunes");
  const rango = ventana ?? visible.ventana;
  const periodo = ventana ?? visible.periodo;
  const hallados: { e: EventoDeCalendario; r: SourceRecord }[] = [];
  for (const r of filas) {
    const fecha = r.datos[o.campo_fecha];
    if (!isDate(fecha)) continue;
    const fin = o.campo_hasta ? r.datos[o.campo_hasta] : undefined;
    const largo = isDate(fin) && fin > fecha && diasEntre(fin, fecha) < DIAS_MAXIMOS_DE_UN_EVENTO;
    const crudo = o.color_por ? r.datos[o.color_por] : undefined;
    const categoria = o.color_por ? String((f ? shown(f, o.color_por, crudo) : crudo) ?? "") : "";
    const e: EventoDeCalendario = { registro: r.id, version: r.version, fecha, ...(largo ? { hasta: fin as string } : {}), titulo: String((f ? shown(f, o.campo_titulo, r.datos[o.campo_titulo]) : r.datos[o.campo_titulo]) ?? ""), ...(categoria ? { categoria } : {}) };
    if (tocaElRango(e, rango)) hallados.push({ e, r });
  }
  hallados.sort((x, y) => compare(x.e.fecha, y.e.fecha) || compare(y.e.hasta ?? y.e.fecha, x.e.hasta ?? x.e.fecha) || newestFirst(y.r, x.r));
  const eventos = hallados.map((h) => h.e);
  const presentes = [...new Set(eventos.flatMap((e) => (e.categoria ? [e.categoria] : [])))];
  if (!o.color_por || !presentes.length) return { estado: "ok", tipo: "calendario", desde: periodo.desde, hasta: periodo.hasta, eventos };
  const orden: string[] = o.categorias ?? (f?.esquema.campos[o.color_por]?.opciones as string[] | undefined) ?? [...presentes].sort((a, b) => a.localeCompare(b, "es"));
  const lugar = (n: string) => (orden.includes(n) ? orden.indexOf(n) : 99);
  const categorias: CategoriaDeCalendario[] = [...presentes].sort((a, b) => lugar(a) - lugar(b) || a.localeCompare(b, "es")).map((nombre) => {
    const i = orden.indexOf(nombre);
    return { nombre, clase: i >= 0 && i < 6 ? i + 1 : 0 };
  });
  return { estado: "ok", tipo: "calendario", desde: periodo.desde, hasta: periodo.hasta, eventos, categorias };
}

function build(b: Block, fuente: (c: string) => Source, hoy: string, resumenes?: Summaries, ventana?: Rango): BlockData {
  const o = b.opciones;
  if (b.tipo === "tira") {
    const cifras = (o.cifras as Opts[]).map((c, i) => ({ titulo: c.titulo ?? `Cifra ${i + 1}`, ...(c.resumen ? summaryFigure(c, resumenes) : figure(c, fuente(c.coleccion), hoy)) }));
    return { estado: "ok", tipo: "tira", cifras };
  }
  if (o.resumen && ["linea", "barras", "progreso", "composicion", "comparacion", "mapa"].includes(b.tipo)) return buildFromSummary(b, resumenes, hoy);
  if (o.resumen && b.tipo === "calendario") return buildCalendar(o, hoy, ventana, (() => {
    const r = resumenes?.(o.resumen.clave, o.resumen.area);
    if (!r || !("tabla" in r)) return fail(`el resumen «${o.resumen.clave}» no es una tabla`);
    for (const k of [o.campo_fecha, o.campo_titulo, o.campo_hasta, o.color_por]) if (k !== undefined && !r.tabla.columnas.some((c) => c.campo === k)) fail(`el resumen «${o.resumen.clave}» no tiene la columna «${k}»`);
    return r.tabla.filas.map((x) => ({ id: x.registro, version: x.version, datos: x.valores, creado: "" }));
  })(), undefined);
  if (o.resumen) {
    if (b.tipo === "cifra") return { estado: "ok", tipo: "cifra", ...summaryFigure(o, resumenes) };
    const r = resumenes?.(o.resumen.clave, o.resumen.area);
    if (!r || !("tabla" in r)) return fail(`el resumen «${o.resumen.clave}» no es una tabla`);
    const columnas = (o.campos as string[]).map((k) => r.tabla.columnas.find((c) => c.campo === k) ?? fail(`el resumen «${o.resumen.clave}» no tiene la columna «${k}»`));
    const filas = r.tabla.filas.slice(0, o.limite ?? 10).map((x) => ({ registro: x.registro, version: x.version, valores: { ...Object.fromEntries((o.campos as string[]).map((k) => [k, x.valores[k] ?? null])), ...(typeof x.valores.moneda === "string" ? { moneda: x.valores.moneda } : {}), ...(x.valores.logo !== undefined ? { logo: x.valores.logo } : {}) } }));
    return { estado: "ok", tipo: "lista", columnas, filas, total: r.tabla.filas.length };
  }
  const f = fuente(o.coleccion);
  const { esquema } = f;
  const filas = f.registros.filter((r) => matches(r, esquema, o.filtro ?? [], hoy));

  switch (b.tipo) {
    case "cifra":
      return { estado: "ok", tipo: "cifra", ...figure(o, f, hoy) };
    case "progreso": {
      if (o.campo_etiqueta) {
        const def = esquema.campos[o.campo_valor];
        const formato: Format = def?.tipo === "dinero" ? "dinero" : "numero";
        const todas = [...filas].sort(newestFirst).map((r) => ({ etiqueta: String(shown(f, o.campo_etiqueta, r.datos[o.campo_etiqueta]) ?? ""), valor: number(r.datos[o.campo_valor]) ?? 0, meta: o.campo_meta ? number(r.datos[o.campo_meta]) : (o.meta as number) }));
        const visibles = todas.slice(0, o.limite ?? 12);
        const conMeta = visibles.filter((x) => x.meta !== null && x.meta > 0);
        return { estado: "ok", tipo: "progreso", valor: conMeta.reduce((a, x) => a + x.valor, 0), meta: conMeta.reduce((a, x) => a + x.meta!, 0), formato, ...(formato === "dinero" ? currencyOf(def, o.campo_valor, filas) : {}), filas: visibles };
      }
      const { valor, formato, moneda } = figure(o, f, hoy);
      return { estado: "ok", tipo: "progreso", valor: valor ?? 0, meta: o.meta, formato, ...(moneda ? { moneda } : {}) };
    }
    case "lista": {
      const orden = o.orden as { campo: string; sentido: "asc" | "desc" } | undefined;
      const ordenadas = orden
        ? [...filas].sort((x, y) => (orden.sentido === "desc" ? -1 : 1) * compare(x.datos[orden.campo], y.datos[orden.campo]) || newestFirst(x, y))
        : [...filas].sort(newestFirst);
      return {
        estado: "ok",
        tipo: "lista",
        columnas: (o.campos as string[]).map((k) => column(esquema, k)),
        filas: ordenadas.slice(0, o.limite ?? 10).map((r) => ({ registro: r.id, version: r.version, valores: Object.fromEntries((o.campos as string[]).map((k) => [k, shown(f, k, r.datos[k])])), ...(r.autor ? { autor: r.autor } : {}) })),
        total: filas.length,
      };
    }
    case "fichas":
      return {
        estado: "ok",
        tipo: "fichas",
        fichas: [...filas]
          .sort(newestFirst)
          .slice(0, o.limite ?? 10)
          .map((r) => ({
            registro: r.id,
            version: r.version,
            titulo: String(shown(f, o.campo_titulo, r.datos[o.campo_titulo]) ?? ""),
            campos: (o.campos as string[]).map((k) => ({ ...column(esquema, k), valor: shown(f, k, r.datos[k]) })),
          })),
        total: filas.length,
      };
    case "galeria":
      return {
        estado: "ok",
        tipo: "galeria",
        campo_imagen: o.campo_imagen,
        ...(o.campo_enlace ? { campo_enlace: o.campo_enlace } : {}),
        tarjetas: [...filas]
          .sort(newestFirst)
          .slice(0, o.limite ?? 12)
          .map((r) => {
            const titulo = String(shown(f, o.campo_titulo, r.datos[o.campo_titulo]) ?? "");
            const alt = o.campo_alt ? r.datos[o.campo_alt] : null;
            const enlace = o.campo_enlace ? r.datos[o.campo_enlace] : null;
            return {
              registro: r.id,
              version: r.version,
              titulo,
              alt: typeof alt === "string" && alt.trim() ? alt.trim() : titulo,
              imagen: typeof r.datos[o.campo_imagen] === "string",
              enlace: typeof enlace === "string" ? enlace : null,
              campos: (o.campos as string[]).map((k) => ({ ...column(esquema, k), valor: shown(f, k, r.datos[k]) })),
            };
          }),
        total: filas.length,
      };
    case "linea": {
      const def = esquema.campos[o.campo_valor];
      const formato: Format = def?.tipo === "dinero" ? "dinero" : "numero";
      const puntos = seriesBy(filas, o as never, formato);
      return { estado: "ok", tipo: "linea", puntos, formato, ...(formato === "dinero" ? currencyOf(def, o.campo_valor, filas) : {}), ...(o.meta !== undefined ? { meta: o.meta } : {}) };
    }
    case "barras": {
      const def = o.campo_valor ? esquema.campos[o.campo_valor] : undefined;
      const porFecha = "campo_fecha" in o.agrupar_por;
      const clave = (r: SourceRecord): string | null => {
        const v = r.datos[porFecha ? o.agrupar_por.campo_fecha : o.agrupar_por.campo];
        if (porFecha) return isDate(v) ? periodStart(v, o.agrupar_por.periodo) : null;
        if (esquema.campos[o.agrupar_por.campo]?.tipo === "relacion") return typeof v === "string" ? (f.etiquetas?.[v] ?? "Sin valor") : "Sin valor";
        return typeof v === "string" ? v : "Sin valor";
      };
      const grupos = new Map<string, number>();
      for (const r of filas) {
        const k = clave(r);
        if (k === null) continue;
        const v = o.operacion === "cuenta" ? 1 : typeof r.datos[o.campo_valor] === "number" ? (r.datos[o.campo_valor] as number) : 0;
        grupos.set(k, (grupos.get(k) ?? 0) + v);
      }
      const todas = [...grupos].map(([etiqueta, valor]) => ({ etiqueta, valor })).sort((x, y) => (porFecha ? compare(x.etiqueta, y.etiqueta) : y.valor - x.valor || compare(x.etiqueta, y.etiqueta)));
      const limite = o.limite ?? 12;
      // con demasiadas, por fecha quedan las más recientes y por texto las mayores, con el resto junto en «Otros»
      const barras = todas.length <= limite ? todas : porFecha ? todas.slice(-limite) : [...todas.slice(0, limite - 1), { etiqueta: "Otros", valor: todas.slice(limite - 1).reduce((a, x) => a + x.valor, 0) }];
      const formato: Format = o.operacion === "suma" && def?.tipo === "dinero" ? "dinero" : "numero";
      return { estado: "ok", tipo: "barras", barras, formato, ...(formato === "dinero" ? currencyOf(def, o.campo_valor, filas) : {}) };
    }
    case "composicion": {
      const def = o.campo_valor ? esquema.campos[o.campo_valor] : undefined;
      const grupos = new Map<string, number>();
      for (const r of filas) {
        const v = r.datos[o.agrupar_por.campo];
        const k = esquema.campos[o.agrupar_por.campo]?.tipo === "relacion" ? (typeof v === "string" ? (f.etiquetas?.[v] ?? "Sin valor") : "Sin valor") : typeof v === "string" && v ? v : "Sin valor";
        grupos.set(k, (grupos.get(k) ?? 0) + (o.operacion === "cuenta" ? 1 : typeof r.datos[o.campo_valor] === "number" ? (r.datos[o.campo_valor] as number) : 0));
      }
      const formato: Format = o.operacion === "suma" && def?.tipo === "dinero" ? "dinero" : "numero";
      return { estado: "ok", tipo: "composicion", ...split([...grupos].map(([etiqueta, valor]) => ({ etiqueta, valor })), o.partes ?? 6), formato, ...(formato === "dinero" ? currencyOf(def, o.campo_valor, filas) : {}) };
    }
    case "comparacion":
    case "mapa": {
      const def = o.campo_valor ? esquema.campos[o.campo_valor] : undefined;
      const formato: Format = def?.tipo === "dinero" ? "dinero" : "numero";
      const extra = { formato, ...(formato === "dinero" ? currencyOf(def, o.campo_valor, filas) : {}) };
      const puntos = pointsOf(filas, o);
      return b.tipo === "mapa" ? { estado: "ok", tipo: "mapa", ...heat(puntos, hoy, o.semanas ?? 12), ...extra, ...(o.unidad ? { unidad: o.unidad } : {}) } : { estado: "ok", tipo: "comparacion", periodo: o.periodo ?? "mes", ...comparePeriods(puntos, hoy, o.periodo ?? "mes"), ...extra };
    }
    case "calendario":
      return buildCalendar(o, hoy, ventana, filas, f);
  }
  return fail(`el tipo «${b.tipo}» no existe`);
}

/**
 * Calcula lo que se pinta en un bloque. `hoy` es AAAA-MM-DD en la zona de quien mira.
 * Nunca lanza: un bloque roto o ilegible llega como `error` o `sin_acceso` y no tumba el tablero.
 * `ventana` solo la usa un calendario: el rango de fechas que se pidió (al navegar a otro mes o semana).
 */
export function computeBlock(bloque: Block, fuentes: Sources, hoy: string, resumenes?: Summaries, ventana?: Rango): BlockData {
  try {
    for (const r of resumenesOf(bloque)) {
      if (!resumenes) return fail(`bloque «${bloque.id}»: este tablero no sabe leer resúmenes`);
      if (resumenes(r.clave, r.area) === undefined) return { estado: "sin_acceso" };
    }
    const leidas = new Map<string, Source>();
    for (const c of collectionsOf(bloque)) {
      const f = fuentes(c);
      if (!f) return { estado: "sin_acceso" };
      leidas.set(c, f);
    }
    checkBlockAgainstSchemas(bloque, (c) => leidas.get(c)?.esquema);
    const subs: Opts[] = (bloque.tipo === "tira" ? bloque.opciones.cifras : [bloque.opciones]).filter((s: Opts) => !s.resumen);
    for (const s of subs) {
      const oculto = namedFields(s).find((k) => leidas.get(s.coleccion)?.esquema.campos[k]?.oculto);
      if (oculto) fail(`bloque «${bloque.id}»: el campo «${oculto}» está oculto en la colección y ya no se puede mostrar`);
    }
    return build(bloque, (c) => leidas.get(c)!, hoy, resumenes, ventana);
  } catch (e) {
    return { estado: "error", mensaje: e instanceof Error ? e.message : "no se pudo calcular el bloque" };
  }
}
