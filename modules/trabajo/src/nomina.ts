import { centsToPesos } from "@nodo/core";
import { type Desglose, type Empleo, type Periodo, type TipoDePeriodo, diasEntre, pagarTurnos, periodoDe, periodoSiguiente, sueldoDelPeriodo, sumarDias } from "./calculos.ts";
import { GRUPOS_DE_CONCEPTO } from "./esquema.ts";
import type { Datos, GrupoDeConcepto, ReciboD, Reg } from "./leer.ts";

// La nómina de Trabajo: Nodo suma lo que dice cada recibo y lo ordena por periodo y por año. No calcula impuestos ni cuotas:
// todo número sale del recibo (capturado a mano o leído de su XML). Los importes van en centavos; las acciones los pasan a pesos.

/** La clave de «periodicidad de pago» del catálogo del SAT (c_PeriodicidadPago) de cada periodo que Trabajo conoce. */
export const PERIODICIDAD_SAT: Record<TipoDePeriodo, string> = { Semanal: "02", Catorcenal: "03", Quincenal: "04", Mensual: "05" };
const DE_CLAVE_SAT: Record<string, TipoDePeriodo> = { "02": "Semanal", "2": "Semanal", "03": "Catorcenal", "3": "Catorcenal", "04": "Quincenal", "4": "Quincenal", "05": "Mensual", "5": "Mensual" };
export const periodoDeClaveSat = (clave: string | null): TipoDePeriodo | null => (clave === null ? null : (DE_CLAVE_SAT[clave.trim()] ?? null));

// ---------- periodos de pago esperados ----------

export interface PeriodoDePago extends Periodo {
  paga_el: string;
}
type EmpleoDePago = Pick<Empleo, "periodo" | "ancla" | "dias_para_pago" | "ingreso" | "hasta">;

/** Los periodos de pago del empleo que tocan el rango, con su fecha de pago esperada (fin del periodo más los días que tarda). */
export function periodosDePago(emp: EmpleoDePago, desde: string, hasta: string): PeriodoDePago[] {
  const tipo = emp.periodo ?? "Semanal";
  const fuera: PeriodoDePago[] = [];
  let p = periodoDe(desde, tipo, emp.ancla);
  for (let i = 0; i < 800 && p.desde <= hasta; i++) {
    fuera.push({ ...p, paga_el: sumarDias(p.hasta, emp.dias_para_pago) });
    p = periodoSiguiente(p, tipo, emp.ancla);
  }
  return fuera;
}

/** ¿Este recibo ordinario cubre algo de este periodo? Un recibo del primer periodo, parcial, también cuenta. */
const cubre = (r: ReciboD, p: Periodo): boolean => r.tipo_nomina === "ordinaria" && r.periodo_desde <= p.hasta && r.periodo_hasta >= p.desde;

const vigente = (emp: EmpleoDePago, p: Periodo): boolean => (emp.ingreso === null || p.hasta >= emp.ingreso) && (emp.hasta === null || p.desde <= emp.hasta);

export interface ProximoPago {
  fecha: string;
  periodo_desde: string;
  periodo_hasta: string;
  en_dias: number;
  estimado: true;
}
/** El siguiente pago que aún no tiene recibo; null si el empleo ya no existe o no dice cada cuánto te pagan. */
export function proximoPago(emp: EmpleoDePago, recibos: ReciboD[], hoy: string): ProximoPago | null {
  if (emp.hasta !== null && emp.hasta < hoy) return null;
  const candidatos = periodosDePago(emp, sumarDias(hoy, -62), sumarDias(hoy, 62)).filter((p) => p.paga_el >= hoy && vigente(emp, p) && !recibos.some((r) => cubre(r, p)));
  const p = candidatos[0];
  return p ? { fecha: p.paga_el, periodo_desde: p.desde, periodo_hasta: p.hasta, en_dias: diasEntre(p.paga_el, hoy), estimado: true } : null;
}

export interface Faltante extends PeriodoDePago {
  dias_de_atraso: number;
}
/**
 * Los periodos ya cerrados y con fecha de pago pasada que no tienen recibo. Empieza en la fecha de ingreso del empleo (o, sin ella, en
 * el primer recibo) y no mira más de un año atrás; sin ninguna de las dos, no hay desde dónde contar y lo dice.
 */
