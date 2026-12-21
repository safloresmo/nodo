import assert from "node:assert/strict";
import { test } from "node:test";
import { aPesos, estadoDeCuenta, fechaDePago, fechasDeCuotas, gastoPorCategoria, loQueVence, mesesDespues, proximoPago, repartirCuotas, saldos, siguienteFecha, tipoDeCambioVigente } from "../src/calculos.ts";

test("mesesDespues recorta al último día del mes corto y no arrastra el recorte", () => {
  assert.equal(mesesDespues("2026-01-31", 1), "2026-02-28");
  assert.equal(mesesDespues("2028-01-31", 1), "2028-02-29");
  assert.equal(mesesDespues("2026-12-15", 1), "2027-01-15");
  assert.equal(mesesDespues("2026-01-05", -1), "2025-12-05");
  assert.deepEqual(fechasDeCuotas("2026-01-31", 4), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
});

test("fechaDePago: la compra después del corte cae en el pago que sigue al corte siguiente", () => {
  assert.equal(fechaDePago("2026-12-12", 5, 25), "2027-01-25");
  assert.equal(fechaDePago("2026-12-03", 5, 25), "2026-12-25");
  // el día del corte todavía entra a ese corte
  assert.equal(fechaDePago("2026-12-05", 5, 25), "2026-12-25");
  assert.equal(fechaDePago("2026-12-06", 5, 25), "2027-01-25");
  // pago antes del corte en el calendario: se paga el mes siguiente al corte
  assert.equal(fechaDePago("2026-12-20", 28, 15), "2027-01-15");
  assert.equal(fechaDePago("2026-12-29", 28, 15), "2027-02-15");
  // meses cortos
  assert.equal(fechaDePago("2026-02-10", 31, 20), "2026-03-20");
});

test("repartirCuotas: el resto de centavos va en la primera y siempre suma el total", () => {
  assert.deepEqual(repartirCuotas(100000, 3), [33334, 33333, 33333]);
  assert.deepEqual(repartirCuotas(100001, 3), [33335, 33333, 33333]);
  assert.deepEqual(repartirCuotas(90000, 3), [30000, 30000, 30000]);
  assert.deepEqual(repartirCuotas(1000, 3, [400, 300, 300]), [400, 300, 300]);
  for (const [total, n] of [[1, 2], [999999, 12], [12345, 7]] as const) assert.equal(repartirCuotas(total, n).reduce((a, b) => a + b, 0), total);
  assert.throws(() => repartirCuotas(1000, 3, [400, 300, 200]), /sumar el total/);
  assert.throws(() => repartirCuotas(1000, 1), /al menos 2/);
  assert.throws(() => repartirCuotas(0, 3), RangeError);
});

test("saldos suma por cuenta, con signo", () => {
  const s = saldos([{ cuenta: "a", importe: 1000000 }, { cuenta: "a", importe: -150000 }, { cuenta: "b", importe: -200000 }]);
  assert.equal(s.get("a"), 850000);
  assert.equal(s.get("b"), -200000);
});

test("gastoPorCategoria cuenta la compra a meses completa y ni traspasos ni pagos", () => {
  const base = { cuenta: "azul", moneda: "MXN" } as const;
  const movs = [
    { ...base, fecha: "2026-12-12", importe: -100000, clase: "compra_meses", categoria: "tec" },
    { ...base, fecha: "2026-12-10", importe: -5000, clase: "gasto", categoria: "comida" },
    { ...base, fecha: "2026-12-11", importe: 1000, clase: "reembolso", categoria: "comida" },
    { ...base, fecha: "2026-12-01", importe: -150000, clase: "traspaso", categoria: null },
    { ...base, fecha: "2026-12-10", importe: 200000, clase: "pago_tarjeta", categoria: null },
    { ...base, fecha: "2026-11-30", importe: -9999, clase: "gasto", categoria: "comida" },
    { ...base, moneda: "USD", fecha: "2026-12-10", importe: -777, clase: "gasto", categoria: "comida" },
  ] as const;
  const g = gastoPorCategoria([...movs], "2026-12", "MXN", "2026-12-31");
  assert.equal(g.get("tec"), 100000);
  assert.equal(g.get("comida"), 4000);
  assert.equal([...g.values()].reduce((a, b) => a + b, 0), 104000);
});

test("estadoDeCuenta: cuotas de la fecha más cargos del periodo menos pagos desde el corte", () => {
  const tarjeta = { dia_corte: 5, dia_pago: 25 };
  const cuotas = [{ fecha: "2027-01-25", monto: 33334 }, { fecha: "2027-02-25", monto: 33333 }];
  assert.deepEqual(estadoDeCuenta(tarjeta, "2027-01-25", [], cuotas, -66_667, "2027-01-10"), { fecha_pago: "2027-01-25", corte: "2027-01-05", desde: "2026-12-06", cuotas: 33334, cargos: 0, pagos: 0, anterior: 0, despues_del_corte: 0, a_pagar: 33334 });
  const movs = [
    { fecha: "2026-12-20", importe: -10000, clase: "gasto" },
    { fecha: "2027-01-06", importe: -99999, clase: "gasto" },
    { fecha: "2027-01-20", importe: 20000, clase: "pago_tarjeta" },
  ] as const;
  const e = estadoDeCuenta(tarjeta, "2027-01-25", [...movs], cuotas, -156_666, "2027-01-10");
  assert.equal(e.cargos, 10000);
  assert.equal(e.pagos, 20000);
  assert.equal(e.a_pagar, 33334 + 10000 - 20000);
  assert.equal(e.despues_del_corte, 99999);
  // pagar de más no deja un monto negativo
  assert.equal(estadoDeCuenta(tarjeta, "2027-01-25", [{ fecha: "2027-01-10", importe: 999999, clase: "pago_tarjeta" }], cuotas, 933_332, "2027-01-10").a_pagar, 0);
  // corte posterior al pago en el calendario
  assert.equal(estadoDeCuenta({ dia_corte: 28, dia_pago: 15 }, "2027-01-15", [], [], 0, "2026-12-14").corte, "2026-12-28");
});

test("proximoPago y siguienteFecha", () => {
  assert.equal(proximoPago(25, "2026-12-13"), "2026-12-25");
  assert.equal(proximoPago(25, "2026-12-25"), "2026-12-25");
  assert.equal(proximoPago(25, "2026-12-26"), "2027-01-25");
  assert.equal(siguienteFecha("2026-12-15", "mensual"), "2027-01-15");
  assert.equal(siguienteFecha("2027-01-31", "mensual", 31), "2027-02-28");
  assert.equal(siguienteFecha("2027-02-28", "mensual", 31), "2027-03-31");
  assert.equal(siguienteFecha("2026-12-15", "semanal"), "2026-12-22");
  assert.equal(siguienteFecha("2026-12-15", "anual"), "2027-12-15");
  assert.equal(siguienteFecha("2026-12-01", "quincenal"), "2026-12-15");
  assert.equal(siguienteFecha("2026-12-15", "quincenal"), "2026-12-31");
  assert.equal(siguienteFecha("2026-12-31", "quincenal"), "2027-01-15");
});

test("loQueVence junta cuotas y recurrentes activos, con los atrasados marcados", () => {
  const cuotas = [
    { registro: "c1", fecha: "2026-12-14", monto: 33334, moneda: "MXN", concepto: "Cuota 1/3 · Laptop" },
    { registro: "c2", fecha: "2027-02-01", monto: 1, moneda: "MXN", concepto: "lejos" },
    { registro: "c0", fecha: "2026-12-01", monto: 1, moneda: "MXN", concepto: "ya pasó" },
  ];
  const rec = [
    { registro: "r1", nombre: "Luz", siguiente_fecha: "2026-12-15", monto: 60000, moneda: "MXN", estado: "activo" },
    { registro: "r2", nombre: "Renta", siguiente_fecha: "2026-12-10", monto: 800000, moneda: "MXN", estado: null },
    { registro: "r3", nombre: "Pausado", siguiente_fecha: "2026-12-14", monto: 1, moneda: "MXN", estado: "pausado" },
  ];
  const v = loQueVence(cuotas, rec, "2026-12-13", 30);
  assert.deepEqual(v.map((x) => [x.concepto, x.vencido]), [["Renta", true], ["Cuota 1/3 · Laptop", false], ["Luz", false]]);
  assert.deepEqual(loQueVence(cuotas, rec, "2026-12-13", 1).map((x) => x.registro), ["r2", "c1"]);
});

test("tipoDeCambioVigente pide uno de hace 3 días o menos", () => {
  const tipos = [{ fecha: "2026-12-09", pesos: 20.1 }, { fecha: "2026-12-11", pesos: 20.5 }];
  assert.equal(tipoDeCambioVigente(tipos, "2026-12-13"), 20.5);
  assert.equal(tipoDeCambioVigente(tipos, "2026-12-15"), undefined);
  assert.equal(aPesos(10000, 20.5), 205000);
});
