import { type PeriodicidadDePago, estimarFondo, pesosToCents } from "@nodo/core";

// Lo que lee la pantalla del fondo de ahorro: las formas de lo que responden «fondo_de_ahorro» y «nomina», y las cuentas chicas que
// se repiten (días, meses, el estimado en vivo). El dinero que viene de las acciones va en pesos «1200.00»; aquí se pasa a centavos.

export interface ConfigLeida {
  fondo: string;
  version: number;
  desde: string;
  hasta: string | null;
  porcentaje_trabajador: number | null;
  empresa: string;
  empresa_iguala: boolean;
  porcentaje_empresa: number | null;
  tope_anual: string | null;
  entrega_mes: number | null;
  entrega_dia: number | null;
}
export interface Aportacion {
  recibo: string;
  fecha: string;
  trabajador: string;
  empresa: string;
  empresa_estimada: boolean;
}
export interface EntregaLeida {
  fecha: string;
  monto: string;
  saldo: string;
  diferencia: string;
  estimado: boolean;
}
export type EstadoDelFondo = "sin_configurar" | "preparado" | "por_empezar" | "en_marcha" | "pausado" | "entregado";
export interface Fondo {
  empleo: string;
  nombre: string;
  moneda: string;
  estado: EstadoDelFondo;
  empieza: string | null;
  pregunta_si_empezo: boolean;
  configuracion: { vigente: ConfigLeida | null; historial: ConfigLeida[] };
  saldo: { trabajador: string; empresa_real: string; empresa_estimada: string; empresa: string; total: string; recibos: number; desde: string | null; estimado: boolean } | null;
  aportaciones: Aportacion[];
  entregas: EntregaLeida[];
  proxima_entrega: { fecha: string | null; mes: number; dia: number | null; en_dias: number | null } | null;
  finanzas: { cuenta: string; nombre: string | null; visible: boolean; en_patrimonio: boolean } | null;
}
export interface LecturaDeFondo {
  hoy: string;
  empleos: Fondo[];
}
export interface EmpleoDeNomina {
  empleo: string;
  nombre: string;
  moneda: string;
  periodicidad: { tipo: PeriodicidadDePago | string };
  sueldo_fijo: { sueldo_periodo: string } | null;
  proximo_pago: { fecha: string; en_dias: number } | null;
}

export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** «cada semana», «la semana»: cómo se llama el periodo de pago. */
export const PERIODO: Record<string, { cada: string; uno: string }> = { Semanal: { cada: "cada semana", uno: "semana" }, Catorcenal: { cada: "cada catorcena", uno: "catorcena" }, Quincenal: { cada: "cada quincena", uno: "quincena" }, Mensual: { cada: "cada mes", uno: "mes" } };
export const periodoDe = (e: { periodicidad: { tipo: string } } | undefined) => PERIODO[e?.periodicidad.tipo ?? "Semanal"] ?? PERIODO.Semanal!;

/** Pesos «1200.00» a centavos; lo que no se entiende pesa cero. */
export const centavos = (pesos: string | null | undefined): number => (pesos ? (pesosToCents(pesos) ?? 0) : 0);
/** Centavos a «1200.00» para mandarlos a una acción. */
export const aPesos = (c: number): string => `${Math.trunc(c / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;

/** Cuándo se entrega, dicho como persona: «el 15 de diciembre» o «en diciembre». */
export const cuandoEntrega = (mes: number | null, dia: number | null): string => (mes === null ? "sin mes dicho" : dia === null ? `en ${MESES[mes - 1]}` : `el ${dia} de ${MESES[mes - 1]}`);

/** Cómo se llama lo que pone la empresa. */
export function ponerEmpresa(c: Pick<ConfigLeida, "empresa_iguala" | "porcentaje_empresa">): string {
  if (c.empresa_iguala) return "la empresa pone lo mismo";
  if (c.porcentaje_empresa === 0) return "la empresa no pone nada";
  if (c.porcentaje_empresa !== null) return `la empresa pone ${c.porcentaje_empresa} %`;
  return "no sé si la empresa pone algo";
}

/** El estimado de lo que dejaría si la retención empieza en `primer_pago`, con la configuración y el sueldo fijo del empleo. */
export function estimadoDe(c: Pick<ConfigLeida, "porcentaje_trabajador" | "empresa_iguala" | "porcentaje_empresa" | "entrega_mes" | "entrega_dia"> & { tope_anual?: string | null }, e: EmpleoDeNomina | undefined, primerPago: string) {
  return estimarFondo({
    config: { porcentaje_trabajador: c.porcentaje_trabajador, empresa_iguala: c.empresa_iguala, porcentaje_empresa: c.porcentaje_empresa, tope_anual: c.tope_anual ? centavos(c.tope_anual) : null, entrega_mes: c.entrega_mes, entrega_dia: c.entrega_dia },
    sueldo_periodo: e?.sueldo_fijo ? centavos(e.sueldo_fijo.sueldo_periodo) : null,
    periodicidad: (PERIODO[e?.periodicidad.tipo ?? ""] ? e!.periodicidad.tipo : "Semanal") as PeriodicidadDePago,
    primer_pago: primerPago,
  });
}
