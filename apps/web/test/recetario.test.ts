import assert from "node:assert/strict";
import { test } from "node:test";
import { cantidadTexto } from "@nodo/core";
import { SIN_FILTROS, entradaDeBusqueda, escalar, minutosTexto } from "../src/recetario/datos.ts";

test("los filtros vacíos no se mandan y los llenos van como los pide la acción", () => {
  assert.deepEqual(entradaDeBusqueda(SIN_FILTROS), { pestana: "todas", orden: "recientes", con_costo: true });
  assert.equal(entradaDeBusqueda({ ...SIN_FILTROS, costo: true }).hasta_por_porcion, 25);
  assert.deepEqual(entradaDeBusqueda({ ...SIN_FILTROS, pestana: "mias", texto: " arroz ", tiempo: "hasta_30", tipo_comida: "cena", cocina: "mexicana", ingredientes: ["pollo"], orden: "rapidas" }, "abc"), {
    pestana: "mias", orden: "rapidas", con_costo: true, texto: "arroz", tiempo: "hasta_30", tipo_comida: "cena", cocina: "mexicana", ingredientes: ["pollo"], despues: "abc",
  });
});

test("escalar redondea a cuartos, medios o dos decimales", () => {
  assert.equal(escalar(2, "taza", 4, 6), 3);
  assert.equal(escalar(1, "taza", 4, 5), 1.25);
  assert.equal(escalar(1, "pieza", 4, 6), 1.5);
  assert.equal(escalar(0.1, "taza", 4, 1), 0.25);
  assert.equal(escalar(100, "g", 3, 4), 133);
});

test("el texto de las cantidades y de los minutos", () => {
  assert.equal(cantidadTexto(1.5, "taza"), "1 1/2 tazas");
  assert.equal(cantidadTexto(0.25, "cucharada"), "1/4 cucharada");
  assert.equal(cantidadTexto(133.33, "g"), "133.33 g");
  assert.equal(cantidadTexto(null, "al gusto"), "al gusto");
  assert.deepEqual([45, 60, 90].map(minutosTexto), ["45 min", "1 h", "1 h 30 min"]);
});
