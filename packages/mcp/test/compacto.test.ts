import assert from "node:assert/strict";
import { test } from "node:test";
import { compactar } from "../src/compacto.ts";

const A = "01a29421-23e4-750a-b742-30f784d9b892";
const C = "01a29421-23e4-750a-b742-30f784d9b893";

test("quita nulls y arreglos vacíos de los objetos (menos las listas de primer nivel), no de los arreglos ni los falsos", () => {
  assert.deepEqual(compactar({ a: null, b: [], c: 0, d: false, e: "", f: [null, 1], g: { h: null, i: [] } }), { b: [], c: 0, d: false, e: "", f: [null, 1], g: {} });
});
test("pone el nombre junto al id que la misma respuesta nombra, sin tocar quien lo define", () => {
  const r = compactar({ cuentas: [{ cuenta: A, nombre: "Nómina" }], movimientos: [{ cuenta: A, concepto: "Taco" }, { cuenta: C, concepto: "x" }], recurrente: { nombre: "Netflix", cuenta: A } }) as any;
  assert.deepEqual(r.cuentas[0], { cuenta: A, nombre: "Nómina" });
  assert.deepEqual(r.movimientos[0], { cuenta: A, cuenta_nombre: "Nómina", concepto: "Taco" });
  assert.equal(r.movimientos[1].cuenta_nombre, undefined);
  assert.equal(r.recurrente.cuenta_nombre, "Nómina");
});
