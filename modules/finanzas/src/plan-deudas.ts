import { saldos } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import { cuentasDeTanda } from "./tandas-datos.ts";
import { redondeoMitad } from "@nodo/core";
import { mesesDespues } from "./calculos.ts";
import { amortizar, diaDePago, primerPago, saldoConInteres } from "./planeacion.ts";

// La estrategia de deudas (bola de nieve o avalancha): en qué orden pagar y a cuál va el pago extra. Puro, en centavos, solo pesos.
// Lo que se ordena es el saldo que genera intereses: lo que está a meses sin intereses se paga con sus cuotas y se dice aparte.
// Una tasa que falta no se supone: esa deuda no se ordena en avalancha. Sin fecha final si falta un dato.

const BASE = "MXN";
export type Estrategia = "bola_de_nieve" | "avalancha";

export interface DeudaOrdenada {
  cuenta: string;
  nombre: string;
  clase: string;
  /** Lo que genera intereses: la deuda menos las cuotas de compras a meses por venir. */
  saldo: number;
  tasa: number | null;
  pago_minimo: number | null;
  a_meses: { monto: number; n_cuotas: number; hasta: string | null } | null;
  /** Lo que se paga al mes: el mínimo y, en la primera, el pago extra. Null si falta el mínimo. */
  pago: number | null;
  extra: number;
  /** Cuándo se liquida pagando eso cada mes; null si falta la tasa o el pago (sin fecha, no se inventa). */
  liquidacion: string | null;
  falta: ("tasa" | "pago_minimo")[];
}
export interface Termina {
  /** La fecha en que se liquida la última deuda con intereses. */
  fecha: string;
  meses: number;
  intereses: number;
  /** Contra pagar solo los mínimos de cada una (sin extra ni pasar lo liberado); null si ese cálculo no termina. */
  contra_minimos: { meses_ahorrados: number; intereses_ahorrados: number } | null;
}
export interface EstrategiaDeDeudas {
  estrategia: Estrategia;
  pago_extra: number;
  /** En el orden en que se pagan. */
  orden: DeudaOrdenada[];
  /** Cuándo terminas con todas, solo si se conocen todas las deudas con intereses (tasa y pago mínimo) y la simulación termina. Supone que no haces compras nuevas. */
  termina: Termina | null;
  /** Avalancha: deudas con saldo que generan intereses pero sin tasa; no se ordenan. */
  sin_tasa: DeudaOrdenada[];
  /** Deudas que solo están a meses: se pagan con sus cuotas. */
  solo_a_meses: DeudaOrdenada[];
  /** El pago extra no tiene a dónde ir: no hay ninguna deuda ordenada. */
  extra_sin_destino: boolean;
  sin_deudas: boolean;
  sin_contar_otras_monedas: boolean;
}

const TOPE_DE_MESES = 600;

export interface EntradaDeSimulacion {
  saldo: number;
  tasa: number;
  minimo: number;
}
export interface Simulacion {
  /** El mes (0 es el primer pago) en que se liquida cada deuda, en el orden dado; null si en 600 meses no. */
  liquida: (number | null)[];
  intereses: number;
  pagado: number;
  /** Los pagos hasta liquidar la última; null si alguna no termina. */
  meses: number | null;
}

/**
 * Bola de nieve o avalancha mes a mes, en centavos: cada deuda recibe su mínimo; lo que sobra en el mes en que una se liquida, los mínimos ya liberados y
 * el pago extra van a la primera sin liquidar del orden (y, si la liquidan, lo que quede a la siguiente). El interés de cada mes es el de `amortizar`
 * (saldo por tasa anual entre 12, redondeado al centavo); con una sola deuda el resultado es el mismo. Un pago que no cubre el interés no liquida: sin fecha.
 */
export function simular(deudas: EntradaDeSimulacion[], extra: number): Simulacion {
  const saldo = deudas.map((d) => d.saldo);
  const liquida: (number | null)[] = deudas.map(() => null);
  let intereses = 0;
  let pagado = 0;
  for (let mes = 0; mes < TOPE_DE_MESES && liquida.some((x, i) => x === null && saldo[i]! > 0); mes++) {
    let pool = extra;
    deudas.forEach((d, i) => {
      if (liquida[i] !== null) {
        pool += d.minimo; // lo que ya se liberó
        return;
      }
      const interes = d.tasa ? redondeoMitad((saldo[i]! * d.tasa) / 1200) : 0;
      intereses += interes;
      const debe = saldo[i]! + interes;
      const paga = Math.min(d.minimo, debe);
      pagado += paga;
      saldo[i] = debe - paga;
      if (saldo[i] === 0) {
        liquida[i] = mes;
        pool += d.minimo - paga; // el sobrante del mes en que se liquida
      }
    });
    for (let i = 0; i < deudas.length && pool > 0; i++) {
      if (liquida[i] !== null) continue;
      const paga = Math.min(pool, saldo[i]!);
      saldo[i] = saldo[i]! - paga;
      pagado += paga;
      pool -= paga;
      if (saldo[i] === 0) liquida[i] = mes;
    }
  }
  const termina = liquida.every((x) => x !== null);
  return { liquida, intereses, pagado, meses: termina ? Math.max(...(liquida as number[])) + 1 : null };
}

