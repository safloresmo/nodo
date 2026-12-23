import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Clase, ClaseMovimiento, Mov } from "./calculos.ts";
import { type FlujoDeFondo, fondosLigados } from "./fondo.ts";
import type { Division } from "./amigos.ts";
import type { DatosDeTanda, LugarDeTanda, PagoDeTanda } from "./tandas.ts";

// Leer lo vivo de un área de Finanzas. Todo pasa por la transacción de quien llama, así que la
// seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}
export interface Cuenta {
  nombre: string;
  clase: Clase;
  moneda: "MXN" | "USD";
  banco: string | null;
  marca?: string | null;
  terminaciones: string[] | null;
  dia_corte: number | null;
  dia_pago: number | null;
  limite: number | null;
  tasa: number | null;
  pago_minimo: number | null;
  paga_con: string | null;
  retiro_tipo?: "afore" | "ppr" | "otro" | null;
  regimen?: string | null;
  retiro_desde?: string | null;
}
export interface Movimiento extends Mov {
  concepto: string;
  operacion: string | null;
  categoria: string | null;
  clase: ClaseMovimiento;
  origen: string | null;
  procedencia?: string | null;
  nota?: string | null;
  meses?: number | null;
  tipo_cambio: number | null;
  fuente: string | null;
  esperado: number | null;
  bruto?: number | null;
  retencion?: number | null;
  periodo_desde?: string | null;
  periodo_hasta?: string | null;
}
export interface Cuota {
  cuenta: string;
  fecha: string;
  monto: number;
  moneda: string;
  numero: number | null;
  operacion: string | null;
  concepto: string | null;
}
export interface Categoria {
  nombre: string;
  clave: string | null;
  tipo: string | null;
  tope_mensual: number | null;
  oculta: boolean | null;
  grupo?: string | null;
  necesidad?: boolean | null;
}
export interface Recurrente {
  nombre: string;
  monto: number | null;
  moneda: string | null;
  frecuencia: "semanal" | "quincenal" | "mensual" | "anual" | null;
  dia: number | null;
  siguiente_fecha: string;
  cuenta: string | null;
  categoria: string | null;
  estado: string | null;
  marca?: string | null;
  /** Último día en que puede cobrarse: un cobro posterior no existe. */
  termina?: string | null;
}
export interface Meta {
  nombre: string;
  objetivo: number | null;
  moneda: string;
  limite: string | null;
  cuenta: string | null;
}
export interface Aporte {
  meta: string;
  fecha: string;
  monto: number;
  moneda: string;
}
export interface PorConfirmar {
  concepto: string;
  fecha: string | null;
  monto: number | null;
  moneda: string | null;
  terminacion: string | null;
  origen: string | null;
  nota: string | null;
}
export interface TipoDeCambio {
  fecha: string;
  moneda: string;
  pesos: number | null;
}

export interface IngresoRecurrente {
  nombre: string;
  clase: string | null;
  monto: number | null;
  moneda: string | null;
  frecuencia: "semanal" | "quincenal" | "mensual" | "anual" | null;
  dia: number | null;
  siguiente_fecha: string;
  cuenta: string | null;
  categoria: string | null;
  estado: string | null;
  bruto: number | null;
  retencion: number | null;
  imss: number | null;
}
export interface Valuacion {
  cuenta: string;
  fecha: string;
  valor: number;
  moneda: string;
  subcuenta?: string | null;
}
export interface Regimen {
  nombre: string;
  nota: string | null;
}
export interface AportacionDeRetiro {
  cuenta: string;
  fecha: string;
  monto: number;
  moneda: string;
  origen: "propia" | "obligatoria" | "patronal" | "gobierno";
  deducible: boolean | null;
  ejercicio: number;
  sale_de: string | null;
  operacion: string | null;
  nota: string | null;
}
export interface TopeDeRetiro {
  regimen: string;
  desde_ejercicio: number;
  porcentaje: number | null;
  monto: number | null;
  umas: number | null;
  fundamento: string | null;
  fuente: string | null;
  nota: string | null;
}
export interface PeriodoDeSemanas { nombre: string; desde: string; hasta: string | null; nota: string | null }
export interface DatosDeSemanas { total: number | null; constancia_fecha: string | null; descontadas: number | null; reintegradas: number | null; regimen: "ley73" | "ley97" | null; nacimiento: number | null }
export interface ReglaDeSemanas { regimen: "ley73" | "ley97"; desde_ejercicio: number; hasta_ejercicio: number | null; semanas: number; fundamento: string | null; fuente: string | null; comprobada: string | null; nota: string | null }
export interface Uma {
  ejercicio: number;
  valor_anual: number;
  fuente: string | null;
  nota: string | null;
}

