import assert from "node:assert/strict";
import { test } from "node:test";
import { cargoVigente, cobraEn, loQueVence, siguienteFecha } from "../src/calculos.ts";
import { costoDeFijos } from "../src/costo-de-fijos.ts";
import type { Datos, Recurrente, Reg } from "../src/leer.ts";
import { type EntradaProyeccion, proyectar } from "../src/planeacion.ts";
import { puedesGastar } from "../src/puedes-gastar.ts";

// «Termina el»: un cobro posterior a esa fecha no existe; el del mismo día sí. Sin ella, todo sigue igual.

const FRECUENCIAS = ["semanal", "quincenal", "mensual", "anual"] as const;

test("la regla: antes, el mismo día y después del siguiente cobro", () => {
  const r = (termina: string | null) => ({ estado: "activo", siguiente_fecha: "2026-12-20", termina });
  assert.equal(cargoVigente(r("2026-12-19")), false);
  assert.equal(cargoVigente(r("2026-12-20")), true);
  assert.equal(cargoVigente(r("2026-12-21")), true);
  assert.equal(cargoVigente(r(null)), true);
  assert.equal(cargoVigente({ siguiente_fecha: "2026-12-20" }), true);
  assert.equal(cargoVigente({ ...r("2027-01-01"), estado: "pausado" }), false);
  assert.equal(cobraEn("2026-12-20", "2026-12-20"), true);
  assert.equal(cobraEn("2026-12-20", "2026-12-21"), false);
});

test("al registrar el último cobro, la siguiente fecha pasa de «termina» y el cargo termina, en cada frecuencia", () => {
  for (const f of FRECUENCIAS) {
    const ultimo = "2026-12-15";
    const siguiente = siguienteFecha(ultimo, f, null);
    assert.ok(siguiente > ultimo);
    assert.equal(cargoVigente({ siguiente_fecha: ultimo, termina: ultimo }), true, `${f}: el último cobro aún cuenta`);
    assert.equal(cargoVigente({ siguiente_fecha: siguiente, termina: ultimo }), false, `${f}: después ya no`);
    // si termina cae justo en el cobro siguiente, ese todavía existe
    assert.equal(cargoVigente({ siguiente_fecha: siguiente, termina: siguiente }), true);
  }
});

const cargo = (extra: Partial<Recurrente> = {}) => ({ registro: "r", nombre: "Streaming", siguiente_fecha: "2026-12-20", monto: 20_000, moneda: "MXN", estado: "activo", ...extra });

test("lo que vence: el cargo terminado ya no sale; el del último día sí; sin termina, igual que siempre", () => {
  const vence = (c: object) => loQueVence([], [c as never], "2026-12-18", 7).map((v) => v.concepto);
  assert.deepEqual(vence(cargo()), ["Streaming"]);
  assert.deepEqual(vence(cargo({ termina: null })), ["Streaming"]);
  assert.deepEqual(vence(cargo({ termina: "2026-12-20" })), ["Streaming"]);
  assert.deepEqual(vence(cargo({ termina: "2026-12-19" })), []);
  // atrasado pero dentro de su plazo: sigue saliendo, marcado
  assert.deepEqual(loQueVence([], [cargo({ siguiente_fecha: "2026-12-10", termina: "2026-12-15" }) as never], "2026-12-18", 7).map((v) => v.vencido), [true]);
});

const base = (r: Partial<Recurrente> & { frecuencia: Recurrente["frecuencia"] }): EntradaProyeccion => ({
  hoy: "2026-12-13",
  meses: 3,
  cuentas: [{ id: "n", nombre: "Nómina", clase: "corriente", moneda: "MXN", saldo: 1_000_000, dia_corte: null, dia_pago: null, tasa: null, pago_minimo: null, paga_con: null }],
  movimientos: [],
  cuotas: [],
  recurrentes: [{ nombre: "Gym", monto: 10_000, moneda: "MXN", dia: null, siguiente_fecha: "2026-12-15", cuenta: "n", estado: "activo", ...r }],
  ingresos: [],
  metas: [],
});
const fechasDe = (e: EntradaProyeccion) => proyectar(e).eventos.filter((x) => x.tipo === "cargo_fijo").map((x) => x.fecha);

