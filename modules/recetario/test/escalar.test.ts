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

test("gramos sin fracciones raras y piezas sueltas en medios", () => {
  assert.equal(escalar(250, "g", 3, 4), 333);
  assert.equal(escalar(1, null, 3, 1), 0.5);
  assert.equal(escalar(0, "taza", 2, 4), 0);
});

test("frijoles refritos de 2 a 3 porciones: lo entero sube y la cebolla llega a 1", () => {
  const frijoles = [{ cantidad: 0.5, unidad: "pieza", nombre: "cebolla" }, { cantidad: 3, unidad: "diente", nombre: "ajo" }, { cantidad: 1, unidad: "taza", nombre: "frijoles" }];
  assert.deepEqual(escalarIngredientes(frijoles, 2, 3).map((i) => i.cantidad), [1, 5, 1.5]);
  assert.deepEqual(escalarIngredientes(frijoles, 2, 3).map(texto), ["1", "5 dientes", "1 1/2 tazas"]);
});

test("mismas porciones no cambia nada", () => {
  assert.deepEqual(escalarIngredientes([{ cantidad: 1.5, unidad: "taza", nombre: "arroz" }, { nombre: "sal" }], 4, 4), [{ cantidad: 1.5, unidad: "taza", nombre: "arroz" }, { cantidad: null, nombre: "sal" }]);
});

test("el texto se lee como se diría", () => {
  assert.equal(texto({ cantidad: 1.5, unidad: "taza", nombre: "arroz" }), "1 1/2 tazas");
  assert.equal(texto({ cantidad: 0.25, unidad: "cucharadita", nombre: "sal" }), "1/4 cucharadita");
  assert.equal(texto({ cantidad: 333, unidad: "g", nombre: "harina" }), "333 g");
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

test("las piezas no llevan unidad ni «×» y el plural solo va si es seguro", () => {
  const f = (cantidad: number, nombre: string, unidad: string | null = "pieza") => ingredienteTexto({ cantidad, unidad, nombre });
  assert.equal(f(0.5, "cebolla"), "1/2 cebolla");
  assert.equal(f(1, "cebolla"), "1 cebolla");
  assert.equal(f(2, "cebolla"), "2 cebollas");
  assert.equal(f(1.5, "huevo", null), "1 1/2 huevos");
  assert.equal(f(4, "tortilla de harina"), "4 tortillas de harina");
  assert.equal(f(2, "chile serrano"), "2 piezas de chile serrano");
  assert.equal(f(2, "limón"), "2 piezas de limón");
  assert.equal(f(2, "huevos"), "2 huevos");
  assert.equal(f(1, "papas"), "1 pieza de papas");
  assert.equal(f(1, "pollo", "piezas"), "1 pollo");
  assert.equal(f(2, "Cebolla"), "2 cebollas", "tras la cantidad el nombre va en minúscula");
  assert.equal(ingredienteTexto({ cantidad: 500, unidad: "g", nombre: "Tortillas" }), "500 g de tortillas");
  assert.equal(ingredienteTexto({ cantidad: 2, unidad: "taza", nombre: "Salsa Verde" }), "2 tazas de Salsa Verde", "con otra mayúscula se respeta");
  assert.equal(texto({ cantidad: 4, unidad: "pieza", nombre: "tortilla" }), "4");
});

test("sin cantidad, la unidad va detrás del nombre", () => {
  assert.equal(ingredienteTexto({ unidad: "al gusto", nombre: "sal" }), "sal, al gusto");
  assert.equal(ingredienteTexto({ nombre: "sal" }), "sal");
});