export interface CondicionDeRendimiento {
  cuenta: string;
  desde: string;
  tramos: string[];
  base_dias: number;
  tope_aportacion: number | null;
  retiene: boolean | null;
  exento_hasta: number | null;
  moneda: string;
  nota: string | null;
}
export interface ReglaDeRetencion {
  desde: string;
  tasa: number;
  nota: string | null;
}

/** El plan para el dinero del área: un solo registro vivo; `gasto` vacío es «sin plan». */
export interface PlanGuardado {
  gasto: string | null;
  pct_1: number | null;
  pct_2: number | null;
  pct_3: number | null;
  apartar_pct: number | null;
  apartar_monto: number | null;
  estrategia_deudas: string | null;
  pago_extra: number | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  cuentas: Reg<Cuenta>[];
  movimientos: Reg<Movimiento>[];
  cuotas: Reg<Cuota>[];
  categorias: Reg<Categoria>[];
  recurrentes: Reg<Recurrente>[];
  metas: Reg<Meta>[];
  aportes: Reg<Aporte>[];
  por_confirmar: Reg<PorConfirmar>[];
  tipos_de_cambio: Reg<TipoDeCambio>[];
  ingresos_recurrentes: Reg<IngresoRecurrente>[];
  valuaciones: Reg<Valuacion>[];
  condiciones: Reg<CondicionDeRendimiento>[];
  retenciones: Reg<ReglaDeRetencion>[];
  regimenes_de_retiro: Reg<Regimen>[];
  aportaciones_retiro: Reg<AportacionDeRetiro>[];
  topes_de_retiro: Reg<TopeDeRetiro>[];
  umas: Reg<Uma>[];
  /** Los valores con «subcuenta»: el desglose de una Afore. Los de `valuaciones` son siempre los de toda la cuenta. */
  subvalores: Reg<Valuacion>[];
  /** Lo que el fondo de ahorro de nómina de un empleo de Trabajo suma y resta a la cuenta que lo representa (de otra área: se lee, no se guarda). */
  fondos?: FlujoDeFondo[];
  /** Semanas cotizadas. Vacíos si el área es anterior a ellas. */
  semanas_periodos?: Reg<PeriodoDeSemanas>[];
  semanas_datos?: Reg<DatosDeSemanas>[];
  semanas_reglas?: Reg<ReglaDeSemanas>[];
  /** Vacío si el área no tiene la colección «plan» o no se eligió ninguno. */
  plan?: Reg<PlanGuardado>[];
  /** Vacíos si el área es anterior a las tandas. */
  tandas?: Reg<DatosDeTanda>[];
  tanda_lugares?: Reg<Omit<LugarDeTanda, "id"> & { tanda: string }>[];
  tanda_pagos?: Reg<PagoDeTanda & { tanda: string; lote?: string | null }>[];
  /** Cuentas entre amigos. Vacíos si el área es anterior a ellas. */
  grupos?: Reg<DatosDeGrupo>[];
  grupo_personas?: Reg<PersonaDeGrupo>[];
  grupo_gastos?: Reg<GastoGuardado>[];
  grupo_partes?: Reg<ParteGuardada>[];
  grupo_pagos?: Reg<PagoGuardado>[];
}

export interface DatosDeGrupo { nombre: string; desde?: string | null; hasta?: string | null; nota?: string | null; cuenta: string }
export interface PersonaDeGrupo { grupo: string; nombre: string; numero: number; tuyo?: boolean | null }
export interface GastoGuardado {
  grupo: string; concepto: string; monto: number; fecha: string; pago: string; division: Division; compartido?: number | null; anotado?: boolean | null;
  categoria?: string | null; cuenta_pago?: string | null; lote?: string | null; mov_gasto?: string | null; mov_banco?: string | null; mov_grupo?: string | null;
}
export interface ParteGuardada { grupo: string; gasto: string; persona: string; monto: number; unidades?: number | null; pedido?: number | null }
export interface PagoGuardado {
  grupo: string; de: string; a: string; monto: number; fecha: string; anotado?: boolean | null; movido?: number | null; cuenta_pago?: string | null; lote?: string | null; mov_banco?: string | null; mov_grupo?: string | null;
}

