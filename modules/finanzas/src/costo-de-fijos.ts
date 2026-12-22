import { cargoVigente, mesesDespues } from "./calculos.ts";
import type { Datos } from "./leer.ts";

// Cuánto cuestan al mes y al año los cargos fijos activos. Solo lectura. No incluye los cargos que apenas «parecen
// fijos» (cargos-repetidos.ts): esos solo existen mientras no haya un cargo fijo con el mismo comercio, así que
// nunca se cuentan dos veces.

/** Cuántas veces cae un cargo en un año; la semana cuenta 52 (no 365/7) para que la cuenta sea la de un calendario de pagos. */
export const VECES_POR_ANIO = { semanal: 52, quincenal: 24, mensual: 12, anual: 1 } as const;

export interface CostoDeFijosEnMoneda {
  moneda: string;
  /** Cuántos cargos activos entran en la suma. */
  cuantos: number;
  /** En centavos enteros: el año sumado y redondeado al centavo; el mes es el año entre 12. */
  al_anio: number;
  al_mes: number;
}
export interface CostoDeFijos {
  /** Una cifra por moneda, pesos primero. */
  por_moneda: CostoDeFijosEnMoneda[];
  /** Cargos activos sin monto: no se pueden sumar. */
  sin_monto: number;
  /** De los que suman, cuántos terminan en menos de un año (sin `hoy`, 0). Es un aviso: el costo no se prorratea. */
  terminan_antes_de_un_anio: number;
}

export function costoDeFijos(datos: Pick<Datos, "recurrentes">, hoy?: string): CostoDeFijos {
  const anio = new Map<string, { cuantos: number; centavos: number }>();
  let sin_monto = 0;
  let terminan_antes_de_un_anio = 0;
  const en_un_anio = hoy ? mesesDespues(hoy, 12) : null;
  for (const { d } of datos.recurrentes) {
    if (!cargoVigente(d)) continue;
    if (d.monto == null || !Number.isInteger(d.monto) || d.monto <= 0) {
      sin_monto++;
      continue;
    }
    if (en_un_anio && d.termina && d.termina < en_un_anio) terminan_antes_de_un_anio++;
    const moneda = d.moneda ?? "MXN";
    const previo = anio.get(moneda) ?? { cuantos: 0, centavos: 0 };
    anio.set(moneda, { cuantos: previo.cuantos + 1, centavos: previo.centavos + d.monto * VECES_POR_ANIO[d.frecuencia ?? "mensual"] });
  }
  const por_moneda = [...anio]
    .map(([moneda, v]) => ({ moneda, cuantos: v.cuantos, al_anio: v.centavos, al_mes: Math.round(v.centavos / 12) }))
    .sort((a, b) => (a.moneda === "MXN" ? -1 : b.moneda === "MXN" ? 1 : a.moneda < b.moneda ? -1 : 1));
  return { por_moneda, sin_monto, terminan_antes_de_un_anio };
}
