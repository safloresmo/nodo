import assert from "node:assert/strict";
import { test } from "node:test";
import { type DiaCruzado, coincidencia, cuentaDeDias, repartoDeAnimo, suenoDeAnoche } from "../src/animo.ts";

const dias = (n: number, hacer: (i: number) => Pick<DiaCruzado, "resultado" | "factor">): DiaCruzado[] => Array.from({ length: n }, (_, i) => ({ fecha: `2026-12-${String(i + 1).padStart(2, "0")}`, ...hacer(i) }));

test("sin 10 días con las dos cosas anotadas aún no alcanza", () => {
  assert.equal(coincidencia(dias(9, (i) => ({ resultado: i < 4, factor: i < 4 }))).estado, "no_alcanza");
  assert.equal(coincidencia(dias(10, (i) => ({ resultado: i < 4, factor: i < 4 }))).estado, "alcanza");
});

test("un lado con menos de 3 días tampoco alcanza", () => {
  assert.equal(coincidencia(dias(12, (i) => ({ resultado: i < 2, factor: i < 2 }))).estado, "no_alcanza");
});

test("los días sin dato no cuentan como «no»", () => {
  const r = coincidencia([
    ...dias(8, (i) => ({ resultado: true, factor: i < 4 })),
    ...dias(10, () => ({ resultado: null, factor: true })),
    ...dias(10, () => ({ resultado: false, factor: null })),
  ]);
  assert.equal(r.anotados, 8);
  assert.deepEqual([r.con, r.sin], [{ si: 4, de: 4 }, { si: 4, de: 4 }]);
  assert.equal(r.estado, "no_alcanza");
});

test("cuenta los dos lados y los llama por separado", () => {
  const r = coincidencia(dias(30, (i) => (i < 8 ? { resultado: i < 6, factor: true } : { resultado: i < 12, factor: false })));
  assert.deepEqual([r.estado, r.con, r.sin, r.anotados], ["alcanza", { si: 6, de: 8 }, { si: 4, de: 22 }, 30]);
});

test("si los dos lados salen casi iguales no se muestra nada", () => {
  const r = coincidencia(dias(20, (i) => ({ resultado: i % 2 === 0, factor: i < 10 })));
  assert.equal(r.estado, "parecidos");
  // con 60 puntos de diferencia sí alcanza
  assert.equal(coincidencia(dias(20, (i) => ({ resultado: i < 10 ? i < 8 : i < 12, factor: i < 10 }))).estado, "alcanza");
});

test("el sueño de un día es el de la noche que acabó esa mañana", () => {
  const m = new Map([["2026-12-22", 330]]);
  assert.equal(suenoDeAnoche(m, "2026-12-22"), 330);
  assert.equal(suenoDeAnoche(m, "2026-12-21"), null);
});

test("reparto por nivel y singular de «día»", () => {
  assert.deepEqual(repartoDeAnimo([5, 5, 3, 1]).map((r) => r.dias), [2, 0, 1, 0, 1]);
  assert.equal(cuentaDeDias(1, 1), "1 de 1 día");
  assert.equal(cuentaDeDias(6, 8), "6 de 8 días");
});
