// En qué punto va el fondo de ahorro de un empleo y cuánto se estima que dejará. Puro, en centavos y sin reloj: las fechas llegan como
// argumentos. Nada de esto se guarda: sale de la configuración, de los recibos con ahorro y de las entregas.
import { type ConfigDeFondo, proporcion } from "./fondo.ts";

/** La fecha que lleva la primera configuración de un empleo cuando nadie dijo desde cuándo: «rige de siempre». */
export const DESDE_DE_SIEMPRE = "2000-01-01";

export type EstadoDeFondo = "sin_configurar" | "preparado" | "por_empezar" | "en_marcha" | "pausado" | "entregado";

export interface LecturaDeEstado {
  estado: EstadoDeFondo;
  /** El día en que empieza (o empezó) la retención, si alguien lo dijo. */
  empieza: string | null;
  /** Hay recibos con ahorro y nadie dijo que el fondo ya empezó: se pregunta, no se supone. */
  pregunta_si_empezo: boolean;
}

/**
 * Preparado: hay configuración pero sin fecha de inicio y ningún recibo con ahorro; no cuenta en nada.
 * La retención empieza cuando una configuración trae su fecha: con una futura es «por empezar».
 */
export function estadoDeFondo(e: { configs: ConfigDeFondo[]; recibos_con_ahorro: number; recibos_sin_entregar: number; entregas: { fecha: string }[]; hoy: string }): LecturaDeEstado {
  const { configs, hoy } = e;
  const fechadas = configs.filter((c) => c.desde !== DESDE_DE_SIEMPRE).sort((a, b) => (a.desde < b.desde ? -1 : 1));
  const ultima = [...configs].sort((a, b) => (a.desde < b.desde ? 1 : -1))[0] ?? null;
  const yaEmpezo = fechadas.find((c) => c.desde <= hoy) ?? null;
  const empieza = (yaEmpezo ?? fechadas[0])?.desde ?? null;
  const hecho = (estado: EstadoDeFondo, pregunta = false): LecturaDeEstado => ({ estado, empieza, pregunta_si_empezo: pregunta });
  if (!configs.length && !e.recibos_con_ahorro && !e.entregas.length) return hecho("sin_configurar");
  if (e.entregas.some((x) => x.fecha <= hoy) && e.recibos_sin_entregar === 0 && e.recibos_con_ahorro > 0) return hecho("entregado");
  if (ultima && ultima.hasta !== null && ultima.hasta < hoy) return hecho("pausado");
  if (e.recibos_sin_entregar > 0) return hecho("en_marcha", fechadas.length === 0);
  if (yaEmpezo) return hecho("en_marcha");
  if (fechadas.length) return hecho("por_empezar");
  return configs.length ? hecho("preparado") : hecho("sin_configurar");
}

export type PeriodicidadDePago = "Semanal" | "Catorcenal" | "Quincenal" | "Mensual";

const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const iso = (anio: number, mes: number, dia: number) => `${String(anio).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimoDia(anio, mes))).padStart(2, "0")}`;
const masDias = (f: string, n: number) => new Date(Date.parse(`${f}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** El pago que sigue al de `f`: cada 7 o 14 días; la quincena el 15 y el último día; el mes, el mismo día (el último si no existe). */
function siguientePago(f: string, p: PeriodicidadDePago, diaDelMes: number): string {
  if (p === "Semanal") return masDias(f, 7);
  if (p === "Catorcenal") return masDias(f, 14);
  const anio = Number(f.slice(0, 4));
  const mes = Number(f.slice(5, 7));
  const dia = Number(f.slice(8, 10));
  if (p === "Quincenal") {
    if (dia < 15) return iso(anio, mes, 15);
    if (dia < ultimoDia(anio, mes)) return iso(anio, mes, ultimoDia(anio, mes));
    return iso(mes === 12 ? anio + 1 : anio, mes === 12 ? 1 : mes + 1, 15);
  }
  return iso(mes === 12 ? anio + 1 : anio, mes === 12 ? 1 : mes + 1, diaDelMes);
}

/** Los días de pago desde `primero` hasta `hasta`, ambos incluidos. */
export function fechasDePago(primero: string, p: PeriodicidadDePago, hasta: string): string[] {
  const dia = Number(primero.slice(8, 10));
  const salida: string[] = [];
  for (let f = primero; f <= hasta && salida.length < 400; f = siguientePago(f, p, dia)) salida.push(f);
  return salida;
}

/** El día de entrega que sigue a `desde`: el del mes dicho (sin día, el último del mes). */
export function proximaEntrega(c: Pick<ConfigDeFondo, "entrega_mes" | "entrega_dia">, desde: string): string | null {
  if (c.entrega_mes === null) return null;
  let anio = Number(desde.slice(0, 4));
  let f = iso(anio, c.entrega_mes, c.entrega_dia ?? 31);
  if (f < desde) f = iso(++anio, c.entrega_mes, c.entrega_dia ?? 31);
  return f;
}

export interface EstimadoDeFondo {
  /** Lo que se descuenta en cada pago; null si falta el porcentaje o el sueldo. */
  por_pago: number | null;
  pagos: number;
  entrega: string | null;
  tuyo: number | null;
  /** null: no se sabe si la empresa pone algo, y entonces solo se dice lo tuyo. */
  empresa: number | null;
  total: number | null;
}

/** Lo que dejaría el fondo si empieza en `primer_pago` y se entrega como dice la configuración. Siempre un estimado. */
export function estimarFondo(e: { config: Pick<ConfigDeFondo, "porcentaje_trabajador" | "empresa_iguala" | "porcentaje_empresa" | "tope_anual" | "entrega_mes" | "entrega_dia">; sueldo_periodo: number | null; periodicidad: PeriodicidadDePago; primer_pago: string }): EstimadoDeFondo {
  const c = e.config;
  const por_pago = c.porcentaje_trabajador !== null && e.sueldo_periodo !== null && e.sueldo_periodo > 0 ? proporcion(e.sueldo_periodo, c.porcentaje_trabajador, 100) : null;
  const entrega = proximaEntrega(c, e.primer_pago);
  const pagos = entrega === null ? 0 : fechasDePago(e.primer_pago, e.periodicidad, entrega).length;
  if (por_pago === null || entrega === null) return { por_pago, pagos, entrega, tuyo: null, empresa: null, total: null };
  const tuyo = por_pago * pagos;
  let empresa: number | null = null;
  if (c.empresa_iguala) empresa = tuyo;
  else if (c.porcentaje_empresa !== null && c.porcentaje_trabajador !== null && c.porcentaje_trabajador > 0) empresa = proporcion(por_pago, c.porcentaje_empresa, c.porcentaje_trabajador) * pagos;
  if (empresa !== null && c.tope_anual !== null) {
    // el tope es de lo que pone la empresa en un año calendario
    const porAnio = new Map<string, number>();
    for (const f of fechasDePago(e.primer_pago, e.periodicidad, entrega)) porAnio.set(f.slice(0, 4), (porAnio.get(f.slice(0, 4)) ?? 0) + (empresa / pagos));
    empresa = Math.round([...porAnio.values()].reduce((s, v) => s + Math.min(v, c.tope_anual!), 0));
  }
  return { por_pago, pagos, entrega, tuyo, empresa, total: tuyo + (empresa ?? 0) };
}
