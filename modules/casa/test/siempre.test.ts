import assert from "node:assert/strict";
import { test } from "node:test";
import { type Compra, loDeSiempre } from "../src/siempre.ts";

const HOY = "2026-12-22";
const sumar = (f: string, n: number) => new Date(Date.parse(f) + n * 86_400_000).toISOString().slice(0, 10);
const c = (cosa: string, comprado_el: string, extra: Partial<Compra> = {}): Compra => ({ cosa, cantidad: null, lugar: null, comprado_el, ...extra });
const cada7 = (cosa: string, ultima: string, extra: Partial<Compra> = {}) => [c(cosa, sumar(ultima, -14), extra), c(cosa, sumar(ultima, -7), extra), c(cosa, ultima, extra)];

test("sugiere lo que se compra cada tanto cuando ya tocó, con la última cantidad y lugar", () => {
  const r = loDeSiempre([c("leche", "2026-11-24"), c("Leche", "2026-12-01"), c("Leche ", "2026-12-08"), c("Leche", "2026-12-14", { cantidad: "2 litros", lugar: "Súper" })], [], HOY);
  assert.deepEqual(r, [{ cosa: "Leche", cantidad: "2 litros", lugar: "Súper", dias_desde: 8, cada_dias: 7 }]);
});

test("todavía no toca: pasó menos del 80 % de la mediana", () => {
  assert.deepEqual(loDeSiempre(cada7("Pan", "2026-12-15"), [], "2026-12-19"), []);
  assert.equal(loDeSiempre(cada7("Pan", "2026-12-15"), [], "2026-12-21").length, 1);
});

test("varias compras el mismo día cuentan como una", () => {
  const r = loDeSiempre([c("Huevo", "2026-12-01"), c("Huevo", "2026-12-01"), c("Huevo", "2026-12-01"), c("Huevo", "2026-12-08")], [], HOY);
  assert.deepEqual(r, []);
});

test("lo que ya está pendiente no se sugiere", () => {
  assert.deepEqual(loDeSiempre(cada7("Arroz", "2026-12-08"), [" arroz"], HOY), []);
});

test("lo que se dejó de comprar no se sugiere", () => {
  assert.deepEqual(loDeSiempre([c("Atún", "2026-09-01"), c("Atún", "2026-09-08"), c("Atún", "2026-09-15")], [], HOY), []);
  // pasaron más de 3 medianas pero menos de 30 días: sigue
  assert.equal(loDeSiempre([c("Té", "2026-11-20"), c("Té", "2026-11-22"), c("Té", "2026-11-24")], [], HOY).length, 1);
  assert.deepEqual(loDeSiempre([c("Té", "2026-10-20"), c("Té", "2026-10-22"), c("Té", "2026-10-24")], [], HOY), []);
});

test("lo más pasado respecto a su mediana va primero y son 8 como máximo", () => {
  const r = loDeSiempre([...cada7("Leche", "2026-12-14"), ...cada7("Pan", "2026-12-08")], [], HOY);
  assert.deepEqual(r.map((x) => x.cosa), ["Pan", "Leche"]);
  const muchas = Array.from({ length: 10 }, (_, i) => cada7(`Cosa ${i}`, "2026-12-08")).flat();
  assert.equal(loDeSiempre(muchas, [], HOY).length, 8);
});

test("fuera de los últimos 180 días no cuenta", () => {
  assert.deepEqual(loDeSiempre([c("Sal", "2026-01-01"), c("Sal", "2026-01-08"), c("Sal", "2026-01-15")], [], HOY), []);
});
