import assert from "node:assert/strict";
import { test } from "node:test";
import { type ContextoDeFrase, categoriaAprendida, leerFrase } from "../src/frase.ts";

const ctx: ContextoDeFrase = {
  hoy: "2026-12-21",
  cuentas: [
    { cuenta: "c-nu", nombre: "Nu" },
    { cuenta: "c-bbva-a", nombre: "BBVA Azul" },
    { cuenta: "c-bbva-o", nombre: "BBVA Oro" },
    { cuenta: "c-nomina", nombre: "Nómina" },
  ],
  categorias: [
    { categoria: "k-super", nombre: "Súper", tipo: "gasto" },
    { categoria: "k-sueldo", nombre: "Sueldo", tipo: "ingreso" },
  ],
  movimientos: [],
};
const con = (movimientos: ContextoDeFrase["movimientos"]) => ({ ...ctx, movimientos });

test("súper 350 nu", () => {
  const f = leerFrase("súper 350 nu", ctx);
  assert.deepEqual([f.clase, f.monto, f.concepto, f.cuenta, f.fecha], ["gasto", 35000, "súper", "c-nu", null]);
});
test("350 tacos", () => {
  const f = leerFrase("350 tacos", ctx);
  assert.deepEqual([f.monto, f.concepto, f.cuenta], [35000, "tacos", null]);
});
test("uber $85.50 ayer", () => {
  const f = leerFrase("uber $85.50 ayer", ctx);
  assert.deepEqual([f.monto, f.concepto, f.fecha], [8550, "uber", "2026-12-20"]);
});
test("gasolina 1,200 bbva 15 dic: dos cuentas con bbva, no elige", () => {
  const f = leerFrase("gasolina 1,200 bbva 15 dic", ctx);
  assert.deepEqual([f.monto, f.concepto, f.cuenta, f.fecha], [120000, "gasolina bbva", null, "2026-12-15"]);
  assert.equal(f.dudas.length, 1);
  assert.equal(leerFrase("gasolina 1,200 bbva azul 15 de dic", ctx).cuenta, "c-bbva-a");
});
test("una fecha que aún no llega es del año pasado", () => {
  assert.equal(leerFrase("cine 100 25 dic", ctx).fecha, "2025-12-25");
  assert.equal(leerFrase("cine 100 31 feb", ctx).fecha, null);
});
test("me pagaron 4000 es ingreso", () => {
  const f = leerFrase("me pagaron 4000", ctx);
  assert.deepEqual([f.clase, f.monto, f.concepto], ["ingreso", 400000, null]);
  assert.equal(leerFrase("cobré 800 renta", ctx).clase, "ingreso");
});
test("café 45 y pan 30: dos montos, no adivina", () => {
  const f = leerFrase("café 45 y pan 30", ctx);
  assert.equal(f.monto, null);
  assert.match(f.dudas.join(" "), /más de un monto/);
  assert.equal(f.concepto, "café y pan");
});
test("Oxxo 7 eleven 120", () => {
  const f = leerFrase("Oxxo 7 eleven 120", ctx);
  assert.deepEqual([f.monto, f.concepto], [12000, "Oxxo 7 eleven"]);
});
test("3 boletos 450 y 2x1 cine 180", () => {
  assert.deepEqual([leerFrase("3 boletos 450", ctx).monto, leerFrase("3 boletos 450", ctx).concepto], [45000, "3 boletos"]);
  assert.deepEqual([leerFrase("2x1 cine 180", ctx).monto, leerFrase("2x1 cine 180", ctx).concepto], [18000, "2x1 cine"]);
});
test("mil 200 y 1k no se adivinan", () => {
  for (const frase of ["mil 200", "súper 1k", "súper 1,2"]) {
    const f = leerFrase(frase, ctx);
    assert.equal(f.monto, null, frase);
    assert.ok(f.dudas.length > 0, frase);
  }
});
test("sin monto, monto null", () => {
  assert.equal(leerFrase("tacos", ctx).monto, null);
  assert.equal(leerFrase("", ctx).concepto, null);
});

test("categoría aprendida: 2 de los últimos 3", () => {
  const m = (concepto: string, categoria: string | null) => ({ concepto, categoria });
  assert.equal(categoriaAprendida("Oxxo", [m("OXXO #12", "k-super"), m("oxxo 45", "k-super"), m("Oxxo", "k-otra")]), "k-super");
  assert.equal(categoriaAprendida("Oxxo", [m("Oxxo", "k-super"), m("Oxxo", "k-otra"), m("Oxxo", "k-tercera")]), null);
  assert.equal(categoriaAprendida("Oxxo", [m("Oxxo", "k-super")]), "k-super");
  // el comercio exacto gana; si no hay, sirve el que empieza igual
  assert.equal(categoriaAprendida("Uber", [m("Uber Eats", "k-super"), m("Uber Eats", "k-super"), m("Uber", "k-otra")]), "k-otra");
  assert.equal(categoriaAprendida("Uber", [m("Uber Eats", "k-super"), m("Uber Eats", "k-super")]), "k-super");
  // solo cuentan los 3 más nuevos; otro comercio no cuenta
  assert.equal(categoriaAprendida("Oxxo", [m("Oxxo", "k-a"), m("Heb", "k-super"), m("Oxxo", "k-b"), m("Oxxo", "k-super"), m("Oxxo", "k-super")]), null);
  assert.equal(categoriaAprendida("Oxxo", [m("Oxxo", null), m("Oxxo", "k-super"), m("Oxxo", "k-super")]), "k-super");
});
test("la frase trae la categoría aprendida, y solo si existe y es del tipo", () => {
  const movs = [{ concepto: "Súper", categoria: "k-super" }, { concepto: "super", categoria: "k-super" }];
  assert.equal(leerFrase("súper 350 nu", con(movs)).categoria, "k-super");
  assert.equal(leerFrase("me pagaron 4000 súper", con(movs)).categoria, null);
  assert.equal(leerFrase("súper 350", con([{ concepto: "Súper", categoria: "k-borrada" }, { concepto: "Súper", categoria: "k-borrada" }])).categoria, null);
});
