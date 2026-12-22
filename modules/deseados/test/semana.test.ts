import assert from "node:assert/strict";
import { test } from "node:test";
import type { Deseado } from "../src/calculos.ts";
import { semanaDeDeseados } from "../src/semana.ts";

const HOY = "2026-12-21"; // la semana es del 15 al 21; la anterior, del 8 al 14
const d = (cosa: string, estado: Deseado["estado"], comprado_el: string | null, precio_pagado: number | null, moneda = "MXN"): Deseado => ({ id: cosa, cosa, precio: 100_000, normal: null, moneda, tienda: null, prioridad: null, revisado: null, enlace: null, estado, para: null, cuando: null, ahorrado: null, precio_pagado, comprado_el });

test("lo comprado esta semana, con lo que costó, contra la anterior", () => {
  assert.deepEqual(semanaDeDeseados([d("Mochila", "Comprado", "2026-12-16", 80_000), d("Lámpara", "Comprado", "2026-12-20", null), d("Silla", "Comprado", "2026-12-10", 50_000), d("Mesa", "Deseado", null, null)], HOY), [{ texto: "Deseos comprados", valor: "2", dinero: 180_000, nota: "1 más que la semana anterior" }]);
});

test("sin compras esta semana no hay renglón, y en otra moneda va sin dinero", () => {
  assert.deepEqual(semanaDeDeseados([d("Silla", "Comprado", "2026-12-10", 50_000)], HOY), []);
  assert.deepEqual(semanaDeDeseados([d("Libro", "Comprado", "2026-12-16", 1_000, "USD")], HOY), [{ texto: "Deseos comprados", valor: "1" }]);
});
