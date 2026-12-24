import assert from "node:assert/strict";
import { test } from "node:test";
import { lecturaDeServicio, nombreDePeriodo, pagadoEnElAnio, unidadPorOmision } from "../src/energia-calculos.ts";

// Lo que se puede decir de los recibos sin inventar: contra el periodo anterior y contra el mismo del año pasado.

const pago = (fecha: string, pesos: number, consumo: number | null = null) => ({ fecha, monto: pesos * 100, consumo, unidad: consumo === null ? null : "kWh" });

test("sin recibos no hay lectura", () => {
  assert.equal(lecturaDeServicio("Luz", [], 2, "2026-12-24"), null);
});

test("un solo recibo dice lo pagado y no compara", () => {
  const l = lecturaDeServicio("Luz", [pago("2026-12-10", 450, 150)], 2, "2026-12-24")!;
  assert.equal(l.frase, "Este bimestre pagaste $450.00 de luz.");
  assert.equal(l.contra_anio, null);
  assert.equal(l.contra_anterior, null);
  assert.equal(l.ultimo.por_unidad, 300);
  assert.equal(l.unidad, "kWh");
});

test("con el mismo bimestre del año pasado, la frase compara contra ese", () => {
  const l = lecturaDeServicio("Luz", [pago("2025-12-12", 400, 200), pago("2026-10-11", 500, 250), pago("2026-12-10", 460, 230)], 2, "2026-12-24")!;
  assert.equal(l.frase, "Este bimestre pagaste $460.00 de luz, 15 % más que el mismo bimestre del año pasado.");
  assert.equal(l.contra_anio!.pct_costo, 15);
  assert.equal(l.contra_anio!.pct_consumo, 15);
  assert.equal(l.contra_anio!.pct_por_unidad, 0);
  assert.equal(l.contra_anterior!.pct_costo, -8);
  assert.equal(l.periodos.length, 3);
});

test("sin año pasado compara con el periodo anterior, y si bajó lo dice", () => {
  const l = lecturaDeServicio("Agua", [pago("2026-10-05", 200, 10), pago("2026-12-05", 150, 8)], 2, "2026-12-24")!;
  assert.equal(l.frase, "Este bimestre pagaste $150.00 de agua, 25 % menos que el bimestre anterior.");
  assert.equal(l.unidad, "m³");
});

test("un recibo viejo se llama «el último» y un pago igual, «igual»", () => {
  const l = lecturaDeServicio("Gas", [pago("2026-01-05", 300), pago("2026-03-05", 300)], 1, "2026-12-24", "litros")!;
  assert.equal(l.frase, "En el último mes pagaste $300.00 de gas, igual que el mes anterior.");
  assert.equal(l.unidad, "litros");
  assert.equal(l.en_curso, false);
});

test("sin consumo no hay costo por unidad y nunca se divide entre cero", () => {
  const l = lecturaDeServicio("Luz", [pago("2026-10-01", 100, 0), pago("2026-12-01", 100, null)], 2, "2026-12-24")!;
  assert.equal(l.ultimo.por_unidad, null);
  assert.equal(l.contra_anterior!.pct_por_unidad, null);
});

test("el periodo se llama como se paga y la unidad de siempre es la primera", () => {
  assert.deepEqual([1, 2, 3, 6, 12, null].map(nombreDePeriodo), ["mes", "bimestre", "trimestre", "semestre", "periodo", "periodo"]);
  assert.equal(unidadPorOmision("Gas"), "litros");
});

test("lo pagado en el año va por servicio y por mes, y no cuenta otros años", () => {
  const r = pagadoEnElAnio([{ servicio: "Luz", fecha: "2026-02-01", monto: 500 }, { servicio: "Luz", fecha: "2026-04-01", monto: 700 }, { servicio: "Agua", fecha: "2026-04-03", monto: 100 }, { servicio: "Gas", fecha: "2025-12-31", monto: 900 }], 2026);
  assert.equal(r.total, 1300);
  assert.equal(r.porServicio.get("Luz")!.pagos, 2);
  assert.equal(r.porServicio.has("Gas"), false);
  assert.equal(r.meses[3], 800);
});