export function estrategiaDeDeudas(datos: Datos, hoy: string, estrategia: Estrategia, pagoExtra: number): EstrategiaDeDeudas {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const deTanda = cuentasDeTanda(datos);
  const todas = datos.cuentas.filter((c) => ["credito", "prestamo"].includes(c.d.clase) && !deTanda.has(c.id) && c.d.moneda === BASE && -(saldo.get(c.id) ?? 0) > 0);
  const lista = todas.map((c): DeudaOrdenada => {
    const debe = -(saldo.get(c.id) ?? 0);
    const cuotas = datos.cuotas.filter((q) => q.d.cuenta === c.id && q.d.fecha >= hoy);
    const porVenir = cuotas.reduce((a, q) => a + q.d.monto, 0);
    const conInteres = saldoConInteres(c.d.clase, debe, porVenir);
    const aMeses = c.d.clase === "credito" && cuotas.length > 0 ? { monto: Math.min(porVenir, debe), n_cuotas: cuotas.length, hasta: cuotas.map((q) => q.d.fecha).sort().at(-1) ?? null } : null;
    return { cuenta: c.id, nombre: c.d.nombre, clase: c.d.clase, saldo: conInteres, tasa: c.d.tasa, pago_minimo: c.d.pago_minimo, a_meses: aMeses, pago: c.d.pago_minimo, extra: 0, liquidacion: null, falta: [] };
  });

  const conSaldo = lista.filter((d) => d.saldo > 0);
  const solo_a_meses = lista.filter((d) => d.saldo === 0).sort(porNombre);
  // orden fijo en los empates: por saldo (o tasa), luego nombre y id
  const sinTasa = estrategia === "avalancha" ? conSaldo.filter((d) => d.tasa === null).sort(porNombre) : [];
  const ordenables = conSaldo.filter((d) => !sinTasa.includes(d));
  const orden = ordenables.sort(
    estrategia === "bola_de_nieve"
      ? (a, b) => a.saldo - b.saldo || (b.tasa ?? -1) - (a.tasa ?? -1) || porNombre(a, b)
      : (a, b) => b.tasa! - a.tasa! || a.saldo - b.saldo || porNombre(a, b),
  );
  orden.forEach((d, i) => {
    if (i === 0) {
      d.extra = pagoExtra;
      d.pago = d.pago_minimo === null ? null : d.pago_minimo + pagoExtra;
    }
  });
  for (const d of [...orden, ...sinTasa]) d.falta = [...(d.tasa === null ? ["tasa" as const] : []), ...(d.pago_minimo === null ? ["pago_minimo" as const] : [])];
  // las fechas de las que no dependen de un dato que falta: las anteriores a la primera deuda ordenada sin tasa o sin mínimo; esa y las siguientes, sin fecha
  const corte = orden.findIndex((d) => d.falta.length > 0);
  const conFecha = corte < 0 ? orden : orden.slice(0, corte);
  const sim = simular(conFecha.map((d) => ({ saldo: d.saldo, tasa: d.tasa!, minimo: d.pago_minimo! })), pagoExtra);
  conFecha.forEach((d, i) => {
    const mes = sim.liquida[i];
    const cuenta = datos.cuentas.find((c) => c.id === d.cuenta)!;
    d.liquidacion = mes === null || mes === undefined ? null : mesesDespues(primerPago(cuenta.d.dia_pago, hoy), mes, diaDePago(cuenta.d.dia_pago, hoy));
  });
  let termina: Termina | null = null;
  if (orden.length > 0 && corte < 0 && sinTasa.length === 0 && sim.meses !== null) {
    // contra pagar solo el mínimo de cada una, cada una por su lado
    const solos = conFecha.map((d) => amortizar(d.saldo, d.tasa, d.pago_minimo!, hoy));
    const base = solos.every((t) => !t.sin_fin) ? { meses: Math.max(...solos.map((t) => t.filas.length)), intereses: solos.reduce((a, t) => a + t.intereses, 0) } : null;
    termina = {
      fecha: conFecha.map((d) => d.liquidacion!).sort().at(-1)!,
      meses: sim.meses,
      intereses: sim.intereses,
      contra_minimos: base ? { meses_ahorrados: base.meses - sim.meses, intereses_ahorrados: base.intereses - sim.intereses } : null,
    };
  }
  return { estrategia, pago_extra: pagoExtra, orden, sin_tasa: sinTasa, solo_a_meses, termina, extra_sin_destino: pagoExtra > 0 && orden.length === 0, sin_deudas: lista.length === 0, sin_contar_otras_monedas: datos.cuentas.some((c) => c.d.moneda !== BASE && ["credito", "prestamo"].includes(c.d.clase)) };
}

const porNombre = (a: DeudaOrdenada, b: DeudaOrdenada) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : a.cuenta < b.cuenta ? -1 : a.cuenta > b.cuenta ? 1 : 0);
