// Las cuentas detrás de los dibujos de Finanzas, sin pantalla: se prueban con valores redondos.
import { masDias } from "../lib/formato.ts";

const cents = (m: string) => Math.round(Number(m) * 100);

export interface DiaDeTira {
  fecha: string;
  /** Lo que queda libre al cierre de ese día, en centavos. */
  queda: number;
  pagos: { concepto: string; monto: number }[];
}
/** El dinero libre día por día: lo que tienes a la mano menos cada pago que vence, hasta el último pago que se resta de la cifra grande. Sin fecha (metas) se aparta desde hoy. */
export function diasDeTira(base: number, restas: { concepto: string; fecha: string | null; monto: number }[], hoy: string, tope = 45): DiaDeTira[] {
  const sinFecha = restas.filter((r) => !r.fecha).reduce((a, r) => a + r.monto, 0);
  const conFecha = restas.filter((r) => r.fecha).sort((x, y) => (x.fecha! < y.fecha! ? -1 : 1));
  const ultimo = conFecha.reduce((a, r) => (r.fecha! > a ? r.fecha! : a), hoy);
  const n = Math.min(Math.max(0, Math.round((Date.parse(`${ultimo}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000)), tope);
  let queda = base - sinFecha;
  return Array.from({ length: n + 1 }, (_, i) => {
    const fecha = masDias(hoy, i);
    // lo que cae después del tope se junta en el último día: la última barra siempre es la cifra grande
    const pagos = conFecha.filter((r) => (i === n ? r.fecha! >= fecha : r.fecha === fecha) || (i === 0 && r.fecha! < fecha)).map((r) => ({ concepto: r.concepto, monto: r.monto }));
    queda -= pagos.reduce((a, r) => a + r.monto, 0);
    return { fecha, queda, pagos };
  });
}


export interface DeudaDeEscalera {
  cuenta: string;
  nombre: string;
  moneda: string;
  debe: string;
  liquidacion: { sin_fin: true } | { sin_fin: false; fecha: string; n_pagos: number } | null;
  pagando_completo: { fecha: string } | null;
  pago_mensual: string | null;
}
export interface Fila {
  fecha: string;
  saldo: string;
}


export const mesesDesde = (hoy: string, fecha: string) => (Number(fecha.slice(0, 4)) - Number(hoy.slice(0, 4))) * 12 + Number(fecha.slice(5, 7)) - Number(hoy.slice(5, 7));

/** El saldo de cada mes (en centavos) de una deuda, desde hoy hasta que llega a cero; null si no se puede calcular. */
export function serieDeDeuda(d: DeudaDeEscalera, filas: Fila[] | undefined, hoy: string): number[] | null {
  const debe = cents(d.debe);
  if (debe <= 0) return null;
  if (filas && filas.length > 0 && d.liquidacion && !d.liquidacion.sin_fin) {
    const ultimo = mesesDesde(hoy, filas.at(-1)!.fecha);
    return Array.from({ length: ultimo + 1 }, (_, j) => {
      if (j === 0) return debe;
      const hechas = filas.filter((f) => mesesDesde(hoy, f.fecha) <= j);
      return hechas.length === 0 ? debe : Math.max(0, cents(hechas.at(-1)!.saldo));
    });
  }
  const fin = d.pagando_completo?.fecha;
  if (fin) {
    const n = Math.max(1, mesesDesde(hoy, fin));
    return Array.from({ length: n + 1 }, (_, j) => Math.round(debe * Math.max(0, 1 - j / n)));
  }
  return null;
}


/** Cuándo se llega a cero con todo lo que tiene fecha: la última de las liquidaciones. */
export function fechaDeCero(deudas: DeudaDeEscalera[]): { fecha: string | null; sinFin: boolean } {
  let ultima: string | null = null;
  let sinFin = false;
  for (const d of deudas) {
    if (cents(d.debe) <= 0) continue;
    if (d.liquidacion?.sin_fin) sinFin = true;
    const f = d.liquidacion && !d.liquidacion.sin_fin ? d.liquidacion.fecha : d.pagando_completo?.fecha;
    if (f && (!ultima || f > ultima)) ultima = f;
  }
  return { fecha: ultima, sinFin };
}

export interface FuenteDeIngreso {
  ingreso: string;
  nombre: string;
  monto: string | null;
  moneda: string;
  frecuencia: string | null;
  estado: string;
}


const POR_MES: Record<string, number> = { semanal: 52 / 12, quincenal: 2, mensual: 1, anual: 1 / 12 };
/** Lo que aporta una fuente en un mes promedio, en centavos; null si no se sabe cada cuándo cae o cuánto. */
export const alMes = (f: FuenteDeIngreso): number | null => {
  const factor = f.frecuencia ? POR_MES[f.frecuencia] : undefined;
  const monto = f.monto === null ? null : Math.round(Number(f.monto) * 100);
  return factor === undefined || monto === null || Number.isNaN(monto) ? null : Math.round(monto * factor);
};


export const nivelDe = (v: number, tope: number) => (v <= 0 ? 0 : v / tope <= 0.25 ? 1 : v / tope <= 0.5 ? 2 : v / tope <= 0.8 ? 3 : 4);


/** Lo que se fue en un periodo: el total, los días contados hasta hoy, lo que sale al día y el día más fuerte. */
export function resumenDeGasto(porDia: Map<string, number>, desde: string, hasta: string, hoy: string) {
  const total = [...porDia.values()].reduce((a, v) => a + v, 0);
  const fin = hasta < hoy ? hasta : hoy;
  const dias = Math.max(1, Math.round((Date.parse(`${fin}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1);
  const fuerte = [...porDia.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
  return { total, dias, alDia: Math.round(total / dias), fuerte };
}
