import assert from "node:assert/strict";
import { test } from "node:test";
import { sinRepetidos } from "../src/paginas/hoy-repetidos.ts";

test("sinRepetidos: el gasto del mes sale de Hoy solo si la tarjeta de su área se muestra", () => {
  const r = [{ area: "fin", tipo: "gasto_mes" }, { area: "fin", tipo: "por_confirmar" }, { area: "otra", tipo: "gasto_mes" }];
  assert.deepEqual(sinRepetidos(r, ["fin"]), [{ area: "fin", tipo: "por_confirmar" }, { area: "otra", tipo: "gasto_mes" }]);
  assert.equal(sinRepetidos(r, []).length, 3);
});
