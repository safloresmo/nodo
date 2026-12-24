import assert from "node:assert/strict";
import { test } from "node:test";
import { agruparPorLugar, analizarLista, siguienteLugar } from "../src/casa/lista.ts";

test("«2 leches, pan» son dos cosas, con su cantidad", () => {
  assert.deepEqual(analizarLista("2 leches, pan"), [{ cosa: "leches", cantidad: "2" }, { cosa: "pan", cantidad: null }]);
});

test("una medida y «de» se quitan del nombre", () => {
  assert.deepEqual(analizarLista("1 kg de jitomate; 2 litros leche\n- huevo"), [
    { cosa: "jitomate", cantidad: "1 kg" },
    { cosa: "leche", cantidad: "2 litros" },
    { cosa: "huevo", cantidad: null },
  ]);
});

test("«Leche, 2 litros» es una sola cosa con su cantidad", () => {
  assert.deepEqual(analizarLista("Leche, 2 litros"), [{ cosa: "Leche", cantidad: "2 litros" }]);
});

test("sin texto o con un número suelto no hay nada que añadir; el nombre de un producto con número se respeta", () => {
  assert.deepEqual(analizarLista("  , ;  "), []);
  assert.deepEqual(analizarLista("3"), []);
  assert.deepEqual(analizarLista("7up"), [{ cosa: "7up", cantidad: null }]);
});

test("agrupar: el orden de siempre y lo sin lugar al final", () => {
  const g = agruparPorLugar([{ lugar: null }, { lugar: "Farmacia" }, { lugar: "Súper" }, { lugar: "Súper" }]);
  assert.deepEqual(g.map((x) => [x.lugar, x.filas.length]), [["Súper", 2], ["Farmacia", 1], [null, 1]]);
  assert.equal(agruparPorLugar([{ lugar: null }, { lugar: null }]).length, 1);
});

test("un toque cambia el lugar al siguiente; sin lugar o «Otro» empieza por Súper", () => {
  assert.deepEqual([null, "Súper", "Mercado", "Tianguis", "Farmacia", "Otro"].map((l) => siguienteLugar(l)), ["Súper", "Mercado", "Tianguis", "Farmacia", "Súper", "Súper"]);
  assert.equal(siguienteLugar("Súper", ["Súper", "Costco", "Otro"]), "Costco");
});
