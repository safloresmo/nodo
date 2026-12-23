import assert from "node:assert/strict";
import { test } from "node:test";
import { type ConfigDeFondo, DESDE_DE_SIEMPRE, estadoDeFondo, estimarFondo, fechasDePago, proximaEntrega } from "../src/index.ts";

// Cifras inventadas y fechas fijas: nada aquí lee el reloj.

const cfg = (extra: Partial<ConfigDeFondo> = {}): ConfigDeFondo => ({ desde: DESDE_DE_SIEMPRE, hasta: null, porcentaje_trabajador: 10, empresa_iguala: true, porcentaje_empresa: null, tope_anual: null, entrega_mes: 12, entrega_dia: 15, ...extra });
const estado = (e: Partial<Parameters<typeof estadoDeFondo>[0]>) => estadoDeFondo({ configs: [], recibos_con_ahorro: 0, recibos_sin_entregar: 0, entregas: [], hoy: "2026-12-23", ...e });

test("sin nada, sin configurar", () => assert.equal(estado({}).estado, "sin_configurar"));

test("una configuración sin fecha y sin recibos con ahorro es preparado, no activo (los datos de hoy del dueño)", () => {
  const l = estado({ configs: [cfg()] });
  assert.deepEqual(l, { estado: "preparado", empieza: null, pregunta_si_empezo: false });
});

test("con fecha futura, por empezar; con fecha pasada y sin recibos, en marcha", () => {
  assert.deepEqual(estado({ configs: [cfg({ hasta: "2027-01-07" }), cfg({ desde: "2027-01-08" })] }), { estado: "por_empezar", empieza: "2027-01-08", pregunta_si_empezo: false });
  assert.equal(estado({ configs: [cfg({ hasta: "2026-12-10" }), cfg({ desde: "2026-12-11" })] }).estado, "en_marcha");
});

test("recibos con ahorro sin que nadie haya dicho que empezó: en marcha y se pregunta", () => {
  assert.deepEqual(estado({ configs: [cfg()], recibos_con_ahorro: 2, recibos_sin_entregar: 2 }), { estado: "en_marcha", empieza: null, pregunta_si_empezo: true });
  assert.equal(estado({ configs: [cfg({ desde: "2026-11-01" })], recibos_con_ahorro: 2, recibos_sin_entregar: 2 }).pregunta_si_empezo, false);
});

test("una configuración cerrada en el pasado es pausado, y tras cobrar todo es entregado", () => {
  assert.equal(estado({ configs: [cfg({ desde: "2026-01-01", hasta: "2026-12-01" })], recibos_con_ahorro: 3, recibos_sin_entregar: 3 }).estado, "pausado");
  assert.equal(estado({ configs: [cfg({ desde: "2026-01-01" })], recibos_con_ahorro: 3, recibos_sin_entregar: 0, entregas: [{ fecha: "2026-12-15" }] }).estado, "entregado");
});

test("los días de pago: semana, quincena, mes con fin de mes y catorcena", () => {
  assert.deepEqual(fechasDePago("2026-12-18", "Semanal", "2027-01-08"), ["2026-12-18", "2026-12-25", "2027-01-01", "2027-01-08"]);
  assert.deepEqual(fechasDePago("2026-12-15", "Quincenal", "2027-01-15"), ["2026-12-15", "2026-12-31", "2027-01-15"]);
  assert.deepEqual(fechasDePago("2027-01-31", "Mensual", "2027-04-30"), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(fechasDePago("2026-12-18", "Catorcenal", "2027-01-15"), ["2026-12-18", "2027-01-01", "2027-01-15"]);
});

test("la entrega es el siguiente día del mes dicho; sin día, el último", () => {
  assert.equal(proximaEntrega({ entrega_mes: 12, entrega_dia: 15 }, "2026-12-23"), "2027-12-15");
  assert.equal(proximaEntrega({ entrega_mes: 12, entrega_dia: null }, "2026-12-23"), "2026-12-31");
  assert.equal(proximaEntrega({ entrega_mes: null, entrega_dia: null }, "2026-12-23"), null);
});

test("el estimado en centavos: 10 % de un sueldo semanal, la empresa iguala, hasta la entrega", () => {
  const e = estimarFondo({ config: cfg(), sueldo_periodo: 200000, periodicidad: "Semanal", primer_pago: "2027-01-08" });
  assert.equal(e.por_pago, 20000);
  assert.equal(e.entrega, "2027-12-15");
  assert.equal(e.pagos, 49);
  assert.deepEqual([e.tuyo, e.empresa, e.total], [980000, 980000, 1960000]);
});

test("si no se sabe si la empresa pone, solo lo tuyo; con otro porcentaje, proporcional; con tope, topado", () => {
  const base = { sueldo_periodo: 200000, periodicidad: "Semanal" as const, primer_pago: "2027-01-08" };
  const noSe = estimarFondo({ ...base, config: cfg({ empresa_iguala: false }) });
  assert.deepEqual([noSe.empresa, noSe.total], [null, 980000]);
  const mitad = estimarFondo({ ...base, config: cfg({ empresa_iguala: false, porcentaje_empresa: 5 }) });
  assert.equal(mitad.empresa, 490000);
  const nada = estimarFondo({ ...base, config: cfg({ empresa_iguala: false, porcentaje_empresa: 0 }) });
  assert.deepEqual([nada.empresa, nada.total], [0, 980000]);
  const tope = estimarFondo({ ...base, config: cfg({ tope_anual: 300000 }) });
  assert.equal(tope.empresa, 300000);
});

test("sin sueldo o sin porcentaje no hay cifra inventada", () => {
  assert.equal(estimarFondo({ config: cfg(), sueldo_periodo: null, periodicidad: "Semanal", primer_pago: "2027-01-08" }).total, null);
  assert.equal(estimarFondo({ config: cfg({ porcentaje_trabajador: null }), sueldo_periodo: 200000, periodicidad: "Semanal", primer_pago: "2027-01-08" }).por_pago, null);
  assert.equal(estimarFondo({ config: cfg({ entrega_mes: null, entrega_dia: null }), sueldo_periodo: 200000, periodicidad: "Semanal", primer_pago: "2027-01-08" }).total, null);
});