const CLAVES = ["cuentas", "movimientos", "cuotas", "categorias", "recurrentes", "metas", "aportes", "por_confirmar", "tipos_de_cambio"] as const;
/** Las que llegaron con las versiones 2 a 4 del módulo: un área anterior no las tiene hasta que se actualiza. */
const OPCIONALES = ["ingresos_recurrentes", "valuaciones", "condiciones", "retenciones", "regimenes_de_retiro", "aportaciones_retiro", "topes_de_retiro", "umas", "semanas_periodos", "semanas_datos", "semanas_reglas", "plan", "tandas", "tanda_lugares", "tanda_pagos", "grupos", "grupo_personas", "grupo_gastos", "grupo_partes", "grupo_pagos"] as const;

/** Las colecciones del módulo en un área, por clave. Si no hay, el área no es de Finanzas. */
export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'finanzas' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es de Finanzas");
  return mapa;
}

/** La colección de una función nueva, o el aviso de que el área necesita actualizarse (la actualiza quien la administra). */
export function requerir(datos: Datos, clave: (typeof OPCIONALES)[number]): string {
  const id = datos.colecciones[clave];
  if (!id) throw new DomainError("invalido", "esta área de Finanzas es anterior a esta función: quien la administra puede activarla con «actualizar_area»", { actualizar: true });
  return id;
}

/** Todo lo vivo del área. A este volumen (unos mil movimientos al año) sumar en cada lectura no cuesta. */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, Object.values(colecciones)]);
  const clave = new Map(Object.entries(colecciones).map(([k, id]) => [id, k]));
  const datos: Datos = { area, colecciones, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], semanas_periodos: [], semanas_datos: [], semanas_reglas: [], subvalores: [], plan: [], tandas: [], tanda_lugares: [], tanda_pagos: [], grupos: [], grupo_personas: [], grupo_gastos: [], grupo_partes: [], grupo_pagos: [] };
  for (const r of rows) (datos as unknown as Record<string, Reg<unknown>[]>)[clave.get(r.collection_id)!]?.push({ id: r.id, version: r.version, d: r.data });
  // el desglose por subcuenta no es el valor de la cuenta: los demás cálculos solo ven el de toda la cuenta
  datos.subvalores = datos.valuaciones.filter((v) => v.d.subcuenta);
  datos.valuaciones = datos.valuaciones.filter((v) => !v.d.subcuenta);
  datos.fondos = await fondosLigados(tx, datos.cuentas);
  return datos;
}

/** Los movimientos con la forma que piden los cálculos. */
export const movs = (datos: Datos): Movimiento[] => datos.movimientos.map((m) => ({ ...m.d, cuenta: m.d.cuenta }));

export function saldoDe(datos: Datos, cuenta: string): number {
  return datos.movimientos.reduce((a, m) => (m.d.cuenta === cuenta ? a + m.d.importe : a), 0);
}

export { OPCIONALES };

const buscable = (t: string) => normalizeConcept(t);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Un registro por su id o por su nombre (sin importar mayúsculas ni acentos). Dos con el mismo nombre no se adivinan. */
export function resolver<T>(lista: Reg<T>[], texto: string, nombreDe: (d: T) => string, que: string, extra?: (d: T) => string | null): Reg<T> {
  if (UUID.test(texto)) {
    const por = lista.find((r) => r.id === texto);
    if (por) return por;
  }
  const buscado = buscable(texto);
  const hallados = lista.filter((r) => buscable(nombreDe(r.d)) === buscado || (extra && extra(r.d) !== null && buscable(extra(r.d)!) === buscado));
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} ${que} que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay ${que} «${texto}» en esta área; las que hay: ${lista.map((r) => nombreDe(r.d)).join(", ") || "ninguna"}`);
}

export const cuentaDe = (datos: Datos, texto: string) => resolver(datos.cuentas, texto, (c) => c.nombre, "una cuenta");
export const categoriaDe = (datos: Datos, texto: string) => resolver(datos.categorias, texto, (c) => c.nombre, "una categoría", (c) => c.clave);
export const metaDe = (datos: Datos, texto: string) => resolver(datos.metas, texto, (m) => m.nombre, "una meta");

/** Hoy en la zona de quien actúa. */
export async function hoyDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return new Intl.DateTimeFormat("en-CA", { timeZone: rows[0]?.timezone ?? "UTC" }).format(new Date());
}
