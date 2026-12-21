import { valoresDeCuentas } from "./series.ts";
import type { Datos } from "./leer.ts";

// Lo que tienes, repartido, y su patrimonio mes a mes. Puro y en centavos; el valor de las inversiones y del retiro es el último capturado.

const PARTES: [string, string, string[]][] = [
  ["efectivo", "Efectivo", ["efectivo"]],
  ["cuentas", "Cuentas", ["corriente"]],
  ["ahorro", "Ahorro que rinde", ["ahorro"]],
  ["inversiones", "Inversiones", ["inversion"]],
  ["retiro", "Retiro", ["retiro"]],
];

export interface Distribucion {
  partes: { clave: string; nombre: string; monto: number }[];
  total: number;
  /** El retiro cuenta por lo aportado porque no tiene ningún valor anotado: es lo que hay, no necesariamente lo que vale. */
  retiro_sin_valor: boolean;
}

/** Lo que tienes hoy por tipo: solo lo que suma; las deudas no entran. */
export function distribucion(datos: Datos, hoy: string, tipoCambio?: number): Distribucion {
  const valores = valoresDeCuentas(datos, hoy, tipoCambio);
  const partes = PARTES.map(([clave, nombre, clases]) => ({ clave, nombre, monto: valores.filter((v) => clases.includes(v.clase)).reduce((a, v) => a + v.valor, 0) })).filter((p) => p.monto > 0);
  const conValor = new Set(datos.valuaciones.filter((v) => v.d.fecha <= hoy).map((v) => v.d.cuenta));
  const retiro_sin_valor = datos.cuentas.some((c) => c.d.clase === "retiro" && !conValor.has(c.id) && valores.some((v) => v.cuenta === c.id && v.valor > 0));
  return { partes, total: partes.reduce((a, p) => a + p.monto, 0), retiro_sin_valor };
}