export function recibosQueFaltan(emp: EmpleoDePago, recibos: ReciboD[], hoy: string): { faltan: Faltante[]; desde: string | null } {
  const primero = [...recibos.map((r) => r.periodo_desde)].sort()[0] ?? null;
  const inicio = emp.ingreso ?? primero;
  if (inicio === null) return { faltan: [], desde: null };
  const desde = inicio < sumarDias(hoy, -366) ? sumarDias(hoy, -366) : inicio;
  const faltan = periodosDePago(emp, desde, hoy)
    .filter((p) => p.paga_el < hoy && vigente(emp, p) && !recibos.some((r) => cubre(r, p)))
    .map((p) => ({ ...p, dias_de_atraso: diasEntre(hoy, p.paga_el) }));
  return { faltan, desde };
}

// ---------- lo que dice cada recibo ----------

export interface ConceptoResumen {
  concepto: string;
  tipo: string;
  tipo_nombre: string | null;
  clase: "percepcion" | "deduccion" | "otro_pago";
  grupo: GrupoDeConcepto | null;
  gravado: number | null;
  exento: number | null;
  importe: number;
}
export interface PorGrupo {
  isr: number;
  seguridad_social: number;
  ahorro: number;
  retiro: number;
  vivienda: number;
  prestamo: number;
  otros: number;
}
const sinGrupos = (): PorGrupo => ({ isr: 0, seguridad_social: 0, ahorro: 0, retiro: 0, vivienda: 0, prestamo: 0, otros: 0 });

export interface ContraTurnos {
  turnos: number;
  horas: number;
  /** Lo que los turnos dicen que debió pagar el empleo (sin propinas): estimado. */
  ganado_estimado: number;
  /** Lo que dice el recibo de percepciones menos lo estimado: positivo, el recibo trae más (un bono, por ejemplo). */
  diferencia: number;
  estimado: true;
}
export interface ReciboResumen {
  recibo: string;
  version: number;
  empleo: string;
  empleo_nombre: string;
  moneda: string;
  periodo_desde: string;
  periodo_hasta: string;
  fecha_pago: string;
  tipo_nomina: string;
  origen: string;
  folio_fiscal: string | null;
  dias_pagados: number | null;
  /** Total de percepciones (lo que dice el recibo). */
  bruto: number;
  gravado: number;
  exento: number;
  /** Total de deducciones. */
  descuentos: number;
  isr_retenido: number;
  seguridad_social: number;
  ahorro: number;
  otros_descuentos: number;
  por_grupo: PorGrupo;
  otros_pagos: number;
  neto: number;
  ingreso_finanzas: string | null;
  contra_turnos: ContraTurnos | null;
  conceptos: ConceptoResumen[];
}

const sumaPorGrupo = (conceptos: ConceptoResumen[]): PorGrupo => {
  const por = sinGrupos();
  for (const c of conceptos) if (c.clase === "deduccion") por[c.grupo ?? "otros"] += c.importe;
  return por;
};

/** Las líneas de un recibo, con su grupo (el de la línea, o el del tipo en el catálogo) y el nombre llano del tipo. */
export function conceptosDe(datos: Datos, recibo: string): ConceptoResumen[] {
  return datos.conceptos
    .filter((c) => c.d.recibo === recibo)
    .map((c) => {
      const tipo = datos.tipos.find((t) => t.d.clase === c.d.clase && t.d.clave === c.d.tipo);
      return { concepto: c.d.concepto, tipo: c.d.tipo, tipo_nombre: tipo?.d.nombre ?? null, clase: c.d.clase, grupo: c.d.grupo ?? tipo?.d.grupo ?? null, gravado: c.d.gravado, exento: c.d.exento, importe: c.d.importe };
    })
    .sort((a, b) => (a.clase === b.clase ? 0 : a.clase === "percepcion" ? -1 : b.clase === "percepcion" ? 1 : a.clase === "deduccion" ? -1 : 1));
}

function contraTurnos(datos: Datos, r: Reg<ReciboD>, ahora: number): ContraTurnos | null {
  if (!datos.partes.turnos) return null;
  const turnos = datos.turnos.filter((t) => t.d.empleo === r.d.empleo && t.d.estado === "Trabajado" && t.d.salida !== null && t.d.fecha >= r.d.periodo_desde && t.d.fecha <= r.d.periodo_hasta);
  if (!turnos.length) return null;
  const pago = pagarTurnos(turnos.map((t) => t.d), { zona: datos.zona, ahora, tarifas: datos.tarifas.map((x) => x.d), reglas: datos.reglas.map((x) => x.d), festivos: datos.festivos.map((x) => x.d), empleos: datos.empleos.map((x) => x.d) });
  const ds: Desglose[] = turnos.map((t) => pago.get(t.id)!);
  const e = datos.empleos.find((x) => x.id === r.d.empleo)?.d;
  const ganado = ds.reduce((a, d) => a + d.ganado, 0) + (e ? sueldoDelPeriodo(e, { desde: r.d.periodo_desde, hasta: r.d.periodo_hasta }, { turnos: turnos.map((t) => t.d), ausencias: datos.ausencias.map((a) => a.d) }) : 0);
  const minutos = ds.reduce((a, d) => a + d.minutos, 0);
  return { turnos: turnos.length, horas: Math.round((minutos / 60) * 100) / 100, ganado_estimado: ganado, diferencia: r.d.total_percepciones - ganado, estimado: true };
}

