import { DomainError, type Schema } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { EntrenoDe } from "./calculos.ts";
import { separarMeta, sumarDias } from "./calculos.ts";

// Leer lo vivo de un área de Salud, de una ventana de dos años hacia atrás: la seguridad por filas decide qué se ve y
// el tope evita que una lectura cargue una vida entera de series. Todo pasa por la transacción de quien llama.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}
export interface PesajeD {
  fecha: string;
  kilos: number;
  medido_en: string | null;
  origen: string | null;
  grasa: number | null;
  cintura: number | null;
  [campo: string]: unknown;
}
export interface EntrenoD {
  fecha: string;
  actividad: string;
  tipo: string | null;
  inicio: string | null;
  minutos: number | null;
  esfuerzo: number | null;
  origen: string | null;
}
export interface EjercicioD {
  entreno: string;
  orden: number;
  nombre: string;
  plantilla: string | null;
  grupo: string | null;
  resumen_series: number | null;
  resumen_volumen_kg: number | null;
  resumen_mejor_peso_kg: number | null;
  resumen_mejor_reps: number | null;
}
export interface SerieD {
  ejercicio: string;
  orden: number;
  tipo: string | null;
  peso_kg: number | null;
  repeticiones: number | null;
  rpe: number | null;
  duracion_seg: number | null;
  distancia_m: number | null;
}
export interface ComidaD {
  fecha: string;
  momento: string | null;
  descripcion: string | null;
  calorias: number | null;
  proteina: number | null;
  carbohidratos: number | null;
  grasa: number | null;
  parcial: boolean | null;
  origen: string | null;
}
export interface MetricaD {
  fecha: string;
  pasos: number | null;
  sueno_min: number | null;
  pulso_reposo: number | null;
  hrv: number | null;
  parcial: boolean | null;
  confirmado: boolean | null;
  origen: string | null;
}
export type HabitosD = { dia: string; nota?: string | null; [habito: string]: unknown };
export interface AgendaD {
  fecha: string;
  que: string;
  tipo: string | null;
  hora: string | null;
  detalle: string | null;
  hecho: boolean | null;
  cada_dias: number | null;
}
export interface MetaD {
  tipo: string;
  valor: number;
  inicio: number | null;
  desde: string | null;
  hasta: string | null;
  nota: string | null;
  ritmo?: number | null;
  minimo?: number | null;
  cambio_max?: number | null;
  decision?: "aceptada" | "igual" | "otra" | null;
  semana?: string | null;
  antes?: number | null;
}

export interface Datos {
  area: string;
  hoy: string;
  colecciones: Record<string, string>;
  /** Las casillas de «habitos»: cada una es un hábito (se añade uno añadiendo un campo). */
  habitosDefinidos: { clave: string; etiqueta: string; meta_semanal: number | null }[];
  pesajes: Reg<PesajeD>[];
  entrenos: Reg<EntrenoD>[];
  ejercicios: Reg<EjercicioD>[];
  series: Reg<SerieD>[];
  comidas: Reg<ComidaD>[];
  metricas: Reg<MetricaD>[];
  habitos: Reg<HabitosD>[];
  agenda: Reg<AgendaD>[];
  metas: Reg<MetaD>[];
}

const CLAVES = ["pesajes", "entrenos", "ejercicios", "series", "comidas", "metricas", "habitos", "agenda", "metas"] as const;
/** Lo más que se lee de una colección; pasado esto el error dice qué reducir en vez de devolver un resumen a medias. */
export const TOPE_POR_COLECCION = 20_000;
export const VENTANA_EN_DIAS = 730;

/** Las colecciones del módulo en un área, por clave. Si no hay, el área no es de Salud. */
export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'salud' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es de Salud");
  return mapa;
}

async function vivos<T>(tx: Tx, coleccion: string, nombre: string, donde: string, params: unknown[]): Promise<Reg<T>[]> {
  const { rows } = await tx.query(`select id, version, data from records where collection_id = $1 and not archived ${donde} order by id limit ${TOPE_POR_COLECCION + 1}`, [coleccion, ...params]);
  if (rows.length > TOPE_POR_COLECCION) throw new DomainError("limite", `«${nombre}» tiene más de ${TOPE_POR_COLECCION} registros en los últimos dos años: archiva lo viejo para poder calcular`);
  return rows.map((r) => ({ id: r.id as string, version: r.version as number, d: r.data as T }));
}

export type Parte = "pesajes" | "entrenos" | "comidas" | "metricas" | "habitos" | "agenda" | "metas";

