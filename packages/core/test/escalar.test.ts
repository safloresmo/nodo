import assert from "node:assert/strict";
import { test } from "node:test";
import { escalar } from "../src/escalar.ts";

test("lo que se cuenta entero sube a enteros, aunque sea de dos porciones a tres", () => {
  assert.equal(escalar(3, "diente", 2, 3), 5);
  assert.equal(escalar(1, "lata", 2, 3), 2);
  assert.equal(escalar(1, "hojas", 2, 3), 2);
  assert.equal(escalar(2, "rebanada", 4, 5), 3);
  assert.equal(escalar(1, "sobre", 4, 1), 1, "al reducir no baja de uno");
});

test("el huevo se decide por unidad y por nombre", () => {
  assert.equal(escalar(1, "pieza", 2, 3, "huevo"), 2);
  assert.equal(escalar(1, null, 2, 3, "Huevos"), 2);
  assert.equal(escalar(3, "pieza", 4, 3, "huevo"), 3);
  assert.equal(escalar(4, "pieza", 4, 3, "tortilla de harina"), 3);
});

test("piezas partibles, hacia arriba en medios", () => {
  assert.equal(escalar(0.5, "pieza", 2, 3, "cebolla"), 1);
  assert.equal(escalar(0.5, "pieza", 2, 3), 1);
  assert.equal(escalar(1, "pieza", 4, 5, "cebolla"), 1.5);
  assert.equal(escalar(1, "pieza", 10, 1, "cebolla"), 0.5);
  assert.equal(escalar(2, "piezas", 4, 3, "jitomate"), 1.5);
});

test("tazas y cucharadas al cuarto más cercano sin llegar a cero", () => {
  assert.equal(escalar(1, "taza", 4, 6), 1.5);
  assert.equal(escalar(1, "Cucharadas", 4, 5), 1.25);
  assert.equal(escalar(1, "taza", 8, 1), 0.25);
  assert.equal(escalar(0, "taza", 2, 4), 0);
});

test("gramos y mililitros sin fracciones raras", () => {
  assert.equal(escalar(250, "g", 3, 4), 333);
  assert.equal(escalar(100, "ml", 3, 4), 133);
  assert.equal(escalar(5, "g", 3, 4), 6.5);
  assert.equal(escalar(1, "kg", 3, 4), 1.33);
});

test("el ruido de la coma flotante no sube una cantidad", () => {
  assert.equal(escalar(3.0000001, "diente", 4, 4), 3.0000001, "mismas porciones, idéntico");
  assert.equal(escalar(1.0000001, "diente", 1, 3), 3);
  assert.equal(escalar(0.1 * 3, "diente", 1, 10), 3);
  assert.equal(escalar(1, "diente", 3, 9), 3);
});

test("con las porciones originales todo queda idéntico", () => {
  for (const [c, u] of [[0.3, "pieza"], [333.33, "g"], [2.7, "diente"], [1.1, "taza"]] as const) assert.equal(escalar(c, u, 4, 4), c);
});
