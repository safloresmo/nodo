import assert from "node:assert/strict";
import { test } from "node:test";
import { alMes, diasDeTira, fechaDeCero, nivelDe, resumenDeGasto, serieDeDeuda } from "../src/finanzas/dibujos.ts";

const deuda = (extra: object) => ({ cuenta: "c", nombre: "Tarjeta", moneda: "MXN", debe: "3000.00", liquidacion: null, pagando_completo: null, pago_mensual: null, ...extra }) as Parameters<typeof serieDeDeuda>[0];

test("la tira de días baja con cada pago y la última barra es todo lo que se resta", () => {
  const d = diasDeTira(100000, [{ concepto: "Luz", fecha: "2026-01-03", monto: 20000 }, { concepto: "Tarjeta", fecha: "2026-01-05", monto: 30000 }, { concepto: "Meta", fecha: null, monto: 10000 }], "2026-01-01");
  assert.deepEqual(d.map((x) => x.queda), [90000, 90000, 70000, 70000, 40000]);
  assert.deepEqual(d.map((x) => x.fecha), ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"]);
  assert.deepEqual(d[2]!.pagos, [{ concepto: "Luz", monto: 20000 }]);
});
test("la tira sin pagos con fecha es un solo día, y lo que cae después del tope se junta en el último", () => {
  assert.equal(diasDeTira(50000, [], "2026-01-01").length, 1);
  const d = diasDeTira(100000, [{ concepto: "Lejos", fecha: "2026-06-01", monto: 40000 }], "2026-01-01", 10);
  assert.equal(d.length, 11);
  assert.equal(d.at(-1)!.queda, 60000);
  assert.equal(d[0]!.queda, 100000);
});

test("la fecha de cero es la última liquidación; sin datos no hay fecha y sin fin se avisa", () => {
  const a = deuda({ liquidacion: { sin_fin: false, fecha: "2027-03-05", n_pagos: 3 } });
  const b = deuda({ debe: "500.00", pagando_completo: { fecha: "2027-01-25" } });
  assert.deepEqual(fechaDeCero([a, b]), { fecha: "2027-03-05", sinFin: false });
  assert.deepEqual(fechaDeCero([deuda({})]), { fecha: null, sinFin: false });
  assert.deepEqual(fechaDeCero([deuda({ liquidacion: { sin_fin: true } })]), { fecha: null, sinFin: true });
  assert.deepEqual(fechaDeCero([deuda({ debe: "0.00", liquidacion: { sin_fin: true } })]), { fecha: null, sinFin: false });
  assert.deepEqual(fechaDeCero([]), { fecha: null, sinFin: false });
});

test("la serie de una deuda baja por su tabla de pagos o en partes iguales, y sin datos no existe", () => {
  assert.deepEqual(serieDeDeuda(deuda({ pagando_completo: { fecha: "2027-03-08" } }), undefined, "2026-12-23"), [300000, 200000, 100000, 0]);
  const filas = [{ fecha: "2027-01-05", saldo: "800.00" }, { fecha: "2027-02-05", saldo: "0.00" }];
  assert.deepEqual(serieDeDeuda(deuda({ debe: "1000.00", liquidacion: { sin_fin: false, fecha: "2027-02-05", n_pagos: 2 } }), filas, "2026-12-23"), [100000, 80000, 0]);
  assert.equal(serieDeDeuda(deuda({}), undefined, "2026-12-23"), null);
  assert.equal(serieDeDeuda(deuda({ debe: "0.00", pagando_completo: { fecha: "2027-03-08" } }), undefined, "2026-12-23"), null);
});

test("lo que aporta una fuente al mes sale de su frecuencia, y sin monto o frecuencia no se suma", () => {
  const f = (frecuencia: string | null, monto: string | null) => ({ ingreso: "i", nombre: "Sueldo", monto, moneda: "MXN", frecuencia, estado: "activo" });
  assert.equal(alMes(f("mensual", "3000.00")), 300000);
  assert.equal(alMes(f("quincenal", "14500.00")), 2_900_000);
  assert.equal(alMes(f("semanal", "1200.00")), 520000);
  assert.equal(alMes(f("anual", "12000.00")), 100000);
  assert.equal(alMes(f(null, "100.00")), null);
  assert.equal(alMes(f("mensual", null)), null);
});

test("la intensidad de un día va por cuartos del día más fuerte", () => {
  assert.deepEqual([0, 25, 50, 80, 81, 100].map((v) => nivelDe(v, 100)), [0, 1, 2, 3, 4, 4]);
  assert.equal(nivelDe(-500, 100), 0);
});

test("la frase de cuánto se fue: total, días contados hasta hoy, al día y el día más fuerte", () => {
  const p = new Map([["2026-01-01", 10000], ["2026-01-03", 30000]]);
  assert.deepEqual(resumenDeGasto(p, "2026-01-01", "2026-01-31", "2026-01-04"), { total: 40000, dias: 4, alDia: 10000, fuerte: ["2026-01-03", 30000] });
  assert.deepEqual(resumenDeGasto(new Map(), "2026-01-01", "2026-01-31", "2026-01-04"), { total: 0, dias: 4, alDia: 0, fuerte: null });
  assert.equal(resumenDeGasto(new Map(), "2026-02-01", "2026-02-28", "2026-01-04").dias, 1);
});