export function resumenDeRecibo(datos: Datos, r: Reg<ReciboD>, ahora: number): ReciboResumen {
  const conceptos = conceptosDe(datos, r.id);
  const por_grupo = sumaPorGrupo(conceptos);
  const percepciones = conceptos.filter((c) => c.clase === "percepcion");
  return {
    recibo: r.id,
    version: r.version,
    empleo: r.d.empleo,
    empleo_nombre: datos.empleos.find((e) => e.id === r.d.empleo)?.d.nombre ?? "Empleo archivado",
    moneda: r.d.moneda,
    periodo_desde: r.d.periodo_desde,
    periodo_hasta: r.d.periodo_hasta,
    fecha_pago: r.d.fecha_pago,
    tipo_nomina: r.d.tipo_nomina,
    origen: r.d.origen,
    folio_fiscal: r.d.folio_fiscal,
    dias_pagados: r.d.dias_pagados,
    bruto: r.d.total_percepciones,
    gravado: percepciones.reduce((a, c) => a + (c.gravado ?? 0), 0),
    exento: percepciones.reduce((a, c) => a + (c.exento ?? 0), 0),
    descuentos: r.d.total_deducciones,
    isr_retenido: por_grupo.isr,
    seguridad_social: por_grupo.seguridad_social,
    ahorro: por_grupo.ahorro,
    otros_descuentos: por_grupo.retiro + por_grupo.vivienda + por_grupo.prestamo + por_grupo.otros,
    por_grupo,
    otros_pagos: r.d.total_otros_pagos,
    neto: r.d.neto,
    ingreso_finanzas: r.d.ingreso_finanzas,
    contra_turnos: contraTurnos(datos, r, ahora),
    conceptos,
  };
}

export interface Acumulado {
  recibos: number;
  bruto: number;
  gravado: number;
  exento: number;
  descuentos: number;
  isr_retenido: number;
  seguridad_social: number;
  ahorro: number;
  otros_descuentos: number;
  por_grupo: PorGrupo;
  otros_pagos: number;
  neto: number;
}
export function acumular(recibos: ReciboResumen[]): Acumulado {
  const total: Acumulado = { recibos: recibos.length, bruto: 0, gravado: 0, exento: 0, descuentos: 0, isr_retenido: 0, seguridad_social: 0, ahorro: 0, otros_descuentos: 0, por_grupo: sinGrupos(), otros_pagos: 0, neto: 0 };
  for (const r of recibos) {
    for (const k of ["bruto", "gravado", "exento", "descuentos", "isr_retenido", "seguridad_social", "ahorro", "otros_descuentos", "otros_pagos", "neto"] as const) total[k] += r[k];
    for (const g of GRUPOS_DE_CONCEPTO) total.por_grupo[g] += r.por_grupo[g];
  }
  return total;
}

export interface Promedios {
  por_recibo: { bruto: number; descuentos: number; neto: number; isr_retenido: number };
  /** El ISR retenido entre el bruto, en por ciento: una cuenta de lo que dicen los recibos, no una tasa legal. */
  isr_pct_del_bruto: number | null;
}
export function promediar(a: Acumulado): Promedios | null {
  if (a.recibos === 0) return null;
  const media = (v: number) => Math.round(v / a.recibos);
  return { por_recibo: { bruto: media(a.bruto), descuentos: media(a.descuentos), neto: media(a.neto), isr_retenido: media(a.isr_retenido) }, isr_pct_del_bruto: a.bruto > 0 ? Math.round((a.isr_retenido / a.bruto) * 10000) / 100 : null };
}