/** Todo lo vivo del área en la ventana, o solo las `partes` que se pidan (los ejercicios y las series vienen con los entrenamientos). */
export async function leer(tx: Tx, area: string, hoy: string, partes?: Parte[], agendaDias = 30): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const desde = sumarDias(hoy, -VENTANA_EN_DIAS);
  const quiere = (p: Parte): boolean => !partes || partes.includes(p);
  const porFecha = <T>(clave: Parte, campo = "fecha"): Promise<Reg<T>[]> => (quiere(clave) ? vivos<T>(tx, colecciones[clave]!, clave, `and data->>'${campo}' >= $2`, [desde]) : Promise.resolve([]));
  const [pesajes, entrenos, comidas, metricas, habitos, metas] = await Promise.all([
    porFecha<PesajeD>("pesajes"),
    porFecha<EntrenoD>("entrenos"),
    porFecha<ComidaD>("comidas"),
    porFecha<MetricaD>("metricas"),
    porFecha<HabitosD>("habitos", "dia"),
    quiere("metas") ? vivos<MetaD>(tx, colecciones.metas!, "metas", "", []) : Promise.resolve([]),
  ]);
  // la agenda: lo de hace un mes (o los días que se pidan) en adelante (un aviso de ayer sigue vivo; lo viejo ya no importa)
  const agenda = quiere("agenda") ? await vivos<AgendaD>(tx, colecciones.agenda!, "agenda", "and data->>'fecha' >= $2", [sumarDias(hoy, -agendaDias)]) : [];
  const ids = entrenos.map((e) => e.id);
  const ejercicios = ids.length ? await vivos<EjercicioD>(tx, colecciones.ejercicios!, "ejercicios", "and data->>'entreno' = any($2::text[])", [ids]) : [];
  const idsEj = ejercicios.map((e) => e.id);
  const series = idsEj.length ? await vivos<SerieD>(tx, colecciones.series!, "series", "and data->>'ejercicio' = any($2::text[])", [idsEj]) : [];
  const { rows } = await tx.query("select schema from collections where id = $1", [colecciones.habitos]);
  const campos = (rows[0]?.schema as Schema | undefined)?.campos ?? {};
  const habitosDefinidos = Object.entries(campos).filter(([k, c]) => c.tipo === "booleano" && !c.oculto && k !== "nota").map(([k, c]) => ({ clave: k, ...separarMeta(c.etiqueta ?? k) }));
  return { area, hoy, colecciones, habitosDefinidos, pesajes, entrenos, ejercicios, series, comidas, metricas, habitos, agenda, metas };
}

/** Los entrenamientos con sus ejercicios y series, con la forma que piden los cálculos, de los más viejos a los más nuevos; ordenados por ellos las series y los ejercicios. */
export function entrenosCompletos(datos: Datos): EntrenoDe[] {
  const series = new Map<string, Reg<SerieD>[]>();
  for (const s of datos.series) (series.get(s.d.ejercicio) ?? series.set(s.d.ejercicio, []).get(s.d.ejercicio)!).push(s);
  const ejercicios = new Map<string, Reg<EjercicioD>[]>();
  for (const e of datos.ejercicios) (ejercicios.get(e.d.entreno) ?? ejercicios.set(e.d.entreno, []).get(e.d.entreno)!).push(e);
  return [...datos.entrenos]
    .sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : a.id < b.id ? -1 : 1))
    .map((e) => ({
      id: e.id,
      fecha: e.d.fecha,
      tipo: e.d.tipo,
      minutos: e.d.minutos,
      esfuerzo: e.d.esfuerzo,
      ejercicios: (ejercicios.get(e.id) ?? [])
        .sort((a, b) => a.d.orden - b.d.orden)
        .map((x) => ({ id: x.id, nombre: x.d.nombre, plantilla: x.d.plantilla, grupo: x.d.grupo, resumen: { series: x.d.resumen_series, volumen: x.d.resumen_volumen_kg, mejor_peso: x.d.resumen_mejor_peso_kg, mejor_reps: x.d.resumen_mejor_reps }, series: (series.get(x.id) ?? []).sort((a, b) => a.d.orden - b.d.orden).map((s) => ({ tipo: s.d.tipo, peso_kg: s.d.peso_kg, repeticiones: s.d.repeticiones, duracion_seg: s.d.duracion_seg })) })),
    }));
}

/** Hoy en la zona de quien actúa. */
export async function hoyDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return new Intl.DateTimeFormat("en-CA", { timeZone: rows[0]?.timezone ?? "UTC" }).format(new Date());
}
