import assert from "node:assert/strict";
import { test } from "node:test";
import { type RecetaARevisar, revisarReceta } from "../src/revisar-receta.ts";

const base: RecetaARevisar = { ingredientes: [{ nombre: "arroz" }], pasos: ["Cocer el arroz."], cocina: "mexicana", minutos_preparacion: 5, minutos_coccion: 20, con_foto: true };
const con = (o: Partial<RecetaARevisar>) => revisarReceta({ ...base, ...o });

test("avisa de lo que los pasos usan y la lista no tiene", () => {
  assert.deepEqual(con({ pasos: ["Sofríe la cebolla con aceite y sal.", "Sirve con azúcar."] }).faltan, ["sal", "aceite", "azúcar", "cebolla"]);
  assert.deepEqual(con({ pasos: ["Bate el huevo."] }).faltan, ["huevo"]);
});

test("no avisa si la lista lo trae, en singular, plural o dentro de otro nombre", () => {
  const ingredientes = [{ nombre: "Huevos" }, { nombre: "Sal de mar" }, { nombre: "aceite de oliva" }, { nombre: "Cebollas moradas" }];
  assert.deepEqual(con({ ingredientes, pasos: ["Bate el huevo con sal.", "Fríe en aceite la cebolla."] }).faltan, []);
  assert.deepEqual(con({ ingredientes: [{ nombre: "Yemas" }], pasos: ["Bate el huevo."] }).faltan, []);
});

test("palabra completa y sin acentos: sal no es salsa ni sale", () => {
  assert.deepEqual(con({ pasos: ["Agrega la salsa.", "Cuando sale el vapor, apaga.", "Usa un salero."] }).faltan, []);
  assert.deepEqual(con({ pasos: ["Añade AZÚCAR."] }).faltan, ["azúcar"]);
  assert.deepEqual(con({ pasos: ["Añade azucar."] }).faltan, ["azúcar"]);
});

test("lo que casi siempre está bien no avisa", () => {
  assert.deepEqual(con({ pasos: ["Sin sal.", "Hierve en agua de cocción de la pasta.", "Sirve con tortilla de harina y salsa de ajo."] }).faltan, []);
  assert.deepEqual(con({ pasos: ["Pon agua a hervir."] }).faltan, ["agua"]);
});

test("avisa de los campos vacíos", () => {
  assert.deepEqual(con({ cocina: null, minutos_preparacion: 0, minutos_coccion: 0, con_foto: false }).vacios, ["tipo de cocina", "tiempos", "foto"]);
  assert.deepEqual(con({ cocina: "  ", minutos_coccion: 0 }).vacios, ["tipo de cocina"]);
  assert.deepEqual(con({}).vacios, []);
});