test("la proyección se corta en la fecha, con cada frecuencia, y el mismo día entra", () => {
  assert.deepEqual(fechasDe(base({ frecuencia: "semanal", termina: "2026-12-29" })), ["2026-12-15", "2026-12-22", "2026-12-29"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "semanal", termina: "2026-12-28" })), ["2026-12-15", "2026-12-22"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "quincenal", termina: "2027-01-14" })), ["2026-12-15", "2026-12-31"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "quincenal", termina: "2027-01-15" })), ["2026-12-15", "2026-12-31", "2027-01-15"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "mensual", termina: "2027-01-15" })), ["2026-12-15", "2027-01-15"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "mensual", termina: "2027-01-14" })), ["2026-12-15"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "anual", termina: "2027-12-14" })), ["2026-12-15"]);
  assert.deepEqual(fechasDe(base({ frecuencia: "anual", termina: "2026-12-14" })), []);
  // sin termina, lo de siempre
  assert.deepEqual(fechasDe(base({ frecuencia: "mensual" })), fechasDe(base({ frecuencia: "mensual", termina: null })));
  assert.equal(fechasDe(base({ frecuencia: "mensual" })).length, 3);
});

test("un cargo ya terminado no cuenta para el tope de cargos activos", () => {
  const e = base({ frecuencia: "mensual", termina: "2026-12-14" });
  assert.deepEqual(proyectar(e).eventos, []);
});

const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const gym = (extra: Partial<Recurrente> = {}) => reg("g", { nombre: "Gym", monto: 100_000, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2026-12-12", cuenta: "C", categoria: null, estado: "activo", ...extra });
function datos(recurrentes: Reg<Recurrente>[]): Datos {
  const c = reg("C", { nombre: "C", clase: "corriente", moneda: "MXN", banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null });
  const m = reg("1", { cuenta: "C", fecha: "2026-12-01", importe: 1_000_000, moneda: "MXN", clase: "saldo_inicial", concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null });
  return { area: "a", colecciones: {}, cuentas: [c], movimientos: [m], cuotas: [], categorias: [], recurrentes, metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], plan: [] } as unknown as Datos;
}

test("«Puedes gastar» ya no descuenta un cargo terminado, pero sí el de su último día", () => {
  const puedes = (r: Reg<Recurrente>) => puedesGastar(datos([r]), "2026-12-10")!.puedes;
  assert.equal(puedes(gym()), 900_000);
  assert.equal(puedes(gym({ termina: null })), 900_000);
  assert.equal(puedes(gym({ termina: "2026-12-12" })), 900_000);
  assert.equal(puedes(gym({ termina: "2026-12-11" })), 1_000_000);
});

test("costo de fijos: el terminado no suma, no se prorratea y se cuenta cuántos terminan antes de un año", () => {
  const f = (id: string, extra: Partial<Recurrente>) => ({ ...gym(extra), id });
  const r = costoDeFijos({ recurrentes: [f("a", {}), f("b", { termina: "2027-06-12" }), f("c", { termina: "2026-12-01" }), f("d", { termina: "2028-01-01" })] }, "2026-12-10");
  // a, b y d suman completos (100.00 al mes cada uno); c ya terminó
  assert.deepEqual(r.por_moneda, [{ moneda: "MXN", cuantos: 3, al_anio: 3_600_000, al_mes: 300_000 }]);
  assert.equal(r.terminan_antes_de_un_anio, 1);
  // justo a un año ya no es «antes de un año»; sin «hoy» no se cuenta
  assert.equal(costoDeFijos({ recurrentes: [f("e", { termina: "2027-12-10" })] }, "2026-12-10").terminan_antes_de_un_anio, 0);
  assert.equal(costoDeFijos({ recurrentes: [f("e", { termina: "2027-01-10" })] }).terminan_antes_de_un_anio, 0);
});
