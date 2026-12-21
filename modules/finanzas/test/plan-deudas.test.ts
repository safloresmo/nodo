import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { redondeoMitad } from "@nodo/core";
import { amortizar } from "../src/planeacion.ts";
import { estrategiaDeDeudas, simular } from "../src/plan-deudas.ts";
import { lecturaDePlan } from "../src/plan-de-gasto.ts";

const HOY = "2026-12-20";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string, extra: object = {}, moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null, ...extra } as never);
let n = 0;
const debe = (c: string, monto: number, moneda = "MXN") => reg(`m${++n}`, { cuenta: c, fecha: "2026-10-01", importe: -monto, moneda, clase: "saldo_inicial" as Movimiento["clase"], concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
function datos(cuentas: Reg<unknown>[], movs: Reg<Movimiento>[], cuotas: Reg<unknown>[] = []): Datos {
  return { area: "a", colecciones: {}, cuentas, movimientos: movs, cuotas, categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [] } as unknown as Datos;
}
const cuota = (c: string, fecha: string, monto: number) => reg(`q${++n}`, { cuenta: c, fecha, monto, moneda: "MXN", numero: 1, operacion: null, concepto: "x" });
const nombres = (l: { nombre: string }[]) => l.map((d) => d.nombre);

const CUENTAS = [
  cuenta("Azul", "credito", { tasa: 60, pago_minimo: 50_000 }),
  cuenta("Roja", "credito", { tasa: 40, pago_minimo: 30_000 }),
  cuenta("Auto", "prestamo", { tasa: 12, pago_minimo: 200_000 }),
];
const MOVS = [debe("Azul", 300_000), debe("Roja", 100_000), debe("Auto", 1_000_000)];

test("bola de nieve: el saldo menor primero, sin necesitar tasas; el extra va a la primera", () => {
  const e = estrategiaDeDeudas(datos(CUENTAS, MOVS), HOY, "bola_de_nieve", 70_000);
  assert.deepEqual(nombres(e.orden), ["Roja", "Azul", "Auto"]);
  assert.deepEqual(e.orden.map((d) => [d.extra, d.pago]), [[70_000, 100_000], [0, 50_000], [0, 200_000]]);
  // sin una sola tasa también ordena
  const sinTasas = estrategiaDeDeudas(datos([cuenta("Azul", "credito"), cuenta("Roja", "credito")], [debe("Azul", 300_000), debe("Roja", 100_000)]), HOY, "bola_de_nieve", 0);
  assert.deepEqual(nombres(sinTasas.orden), ["Roja", "Azul"]);
  assert.deepEqual(sinTasas.orden.map((d) => [d.liquidacion, d.falta]), [[null, ["tasa", "pago_minimo"]], [null, ["tasa", "pago_minimo"]]]);
});

test("avalancha: la tasa mayor primero; una deuda sin tasa no se ordena y se dice", () => {
  const e = estrategiaDeDeudas(datos([...CUENTAS, cuenta("Sin", "credito", { pago_minimo: 1_000 })], [...MOVS, debe("Sin", 50_000)]), HOY, "avalancha", 0);
  assert.deepEqual(nombres(e.orden), ["Azul", "Roja", "Auto"]);
  assert.deepEqual(nombres(e.sin_tasa), ["Sin"]);
  assert.deepEqual(e.sin_tasa[0]!.falta, ["tasa"]);
  assert.equal(e.sin_tasa[0]!.liquidacion, null); // sin fecha si falta un dato
  assert.ok(e.orden.every((d) => d.liquidacion !== null));
});

test("empates: orden fijo por saldo, luego nombre", () => {
  const dos = [cuenta("Beta", "credito", { tasa: 40, pago_minimo: 1_000 }), cuenta("Alfa", "credito", { tasa: 40, pago_minimo: 1_000 })];
  const movs = [debe("Beta", 100_000), debe("Alfa", 100_000)];
  assert.deepEqual(nombres(estrategiaDeDeudas(datos(dos, movs), HOY, "avalancha", 0).orden), ["Alfa", "Beta"]);
  assert.deepEqual(nombres(estrategiaDeDeudas(datos([...dos].reverse(), movs), HOY, "bola_de_nieve", 0).orden), ["Alfa", "Beta"]);
});

test("compra a meses: no es saldo con intereses; se ordena lo demás y lo a meses se dice por sus cuotas", () => {
  // la tarjeta debe 3,000.00: 2,000.00 son cuotas por venir y 1,000.00 genera intereses
  const cuentas = [cuenta("Azul", "credito", { tasa: 60, pago_minimo: 50_000 }), cuenta("Roja", "credito", { tasa: 40, pago_minimo: 30_000 }), cuenta("Solo", "credito", { tasa: 30 })];
  const movs = [debe("Azul", 300_000), debe("Roja", 150_000), debe("Solo", 90_000)];
  const cuotas = [cuota("Azul", "2027-01-25", 100_000), cuota("Azul", "2027-02-25", 100_000), cuota("Solo", "2027-01-25", 90_000), cuota("Azul", "2026-11-25", 999_999)]; // la vencida no cuenta
  const e = estrategiaDeDeudas(datos(cuentas, movs, cuotas), HOY, "bola_de_nieve", 0);
  assert.deepEqual(nombres(e.orden), ["Azul", "Roja"]); // Azul: 1,000.00 con intereses; Roja: 1,500.00
  assert.deepEqual(e.orden[0]!.a_meses, { monto: 200_000, n_cuotas: 2, hasta: "2027-02-25" });
  assert.equal(e.orden[0]!.saldo, 100_000);
  assert.deepEqual(nombres(e.solo_a_meses), ["Solo"]); // solo cuotas: no entra al orden
});

test("solo pesos y con saldo pendiente; sin deudas; el extra sin destino", () => {
  const cuentas = [cuenta("Dolar", "credito", { tasa: 30 }, "USD"), cuenta("Pagada", "credito", { tasa: 30 }), cuenta("Ahorro", "ahorro")];
  const e = estrategiaDeDeudas(datos(cuentas, [debe("Dolar", 100_000, "USD")]), HOY, "avalancha", 50_000);
  assert.deepEqual([e.sin_deudas, e.orden.length, e.sin_contar_otras_monedas, e.extra_sin_destino], [true, 0, true, true]); // sin deudas en pesos, el extra no tiene a dónde ir
  const sinTasas = estrategiaDeDeudas(datos([cuenta("A", "credito")], [debe("A", 100_000)]), HOY, "avalancha", 50_000);
  assert.deepEqual([sinTasas.orden.length, sinTasas.sin_tasa.length, sinTasas.extra_sin_destino], [0, 1, true]);
});

test("la fecha de liquidación solo sale con tasa y pago, y el extra la adelanta", () => {
  const una = [cuenta("Roja", "credito", { tasa: 24, pago_minimo: 30_000, dia_pago: 10 })];
  const sin = estrategiaDeDeudas(datos(una, [debe("Roja", 100_000)]), HOY, "bola_de_nieve", 0).orden[0]!;
  const con = estrategiaDeDeudas(datos(una, [debe("Roja", 100_000)]), HOY, "bola_de_nieve", 70_000).orden[0]!;
  assert.ok(sin.liquidacion && con.liquidacion && con.liquidacion < sin.liquidacion);
  // un pago que no cubre ni el interés no promete fecha
  assert.equal(estrategiaDeDeudas(datos([cuenta("R", "credito", { tasa: 120, pago_minimo: 100 })], [debe("R", 100_000)]), HOY, "avalancha", 0).orden[0]!.liquidacion, null);
});

test("el plan guardado trae la estrategia aparte del plan de gasto", () => {
  const d = datos(CUENTAS, MOVS) as Datos;
  d.colecciones = { plan: "p" };
  d.plan = [reg("p1", { gasto: null, pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: "avalancha", pago_extra: 70_000 })];
  const l = lecturaDePlan(d, HOY);
  assert.equal(l.elegido, null); // sin plan de gasto
  assert.deepEqual([l.estrategia.elegida, l.estrategia.pago_extra, nombres(l.estrategia.lectura!.orden)], ["avalancha", 70_000, ["Azul", "Roja", "Auto"]]);
});

// una simulación independiente: el mismo dinero cada mes (todos los mínimos más el extra) repartido en cascada, escrita de otra manera
function aparte(deudas: { saldo: number; tasa: number; minimo: number }[], extra: number) {
  const presupuesto = deudas.reduce((a, d) => a + d.minimo, 0) + extra;
  const saldos = deudas.map((d) => d.saldo);
  const fin: (number | null)[] = deudas.map(() => null);
  let intereses = 0;
  for (let mes = 0; mes < 600 && saldos.some((x) => x > 0); mes++) {
    const activos = saldos.map((x, i) => (x > 0 ? i : -1)).filter((i) => i >= 0);
    let queda = presupuesto;
    for (const i of activos) {
      const interes = redondeoMitad((saldos[i]! * deudas[i]!.tasa) / 1200);
      intereses += interes;
      saldos[i] = saldos[i]! + interes;
    }
    for (const i of activos) {
      const paga = Math.min(deudas[i]!.minimo, saldos[i]!);
      saldos[i] = saldos[i]! - paga;
      queda -= paga;
    }
    // lo que queda del presupuesto, en orden
    for (const i of activos) {
      const paga = Math.min(Math.max(queda, 0), saldos[i]!);
      saldos[i] = saldos[i]! - paga;
      queda -= paga;
    }
    for (const i of activos) if (saldos[i] === 0 && fin[i] === null) fin[i] = mes;
  }
  return { fin, intereses };
}

test("una sola deuda: la simulación es idéntica a la tabla de pagos, con y sin extra", () => {
  for (const [saldo, tasa, minimo, extra] of [[100_000, 24, 30_000, 0], [100_000, 24, 30_000, 70_000], [1_234_567, 45.5, 100_000, 25_000], [50_000, 0, 7_000, 0], [999_999, 36, 40_000, 0]] as const) {
    const sim = simular([{ saldo, tasa, minimo }], extra);
    const t = amortizar(saldo, tasa, minimo + extra, "2026-12-25", 25);
    assert.equal(sim.liquida[0], t.filas.length - 1, `${saldo} ${tasa}`);
    assert.equal(sim.intereses, t.intereses);
    assert.equal(sim.pagado, t.total);
    assert.equal(sim.pagado, saldo + sim.intereses, "lo pagado es el saldo más los intereses");
  }
  // y la fecha de la lectura es la de la tabla
  const una = [cuenta("Roja", "credito", { tasa: 24, pago_minimo: 30_000, dia_pago: 10 })];
  const e = estrategiaDeDeudas(datos(una, [debe("Roja", 100_000)]), HOY, "bola_de_nieve", 70_000);
  assert.equal(e.orden[0]!.liquidacion, amortizar(100_000, 24, 100_000, "2027-01-10", 10).liquidacion);
});

test("dos deudas sin interés, con pago extra: lo liberado pasa a la siguiente (cifras a mano)", () => {
  // A 1,000.00 con mínimo 400.00; B 2,000.00 con mínimo 500.00; extra 100.00. A: 400+100, 400+100 -> mes 1. Luego B recibe 500+400+100.
  const s = simular([{ saldo: 100_000, tasa: 0, minimo: 40_000 }, { saldo: 200_000, tasa: 0, minimo: 50_000 }], 10_000);
  assert.deepEqual([s.liquida, s.meses, s.intereses, s.pagado], [[1, 2], 3, 0, 300_000]);
  const cuentas = [cuenta("A", "credito", { tasa: 0, pago_minimo: 40_000, dia_pago: 5 }), cuenta("B", "credito", { tasa: 0, pago_minimo: 50_000, dia_pago: 5 })];
  const e = estrategiaDeDeudas(datos(cuentas, [debe("A", 100_000), debe("B", 200_000)]), HOY, "bola_de_nieve", 10_000);
  assert.deepEqual(nombres(e.orden), ["A", "B"]);
  assert.deepEqual([e.orden[0]!.pago, e.orden[0]!.extra, e.orden[1]!.pago], [50_000, 10_000, 50_000]); // el pago de este mes sigue a la vista
  assert.deepEqual([e.orden[0]!.liquidacion, e.orden[1]!.liquidacion], ["2027-02-05", "2027-03-05"]);
  // contra solo mínimos: A en 3 pagos y B en 4; el cálculo con extra termina en 3
  assert.deepEqual(e.termina, { fecha: "2027-03-05", meses: 3, intereses: 0, contra_minimos: { meses_ahorrados: 1, intereses_ahorrados: 0 } });
});

test("el sobrante del mes en que se liquida una deuda pasa a la siguiente (cifras a mano)", () => {
  // A debe 300.00 con mínimo 400.00: sobran 100.00 ese mismo mes para B; B debe 1,000.00 con mínimo 200.00
  const s = simular([{ saldo: 30_000, tasa: 0, minimo: 40_000 }, { saldo: 100_000, tasa: 0, minimo: 20_000 }], 0);
  assert.deepEqual([s.liquida, s.pagado], [[0, 2], 130_000]); // mes 0: B 200+100; mes 1: B 200+400; mes 2: lo que falta (100)
});

test("con intereses las cifras coinciden con una simulación independiente, y lo pagado es saldo más intereses", () => {
  const casos: { saldo: number; tasa: number; minimo: number }[][] = [
    [{ saldo: 150_000, tasa: 48, minimo: 20_000 }, { saldo: 400_000, tasa: 24, minimo: 30_000 }],
    [{ saldo: 80_000, tasa: 60, minimo: 9_000 }, { saldo: 250_000, tasa: 36, minimo: 15_000 }, { saldo: 1_000_000, tasa: 12, minimo: 60_000 }],
    [{ saldo: 33_333, tasa: 29.9, minimo: 3_333 }, { saldo: 77_777, tasa: 18, minimo: 7_000 }],
  ];
  for (const deudas of casos) for (const extra of [0, 5_000, 40_000]) {
    const a = simular(deudas, extra);
    const b = aparte(deudas, extra);
    assert.deepEqual(a.liquida, b.fin, `extra ${extra}`);
    assert.equal(a.intereses, b.intereses);
    assert.equal(a.pagado, deudas.reduce((t, d) => t + d.saldo, 0) + a.intereses);
  }
});

test("un dato que falta en medio: las anteriores llevan fecha; esa y las siguientes, no; sin fecha para todas", () => {
  const cuentas = [cuenta("X", "credito", { tasa: 30, pago_minimo: 10_000, dia_pago: 5 }), cuenta("Y", "credito", { tasa: 30, dia_pago: 5 }), cuenta("Z", "credito", { tasa: 30, pago_minimo: 10_000, dia_pago: 5 })];
  const e = estrategiaDeDeudas(datos(cuentas, [debe("X", 50_000), debe("Y", 100_000), debe("Z", 200_000)]), HOY, "bola_de_nieve", 5_000);
  assert.deepEqual(nombres(e.orden), ["X", "Y", "Z"]);
  assert.ok(e.orden[0]!.liquidacion);
  assert.deepEqual([e.orden[1]!.liquidacion, e.orden[2]!.liquidacion, e.orden[1]!.falta, e.orden[2]!.falta], [null, null, ["pago_minimo"], []]);
  assert.equal(e.termina, null);
  // lo de X no depende de Y: es lo mismo que si estuviera sola
  assert.equal(e.orden[0]!.liquidacion, estrategiaDeDeudas(datos([cuentas[0]!], [debe("X", 50_000)]), HOY, "bola_de_nieve", 5_000).orden[0]!.liquidacion);
});

test("un pago que no cubre el interés no promete fecha; pero lo que libera la siguiente deuda sí puede liquidarla", () => {
  assert.equal(simular([{ saldo: 100_000, tasa: 120, minimo: 100 }], 0).liquida[0], null);
  assert.equal(simular([{ saldo: 100_000, tasa: 120, minimo: 100 }], 0).meses, null);
  const cuentas = [cuenta("A", "credito", { tasa: 120, pago_minimo: 100, dia_pago: 5 }), cuenta("B", "credito", { tasa: 0, pago_minimo: 50_000, dia_pago: 5 })];
  const e = estrategiaDeDeudas(datos(cuentas, [debe("A", 100_000), debe("B", 200_000)]), HOY, "bola_de_nieve", 0);
  assert.deepEqual(nombres(e.orden), ["A", "B"]);
  // B (sin interés) termina sola en 4 pagos; su pago liberado, 500.00 contra 100.00 de interés al mes en A, sí alcanza para liquidar A
  assert.equal(e.orden[1]!.liquidacion, "2027-04-05");
  assert.ok(e.orden[0]!.liquidacion && e.orden[0]!.liquidacion > e.orden[1]!.liquidacion!);
  assert.equal(e.termina!.contra_minimos, null); // solo con sus mínimos, A nunca terminaría
});

test("sin deudas por ordenar o con avalancha incompleta no hay fecha de término; el baseline que no termina no da ahorro", () => {
  const sin = [cuenta("Azul", "credito", { tasa: 60, pago_minimo: 50_000 }), cuenta("Sin", "credito", { pago_minimo: 1_000 })];
  assert.equal(estrategiaDeDeudas(datos(sin, [debe("Azul", 300_000), debe("Sin", 50_000)]), HOY, "avalancha", 0).termina, null);
  // el mínimo no cubre el interés, pero con extra sí termina: hay fecha y no hay comparación
  const c = [cuenta("R", "credito", { tasa: 60, pago_minimo: 4_000, dia_pago: 5 })];
  const e = estrategiaDeDeudas(datos(c, [debe("R", 100_000)]), HOY, "bola_de_nieve", 30_000);
  assert.ok(e.termina && e.termina.contra_minimos === null);
});