export interface ResumenDeNomina {
  empleo: string;
  nombre: string;
  moneda: string;
  periodicidad: { tipo: TipoDePeriodo; clave_sat: string; supuesta: boolean };
  /** Cada ejercicio (año de la fecha de pago) con recibos. */
  anios: number[];
  anio: number;
  acumulado: Acumulado;
  /** Lo mismo de cada ejercicio con recibos: el ISR retenido por año es lo que leerá Impuestos. */
  por_anio: (Acumulado & { anio: number })[];
  promedios: Promedios | null;
  /** Los recibos del año, el más reciente primero. */
  por_periodo: ReciboResumen[];
  ultimo: ReciboResumen | null;
  proximo_pago: ProximoPago | null;
  /** El sueldo fijo del empleo (centavos por periodo) y su bono por día; null si solo se paga por hora. */
  sueldo_fijo: { sueldo_periodo: number; bono_por_dia: number } | null;
  faltan: Faltante[];
  faltan_desde: string | null;
  avisos: string[];
}

/** La nómina de un empleo en un año (por omisión el de hoy). Las cuentas anuales siguen la fecha de pago, como el ejercicio fiscal. */
export function nominaDeEmpleo(datos: Datos, emp: Reg<Empleo>, hoy: string, ahora: number, anio?: number): ResumenDeNomina {
  const propios = datos.recibos.filter((r) => r.d.empleo === emp.id);
  const resumidos = propios.map((r) => resumenDeRecibo(datos, r, ahora)).sort((a, b) => (a.fecha_pago === b.fecha_pago ? (a.periodo_desde < b.periodo_desde ? 1 : -1) : a.fecha_pago < b.fecha_pago ? 1 : -1));
  const anios = [...new Set(resumidos.map((r) => Number(r.fecha_pago.slice(0, 4))))].sort((a, b) => b - a);
  const elegido = anio ?? Number(hoy.slice(0, 4));
  const delAnio = resumidos.filter((r) => Number(r.fecha_pago.slice(0, 4)) === elegido);
  const acumulado = acumular(delAnio);
  const { faltan, desde } = recibosQueFaltan(emp.d, propios.map((r) => r.d), hoy);
  const avisos: string[] = [];
  if (!emp.d.periodo) avisos.push("el empleo no dice cada cuánto te pagan: se cuenta por semana. Dilo con «definir_empleo».");
  if (desde === null) avisos.push("sin la fecha de ingreso del empleo ni un recibo, no se sabe desde cuándo contar los recibos que faltan.");
  for (const r of delAnio) {
    const c = r.contra_turnos;
    if (c && r.bruto > 0 && Math.abs(c.diferencia) > r.bruto * 0.2) avisos.push(`el recibo del ${r.fecha_pago} difiere de lo que dicen tus turnos en más de una quinta parte: revisa horas, bonos y tarifa.`);
  }
  return {
    empleo: emp.id,
    nombre: emp.d.nombre,
    moneda: emp.d.moneda,
    periodicidad: { tipo: emp.d.periodo ?? "Semanal", clave_sat: PERIODICIDAD_SAT[emp.d.periodo ?? "Semanal"], supuesta: emp.d.periodo === null },
    anios,
    anio: elegido,
    acumulado,
    por_anio: anios.map((a) => ({ anio: a, ...acumular(resumidos.filter((r) => Number(r.fecha_pago.slice(0, 4)) === a)) })),
    promedios: promediar(acumulado),
    por_periodo: delAnio,
    ultimo: resumidos[0] ?? null,
    proximo_pago: proximoPago(emp.d, propios.map((r) => r.d), hoy),
    sueldo_fijo: emp.d.sueldo_periodo || emp.d.bono_por_dia ? { sueldo_periodo: emp.d.sueldo_periodo ?? 0, bono_por_dia: emp.d.bono_por_dia ?? 0 } : null,
    faltan,
    faltan_desde: desde,
    avisos,
  };
}

export function calcularNomina(datos: Datos, hoy: string, ahora: number, filtro: { empleo?: string; anio?: number } = {}): ResumenDeNomina[] {
  return datos.empleos.filter((e) => !filtro.empleo || e.id === filtro.empleo).map((e) => nominaDeEmpleo(datos, e, hoy, ahora, filtro.anio));
}

/** Estas claves llevan centavos: la lectura las pasa a pesos. */
const DINERO = new Set(["sueldo_periodo", "bono_por_dia", "bruto", "gravado", "exento", "descuentos", "isr_retenido", "seguridad_social", "ahorro", "otros_descuentos", "otros_pagos", "neto", "ganado_estimado", "diferencia", "importe", "isr", "retiro", "vivienda", "prestamo", "otros"]);
export function nominaEnPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => nominaEnPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, nominaEnPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}
