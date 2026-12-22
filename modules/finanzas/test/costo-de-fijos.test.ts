import assert from "node:assert/strict";
import { test } from "node:test";
import { costoDeFijos } from "../src/costo-de-fijos.ts";
import type { Recurrente, Reg } from "../src/leer.ts";
import { calcularResumen, enPesos } from "../src/resumen.ts";

const f = (monto: number | null, frecuencia: Recurrente["frecuencia"], extra: Partial<Recurrente> = {}): Reg<Recurrente> => ({
  id: `r${monto}${frecuencia}`,
  version: 1,
  d: { nombre: "Cargo", monto, moneda: "MXN", frecuencia, dia: null, siguiente_fecha: "2027-01-10", cuenta: null, categoria: null, estado: "activo", ...extra },
});
const costo = (...r: Reg<Recurrente>[]) => costoDeFijos({ recurrentes: r });

test("sin cargos fijos no hay nada que decir", () => {
  assert.deepEqual(costo(), { por_moneda: [], sin_monto: 0, terminan_antes_de_un_anio: 0 });
});

test("cada frecuencia por su cuenta: 100.00 pesos", () => {
  // anual: 1 vez; mensual: 12; quincenal: 24; semanal: 52; el mes es el año entre 12
  assert.deepEqual(costo(f(10_000, "anual")).por_moneda, [{ moneda: "MXN", cuantos: 1, al_anio: 10_000, al_mes: 833 }]);
  assert.deepEqual(costo(f(10_000, "mensual")).por_moneda, [{ moneda: "MXN", cuantos: 1, al_anio: 120_000, al_mes: 10_000 }]);
  assert.deepEqual(costo(f(10_000, "quincenal")).por_moneda, [{ moneda: "MXN", cuantos: 1, al_anio: 240_000, al_mes: 20_000 }]);
  assert.deepEqual(costo(f(10_000, "semanal")).por_moneda, [{ moneda: "MXN", cuantos: 1, al_anio: 520_000, al_mes: 43_333 }]);
});

test("varios cargos se suman en centavos y el mes se redondea una sola vez", () => {
  // 100.00 anual + 100.00 anual + 100.00 anual: 300.00 al año, 25.00 al mes (no 3 x 8.33)
  const r = costo(f(10_000, "anual", { nombre: "a" }), { ...f(10_000, "anual"), id: "b" }, { ...f(10_000, "anual"), id: "c" });
  assert.deepEqual(r.por_moneda, [{ moneda: "MXN", cuantos: 3, al_anio: 30_000, al_mes: 2_500 }]);
});

test("sin frecuencia cuenta como mensual", () => {
  assert.equal(costo(f(5_000, null)).por_moneda[0]!.al_anio, 60_000);
});

test("dos monedas no se mezclan: pesos primero", () => {
  const r = costo(f(10_000, "mensual", { moneda: "USD" }), f(20_000, "mensual"), { ...f(5_000, "anual"), id: "x", d: { ...f(5_000, "anual").d, moneda: "EUR" } });
  assert.deepEqual(r.por_moneda, [
    { moneda: "MXN", cuantos: 1, al_anio: 240_000, al_mes: 20_000 },
    { moneda: "EUR", cuantos: 1, al_anio: 5_000, al_mes: 417 },
    { moneda: "USD", cuantos: 1, al_anio: 120_000, al_mes: 10_000 },
  ]);
});

test("los pausados y cancelados no cuentan; los que no traen monto se avisan", () => {
  const r = costo(f(10_000, "mensual"), { ...f(99_900, "mensual", { estado: "pausado" }), id: "p" }, { ...f(99_900, "mensual", { estado: "cancelado" }), id: "c" }, { ...f(null, "mensual"), id: "n" });
  assert.deepEqual(r, { por_moneda: [{ moneda: "MXN", cuantos: 1, al_anio: 120_000, al_mes: 10_000 }], sin_monto: 1, terminan_antes_de_un_anio: 0 });
});

test("el resumen lo trae", () => {
  const d = { area: "a", colecciones: {}, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [f(10_000, "mensual")], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], plan: [] };
  assert.equal(calcularResumen(d, "2026-12-20").costo_de_fijos.por_moneda[0]!.al_anio, 120_000);
  // lo que sale por la acción: el dinero en pesos y la cantidad de cargos sin tocar
  assert.deepEqual((enPesos(calcularResumen(d, "2026-12-20")) as any).costo_de_fijos.por_moneda, [{ moneda: "MXN", cuantos: 1, al_anio: "1200.00", al_mes: "100.00" }]);
});
