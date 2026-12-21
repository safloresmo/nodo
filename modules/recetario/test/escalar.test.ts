import assert from "node:assert/strict";
import { test } from "node:test";
import { ingredienteTexto } from "@nodo/core";
import { escalar, escalarIngredientes, texto } from "../src/escalar.ts";

test("cuartos en unidades de cocina", () => {
  assert.equal(escalar(1, "taza", 4, 6), 1.5);
  assert.equal(escalar(1, "cucharada", 4, 5), 1.25);
  assert.equal(escalar(1, "Cucharadita", 3, 1), 0.25);
  assert.equal(escalar(1, "taza", 8, 1), 0.25, "no baja de un cuarto");
});

test("medios en piezas", () => {
  assert.equal(escalar(2, "pieza", 4, 6), 3);
  assert.equal(escalar(1, "piezas", 4, 5), 1.5);
  assert.equal(escalar(1, "pieza", 10, 1), 0.5);
});

test("dos decimales en lo demás", () => {
  assert.equal(escalar(250, "g", 3, 4), 333.33);
  assert.equal(escalar(1, null, 3, 1), 0.33);
  assert.equal(escalar(0, "taza", 2, 4), 0);
});

test("mismas porciones no cambia nada", () => {
  assert.deepEqual(escalarIngredientes([{ cantidad: 1.5, unidad: "taza", nombre: "arroz" }, { nombre: "sal" }], 4, 4), [{ cantidad: 1.5, unidad: "taza", nombre: "arroz" }, { cantidad: null, nombre: "sal" }]);
});

test("el texto se lee como se diría", () => {
  assert.equal(texto({ cantidad: 1.5, unidad: "taza", nombre: "arroz" }), "1 1/2 tazas");
  assert.equal(texto({ cantidad: 0.25, unidad: "cucharadita", nombre: "sal" }), "1/4 cucharadita");
  assert.equal(texto({ cantidad: 333.33, unidad: "g", nombre: "harina" }), "333.33 g");
  assert.equal(texto({ nombre: "sal" }), "");
});

test("la unidad concuerda con la cantidad y la frase lleva «de»", () => {
  const frase = (cantidad: number | null, unidad: string | null, nombre: string) => ingredienteTexto({ cantidad, unidad, nombre });
  assert.equal(frase(2, "taza", "arroz"), "2 tazas de arroz");
  assert.equal(frase(2, "tazas", "arroz"), "2 tazas de arroz");
  assert.equal(frase(1, "tazas", "arroz"), "1 taza de arroz");
  assert.equal(frase(0.5, "taza", "leche"), "1/2 taza de leche");
  assert.equal(frase(1.5, "taza", "leche"), "1 1/2 tazas de leche");
  assert.equal(frase(3, "diente", "ajo"), "3 dientes de ajo");
  assert.equal(frase(1, "Cucharadita", "sal"), "1 cucharadita de sal");
  assert.equal(frase(3, "cucharadita", "sal"), "3 cucharaditas de sal");
  assert.equal(frase(400, "g", "papa"), "400 g de papa");
  assert.equal(frase(0.5, "kg", "papa"), "0.5 kg de papa");
  assert.equal(frase(2, "l", "leche"), "2 l de leche");
  assert.equal(frase(2, "bolsa", "arroz"), "2 bolsa de arroz", "una unidad desconocida se deja tal cual");
});

test("las piezas no llevan unidad ni «de» y el nombre no se pluraliza", () => {
  assert.equal(ingredienteTexto({ cantidad: 4, unidad: "pieza", nombre: "tortilla de harina" }), "4 × tortilla de harina");
  assert.equal(ingredienteTexto({ cantidad: 1, unidad: "piezas", nombre: "pollo" }), "1 × pollo");
  assert.equal(ingredienteTexto({ cantidad: 1.5, unidad: null, nombre: "huevo" }), "1 1/2 × huevo");
  assert.equal(texto({ cantidad: 4, unidad: "pieza", nombre: "tortilla" }), "4");
});

test("sin cantidad, la unidad va detrás del nombre", () => {
  assert.equal(ingredienteTexto({ unidad: "al gusto", nombre: "sal" }), "sal, al gusto");
  assert.equal(ingredienteTexto({ nombre: "sal" }), "sal");
});
