import { DomainError } from "@nodo/core";
import { saldos, sumarDias } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import { proyectar } from "./planeacion.ts";
import { BASE, DISPONIBLES, hayOtrasMonedas } from "./puedes-gastar.ts";
import { entradaDeProyeccion } from "./series.ts";
import { dineroAjeno } from "./tandas-datos.ts";

// «¿Te alcanza los próximos 30 días?»: el efectivo y las cuentas de diario en pesos, hoy y en los próximos 30 días, con solo lo que ya está anotado.
// Usa la misma proyección que «Puedes gastar». No inventa gasto variable: el súper y lo que no tiene fecha no se resta.

const DIAS = 30;

export interface MovimientoDelDia {
  concepto: string;
  /** Con signo, en centavos. */
  monto: number;
  tipo: "ingreso" | "cargo_fijo" | "pago";
}

export interface SaldoPorDia {
  desde: string;
  hasta: string;
  /** El saldo de hoy, antes de los movimientos. */
  inicial: number;
  /** Solo los días con movimiento, más el primero y el último. `saldo` es al cierre del día. */
  dias: { fecha: string; saldo: number; movimientos: MovimientoDelDia[] }[];
  mas_bajo: { fecha: string; saldo: number };
  /** El primer día que el saldo queda por debajo de cero. */
  primer_negativo: string | null;
  sin_contar_otras_monedas: boolean;
  /** Ingresos que llegan en estos días y no se suman porque no dicen en qué cuenta caen. */
  ingresos_sin_cuenta: string[];
}

/**
 * Solo cuentan los eventos que mueven una cuenta de diario en pesos: un cargo fijo a una tarjeta sale de la cuenta que la paga ese día
 * (así lo pone la proyección) y el pago de la tarjeta no lo repite. Ante la duda, a la baja: un pago que no dice de qué cuenta sale se resta,
 * como en «Puedes gastar»; un ingreso que cae en ahorro no se suma, y el que no dice dónde cae tampoco, pero se nombra.
 * Un ingreso de hoy o atrasado se da por recibido, como en «Puedes gastar»: ya está en el saldo. Un cargo atrasado se resta hoy.
 * null si no hay cuentas de diario en pesos o la proyección no se puede calcular.
 */
export function saldoPorDia(datos: Datos, hoy: string): SaldoPorDia | null {
  const diarias = new Set(datos.cuentas.filter((c) => c.d.moneda === BASE && DISPONIBLES.includes(c.d.clase)).map((c) => c.id));
  if (diarias.size === 0) return null;
  let p;
  try {
    p = proyectar(entradaDeProyeccion(datos, hoy, 3));
  } catch (e) {
    if (e instanceof DomainError) return null;
    throw e;
  }
  const hasta = sumarDias(hoy, DIAS);
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const inicial = [...diarias].reduce((a, id) => a + (saldo.get(id) ?? 0), 0) - dineroAjeno(datos);
  const proximos = p.eventos.filter((e) => e.moneda === BASE && e.fecha <= hasta && !(e.tipo === "ingreso" && e.fecha <= hoy));
  const eventos = proximos.filter((e) => (e.cuenta === null ? e.tipo !== "ingreso" : diarias.has(e.cuenta)));

  const dias: SaldoPorDia["dias"] = [];
  let corriente = inicial;
  for (let k = 0; k <= DIAS; k++) {
    const fecha = sumarDias(hoy, k);
    const movimientos = eventos.filter((e) => e.fecha === fecha).map((e) => ({ concepto: e.concepto, monto: e.monto, tipo: e.tipo === "tanda" ? "cargo_fijo" as const : e.tipo }));
    corriente += movimientos.reduce((a, m) => a + m.monto, 0);
    if (movimientos.length || k === 0 || k === DIAS) dias.push({ fecha, saldo: corriente, movimientos });
  }
  const bajo = dias.reduce((a, d) => (d.saldo < a.saldo ? d : a));
  return {
    desde: hoy,
    hasta,
    inicial,
    dias,
    mas_bajo: { fecha: bajo.fecha, saldo: bajo.saldo },
    primer_negativo: dias.find((d) => d.saldo < 0)?.fecha ?? null,
    sin_contar_otras_monedas: hayOtrasMonedas(datos),
    ingresos_sin_cuenta: [...new Set(proximos.filter((e) => e.cuenta === null && e.tipo === "ingreso").map((e) => e.concepto))],
  };
}
