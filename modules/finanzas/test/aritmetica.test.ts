import assert from "node:assert/strict";
import { test } from "node:test";
import { aPesos, diaPorFijar, estadoDeCuenta, fechaDePago, fechasDeCuotas, siguienteFecha } from "../src/calculos.ts";
import { amortizar, diaDePago, ocurrencias, primerPago, proyectar } from "../src/planeacion.ts";

// Aritmética de fechas, intereses y proyecciones con ejemplos calculados a mano: meses cortos, años bisiestos,
// pagos adelantados y pagos mayores al saldo.

test("las cuotas caen en el día de pago de la tarjeta aunque la primera haya caído en un mes corto", () => {
  // corte el 15 y pago el 31: una compra del 10 de febrero de 2027 paga el 28 de febrero, y las demás el 31, el 30, el 31
  assert.equal(fechaDePago("2027-02-10", 15, 31), "2027-02-28");
  assert.deepEqual(fechasDeCuotas("2027-02-28", 4, 31), ["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  // en un año bisiesto la primera cae el 29
  assert.equal(fechaDePago("2028-02-10", 15, 31), "2028-02-29");
  assert.deepEqual(fechasDeCuotas("2028-02-29", 3, 31), ["2028-02-29", "2028-03-31", "2028-04-30"]);
  // sin día de pago se cuenta desde la primera, que conserva su día
  assert.deepEqual(fechasDeCuotas("2027-01-31", 3), ["2027-01-31", "2027-02-28", "2027-03-31"]);
});

test("un cargo mensual del 31 no se queda en el 28 para siempre: se fija su día la primera vez", () => {
  assert.equal(diaPorFijar("2027-01-31", null, "mensual"), 31);
  assert.equal(diaPorFijar("2027-01-31", 31, "mensual"), null);
  assert.equal(diaPorFijar("2027-01-31", null, "semanal"), null);
  assert.equal(diaPorFijar("2027-01-15", null, "mensual"), null);
  assert.equal(diaPorFijar("2028-02-29", null, "anual"), 29);
  // con el día fijado, ene 31 → feb 28 → mar 31 → abr 30
  const secuencia = ["2027-01-31"];
  for (let i = 0; i < 3; i++) secuencia.push(siguienteFecha(secuencia.at(-1)!, "mensual", 31));
  assert.deepEqual(secuencia, ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  // las ocurrencias desde el 31 de enero ya lo hacían bien; ahora el guardado coincide con ellas
  assert.deepEqual(ocurrencias("2027-01-31", "mensual", null, "2027-05-31"), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
});

test("anual del 29 de febrero y quincenal en febrero", () => {
  assert.deepEqual(ocurrencias("2028-02-29", "anual", null, "2032-12-31"), ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  assert.deepEqual(ocurrencias("2027-02-15", "quincenal", null, "2027-04-15"), ["2027-02-15", "2027-02-28", "2027-03-15", "2027-03-31", "2027-04-15"]);
  assert.deepEqual(ocurrencias("2026-12-28", "semanal", null, "2027-01-18"), ["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18"]);
});

test("amortización a mano: 1,000.00 al 12 % con 400.00 al mes", () => {
  // mes 1: interés 100,000 × 12 / 1200 = 1,000 centavos (10.00); debe 1,010.00; paga 400.00; queda 610.00
  // mes 2: interés 6.10; debe 616.10; paga 400.00; queda 216.10
  // mes 3: interés 2.161 → 2.16; debe 218.26; paga lo que falta (218.26); queda 0
  const t = amortizar(100_000, 12, 40_000, "2027-01-31", 31);
  assert.deepEqual(t.filas.map((f) => [f.fecha, f.pago, f.interes, f.capital, f.saldo]), [
    ["2027-01-31", 40_000, 1000, 39_000, 61_000],
    ["2027-02-28", 40_000, 610, 39_390, 21_610],
    ["2027-03-31", 21_826, 216, 21_610, 0],
  ]);
  assert.deepEqual([t.intereses, t.total, t.liquidacion, t.sin_fin], [1826, 101_826, "2027-03-31", false]);
  // el total pagado es lo debido más los intereses, al centavo
  assert.equal(t.total, 100_000 + t.intereses);
  // un pago mayor al saldo: un solo pago, de saldo más interés
  const unico = amortizar(5_000, 12, 100_000, "2027-01-10", 10);
  assert.deepEqual(unico.filas.map((f) => [f.pago, f.interes, f.saldo]), [[5_050, 50, 0]]);
  // un pago adelantado (800.00): 10.00 de interés y queda 210.00; luego 2.10 de interés y se liquida con 212.10
  const doble = amortizar(100_000, 12, 80_000, "2027-01-31", 31);
  assert.deepEqual([doble.filas.length, doble.liquidacion, doble.intereses], [2, "2027-02-28", 1000 + 210]);
  // año bisiesto
  assert.deepEqual(amortizar(100_000, 0, 40_000, "2028-01-31", 31).filas.map((f) => f.fecha), ["2028-01-31", "2028-02-29", "2028-03-31"]);
});

test("amortización sin día de pago: el día de hoy se conserva aunque un mes sea corto", () => {
  const hoy = "2027-01-31";
  const primera = primerPago(null, hoy);
  assert.equal(primera, "2027-02-28");
  const t = amortizar(100_000, 0, 40_000, primera, diaDePago(null, hoy));
  assert.deepEqual(t.filas.map((f) => f.fecha), ["2027-02-28", "2027-03-31", "2027-04-30"]);
});

test("el redondeo del dinero es el mismo con signo: mitades hacia afuera del cero", () => {
  assert.equal(aPesos(250, 0.01), 3);
  assert.equal(aPesos(-250, 0.01), -3);
  assert.equal(aPesos(-1, 2.5), -3);
  assert.equal(aPesos(1, 2.5), 3);
  assert.equal(aPesos(-10_000, 17.2), -172_000);
});

test("estado de cuenta a mano, con corte el 5 y pago el 25", () => {
  const tarjeta = { dia_corte: 5, dia_pago: 25 };
  const movs = [
    { fecha: "2026-11-05", importe: -1_000, clase: "gasto" as const }, // el día del corte anterior: entró a ese estado
    { fecha: "2026-11-06", importe: -2_000, clase: "gasto" as const },
    { fecha: "2026-12-05", importe: -3_000, clase: "gasto" as const }, // el día del corte: entra a este
    { fecha: "2026-12-06", importe: -4_000, clase: "gasto" as const }, // ya es del siguiente
    { fecha: "2026-11-30", importe: 500, clase: "reembolso" as const }, // devuelve 5.00: resta del cargo
    { fecha: "2026-12-10", importe: 2_500, clase: "pago_tarjeta" as const },
    { fecha: "2026-12-02", importe: 700, clase: "pago_tarjeta" as const }, // antes del corte: pagó el estado anterior
  ];
  const e = estadoDeCuenta(tarjeta, "2026-12-25", movs, [{ fecha: "2026-12-25", monto: 10_000 }, { fecha: "2027-01-25", monto: 10_000 }], -26_300, "2026-12-14");
  // cargos del 6 de noviembre al 5 de diciembre: 2,000 + 3,000 − 500 del reembolso = 4,500; pagos después del corte: 2,500
  assert.deepEqual([e.corte, e.desde, e.cuotas, e.cargos, e.pagos], ["2026-12-05", "2026-11-06", 10_000, 4_500, 2_500]);
  // a pagar = deuda 26,300 − cuota de enero 10,000 − 4,000 cargados tras el corte = 12,300: cuotas 10,000 + cargos 4,500 − pagos 2,500
  // + 300 que arrastra de antes (los 1,000 del estado anterior menos los 700 que ya pagó)
  assert.deepEqual([e.anterior, e.despues_del_corte, e.a_pagar], [300, 4_000, 12_300]);
  // el corte el 31 en febrero: el pago del 20 de marzo cierra el 28 de febrero y abre el 31 de enero
  const feb = estadoDeCuenta({ dia_corte: 31, dia_pago: 20 }, "2027-03-20", [], [], 0, "2027-03-01");
  assert.deepEqual([feb.corte, feb.desde], ["2027-02-28", "2027-02-01"]);
});

const cuenta = (id: string, clase: string, saldo: number, extra: Record<string, unknown> = {}) => ({ id, nombre: id, clase, moneda: "MXN", saldo, dia_corte: null, dia_pago: null, tasa: null, pago_minimo: null, paga_con: null, ...extra });
const entrada = (e: Record<string, unknown>) => ({ hoy: "2026-12-13", meses: 3, cuentas: [], movimientos: [], cuotas: [], recurrentes: [], ingresos: [], metas: [], ...e }) as Parameters<typeof proyectar>[0];

test("proyección: un pago adelantado de la tarjeta no la deja a favor ni vacía de más la cuenta que paga", () => {
  // debe 100.00 porque gastó 300.00 y ya pagó 200.00 antes del corte; el estado estimado dice 300.00, pero solo se deben 100.00
  const p = proyectar(entrada({
    cuentas: [cuenta("n", "corriente", 100_000), cuenta("t", "credito", -10_000, { dia_corte: 5, dia_pago: 25, paga_con: "n" })],
    movimientos: [{ cuenta: "t", fecha: "2026-12-01", importe: -30_000, clase: "gasto" }, { cuenta: "t", fecha: "2026-12-03", importe: 20_000, clase: "pago_tarjeta" }],
  }));
  const pagos = p.eventos.filter((v) => v.tipo === "pago");
  assert.deepEqual(pagos.map((v) => [v.fecha, v.monto]), [["2026-12-25", -10_000]]);
  const t = p.cuentas.find((c) => c.cuenta === "t")!;
  const n = p.cuentas.find((c) => c.cuenta === "n")!;
  assert.equal(t.meses.at(-1)!.saldo, 0);
  assert.equal(n.meses.at(-1)!.saldo, 90_000);
});

test("proyección: las cuotas no pasan de lo que se debe, y una deuda saldada no paga nada", () => {
  const cuotas = [{ cuenta: "t", fecha: "2027-01-25", monto: 33_334, concepto: "Cuota 1/3" }, { cuenta: "t", fecha: "2027-02-25", monto: 33_333, concepto: "Cuota 2/3" }, { cuenta: "t", fecha: "2027-03-25", monto: 33_333, concepto: "Cuota 3/3" }];
  // debe todo: se pagan las tres
  const completa = proyectar(entrada({ cuentas: [cuenta("n", "corriente", 500_000), cuenta("t", "credito", -100_000, { paga_con: "n" })], cuotas, meses: 4 }));
  assert.deepEqual(completa.eventos.filter((v) => v.tipo === "pago").map((v) => -v.monto), [33_334, 33_333, 33_333]);
  assert.equal(completa.cuentas.find((c) => c.cuenta === "t")!.meses.at(-1)!.saldo, 0);
  // ya pagó 60.00 de más por adelantado (debe 40.00): la primera cuota se corta a 33.34 y la segunda a 6.66; la tercera ya no
  const adelantada = proyectar(entrada({ cuentas: [cuenta("n", "corriente", 500_000), cuenta("t", "credito", -4_000, { paga_con: "n" })], cuotas, meses: 4 }));
  assert.deepEqual(adelantada.eventos.filter((v) => v.tipo === "pago").map((v) => [v.fecha, -v.monto]), [["2027-01-25", 4_000]]);
  // saldada (a favor): nada
  const saldada = proyectar(entrada({ cuentas: [cuenta("n", "corriente", 500_000), cuenta("t", "credito", 1_000, { paga_con: "n" })], cuotas, meses: 4 }));
  assert.equal(saldada.eventos.filter((v) => v.tipo === "pago").length, 0);
});

test("proyección: una cuenta de otra moneda no paga la deuda ni el cargo (no se restan dólares de pesos)", () => {
  const p = proyectar(entrada({
    cuentas: [cuenta("usd", "ahorro", 100_000, { moneda: "USD" }), cuenta("t", "credito", -50_000, { paga_con: "usd" })],
    cuotas: [{ cuenta: "t", fecha: "2027-01-25", monto: 50_000, concepto: "x" }],
    recurrentes: [{ nombre: "Netflix", monto: 1_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2026-12-20", cuenta: "t", estado: "activo" }],
  }));
  assert.equal(p.cuentas.find((c) => c.cuenta === "usd")!.meses.at(-1)!.saldo, 100_000);
  assert.ok(p.eventos.every((v) => v.cuenta === null));
});

test("proyección: un cargo mensual del 31 cae en el último día de cada mes corto", () => {
  const p = proyectar(entrada({ hoy: "2027-01-10", meses: 4, cuentas: [cuenta("n", "corriente", 100_000)], recurrentes: [{ nombre: "Renta", monto: 10_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2027-01-31", cuenta: "n", estado: "activo" }] }));
  assert.deepEqual(p.eventos.map((v) => v.fecha), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(p.cuentas[0]!.meses.map((m) => m.saldo), [90_000, 80_000, 70_000, 60_000]);
});

test("topes de la proyección: demasiados cargos fijos activos es un error claro, y el cálculo sigue siendo lineal", () => {
  const cargo = (i: number) => ({ nombre: `Cargo ${i}`, monto: 100, moneda: "MXN", frecuencia: "semanal" as const, dia: null, siguiente_fecha: "2026-12-14", cuenta: "n", estado: "activo" });
  const cuentas = Array.from({ length: 60 }, (_, i) => cuenta(i === 0 ? "n" : `c${i}`, "corriente", 1_000_000));
  const t0 = performance.now();
  const p = proyectar(entrada({ meses: 24, cuentas, recurrentes: Array.from({ length: 250 }, (_, i) => cargo(i)) }));
  assert.ok(performance.now() - t0 < 1500, `${Math.round(performance.now() - t0)} ms`);
  assert.ok(p.eventos.length > 20_000);
  assert.throws(() => proyectar(entrada({ cuentas, recurrentes: Array.from({ length: 301 }, (_, i) => cargo(i)) })), /admite 300 cargos fijos/);
  assert.throws(() => proyectar(entrada({ meses: 24, cuentas, recurrentes: Array.from({ length: 300 }, (_, i) => ({ ...cargo(i), siguiente_fecha: "2026-12-13" })) })), /el tope es 30000/);
});

test("proyección: un ingreso estimado con cuenta entra cada mes; uno pausado no", () => {
  const ingreso = (estado: string) => ({ nombre: "Sueldo", monto: 10_000, moneda: "MXN", frecuencia: "semanal" as const, dia: null, siguiente_fecha: "2026-12-14", cuenta: "n", estado });
  const estimado = proyectar(entrada({ cuentas: [cuenta("n", "corriente", 100_000)], ingresos: [ingreso("estimado")] }));
  assert.ok(estimado.flujo.MXN!.every((m) => m.entradas > 0), JSON.stringify(estimado.flujo.MXN));
  assert.equal(estimado.cuentas[0]!.meses.at(-1)!.saldo > 100_000, true);
  const pausado = proyectar(entrada({ cuentas: [cuenta("n", "corriente", 100_000)], ingresos: [ingreso("pausado")] }));
  assert.ok(pausado.flujo.MXN!.every((m) => m.entradas === 0));
});

test("proyección: un ingreso anual sin cuenta suma en su mes del flujo sin mover ningún saldo", () => {
  const p = proyectar(entrada({
    cuentas: [cuenta("n", "corriente", 100_000)],
    ingresos: [{ nombre: "Prima vacacional", monto: 50_000, moneda: null, frecuencia: "anual", dia: null, siguiente_fecha: "2027-01-20", cuenta: null, estado: "estimado" }],
  }));
  assert.deepEqual(p.flujo.MXN!.map((m) => [m.mes, m.entradas]), [["2026-12", 0], ["2027-01", 50_000], ["2027-02", 0]]);
  assert.deepEqual(p.eventos.map((v) => [v.fecha, v.cuenta, v.moneda]), [["2027-01-20", null, "MXN"]]);
  assert.deepEqual(p.cuentas[0]!.meses.map((m) => m.saldo), [100_000, 100_000, 100_000]);
});
