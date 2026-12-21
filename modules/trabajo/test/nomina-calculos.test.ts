import assert from "node:assert/strict";
import { test } from "node:test";
import type { Empleo } from "../src/calculos.ts";
import type { ReciboD } from "../src/leer.ts";
import { PERIODICIDAD_SAT, nominaEnPesos, periodoDeClaveSat, periodosDePago, proximoPago, recibosQueFaltan } from "../src/nomina.ts";

// Periodicidad sin base de datos: los cuatro periodos, sus fechas de pago esperadas, el próximo pago y los recibos que faltan.

const emp = (periodo: Empleo["periodo"], extra: Partial<Empleo> = {}) => ({ periodo, ancla: null, dias_para_pago: 0, ingreso: null, hasta: null, ...extra });
const recibo = (desde: string, hasta: string, extra: Partial<ReciboD> = {}): ReciboD => ({ empleo: "e", periodo_desde: desde, periodo_hasta: hasta, fecha_pago: hasta, dias_pagados: null, total_percepciones: 100, total_deducciones: 0, total_otros_pagos: 0, neto: 100, moneda: "MXN", folio_fiscal: null, tipo_nomina: "ordinaria", origen: "capturado", periodicidad: null, salario_base_cotizacion: null, salario_diario_integrado: null, ingreso_finanzas: null, nota: null, ...extra });

test("los cuatro periodos con su fecha de pago esperada (cierre más los días que tarda)", () => {
  const f = (e: ReturnType<typeof emp>) => periodosDePago(e, "2026-12-07", "2027-01-10").map((p) => [p.desde, p.hasta, p.paga_el]);
  assert.deepEqual(f(emp("Semanal", { dias_para_pago: 4 })).slice(0, 2), [["2026-12-07", "2026-12-13", "2026-12-17"], ["2026-12-14", "2026-12-20", "2026-12-24"]]);
  // catorcenal cuenta desde su día de ancla
  assert.deepEqual(f(emp("Catorcenal", { ancla: "2026-12-03", dias_para_pago: 3 })).slice(0, 2), [["2026-12-03", "2026-12-16", "2026-12-19"], ["2026-12-17", "2026-12-30", "2027-01-02"]]);
  assert.deepEqual(f(emp("Quincenal")), [["2026-12-01", "2026-12-15", "2026-12-15"], ["2026-12-16", "2026-12-31", "2026-12-31"], ["2027-01-01", "2027-01-15", "2027-01-15"]]);
  assert.deepEqual(f(emp("Mensual", { dias_para_pago: 2 })), [["2026-12-01", "2026-12-31", "2027-01-02"], ["2027-01-01", "2027-01-31", "2027-02-02"]]);
  assert.deepEqual([PERIODICIDAD_SAT.Semanal, PERIODICIDAD_SAT.Catorcenal, PERIODICIDAD_SAT.Quincenal, PERIODICIDAD_SAT.Mensual], ["02", "03", "04", "05"]);
  assert.deepEqual(["02", "3", "04", "05", "99", null].map(periodoDeClaveSat), ["Semanal", "Catorcenal", "Quincenal", "Mensual", null, null]);
});

test("el próximo pago salta lo que ya tiene recibo y respeta ingreso y baja del empleo", () => {
  const q = emp("Quincenal", { ingreso: "2026-12-08" });
  assert.deepEqual(proximoPago(q, [], "2026-12-15"), { fecha: "2026-12-15", periodo_desde: "2026-12-01", periodo_hasta: "2026-12-15", en_dias: 0, estimado: true });
  // con el recibo de la primera quincena (parcial: empezó el 8), el siguiente es el del 31
  assert.equal(proximoPago(q, [recibo("2026-12-08", "2026-12-15")], "2026-12-15")!.fecha, "2026-12-31");
  // una nómina extraordinaria del mismo periodo no cuenta como el recibo ordinario
  assert.equal(proximoPago(q, [recibo("2026-12-01", "2026-12-15", { tipo_nomina: "extraordinaria" })], "2026-12-15")!.fecha, "2026-12-15");
  // un empleo que ya terminó no tiene próximo pago
  assert.equal(proximoPago(emp("Mensual", { hasta: "2026-10-31" }), [], "2026-12-15"), null);
});

test("recibos que faltan: periodos ya pagados sin recibo, desde el ingreso; sin ingreso ni recibos no hay desde dónde contar", () => {
  const s = emp("Semanal", { ingreso: "2026-12-08", dias_para_pago: 5 });
  // hoy 2026-12-22: pagó el periodo del 7 al 13 (el 18) y el del 14 al 20 aún no (el 25)
  const a = recibosQueFaltan(s, [], "2026-12-22");
  assert.deepEqual(a.faltan.map((f) => [f.desde, f.paga_el, f.dias_de_atraso]), [["2026-12-07", "2026-12-18", 4]]);
  assert.equal(a.desde, "2026-12-08");
  assert.deepEqual(recibosQueFaltan(s, [recibo("2026-12-08", "2026-12-13")], "2026-12-22").faltan, []);
  assert.deepEqual(recibosQueFaltan(s, [], "2026-12-25").faltan.map((f) => f.desde), ["2026-12-07"], "el pago del 25 es hoy: aún no falta");
  assert.deepEqual(recibosQueFaltan(s, [], "2026-12-26").faltan.map((f) => f.desde), ["2026-12-07", "2026-12-14"]);
  assert.deepEqual(recibosQueFaltan(emp("Semanal"), [], "2026-12-22"), { faltan: [], desde: null });
  // sin ingreso, cuenta desde el primer recibo
  assert.deepEqual(recibosQueFaltan(emp("Quincenal"), [recibo("2026-10-01", "2026-10-15")], "2026-11-20").faltan.map((f) => f.desde), ["2026-10-16", "2026-11-01"]);
  // nunca más de un año atrás
  assert.ok(recibosQueFaltan(emp("Semanal", { ingreso: "2015-01-01" }), [], "2026-12-22").faltan.length <= 54);
});

test("la lectura pasa a pesos solo el dinero, no los conteos ni los días", () => {
  assert.deepEqual(nominaEnPesos({ recibos: 2, bruto: 250000, por_grupo: { isr: 18000, otros: 5 }, dias_pagados: 7, horas: 24, isr_pct_del_bruto: 7.2, ganado_estimado: 240000, diferencia: -100, clave_sat: "02" }), { recibos: 2, bruto: "2500.00", por_grupo: { isr: "180.00", otros: "0.05" }, dias_pagados: 7, horas: 24, isr_pct_del_bruto: 7.2, ganado_estimado: "2400.00", diferencia: "-1.00", clave_sat: "02" });
});
