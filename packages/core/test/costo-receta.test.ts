import assert from "node:assert/strict";
import { test } from "node:test";
import { type PrecioCosto, aBase, costearReceta, fraseDePrecio, origenDePrecio, repartir } from "../src/costo-receta.ts";

const kilo = (pesos: number): PrecioCosto => ({ centavos: pesos * 100, cantidad: 1000, base: "g", fuente: "propio", de: "2026-12-19" });
const mapa = (o: Record<string, PrecioCosto[]>) => new Map(Object.entries(o));

test("precio por presentación convertido a lo que usa la receta", () => {
  const c = costearReceta(
    [{ cantidad: 500, unidad: "g", nombre: "Tortillas" }, { cantidad: 0.5, unidad: "kg", nombre: "tomate" }, { cantidad: 4, unidad: "pieza", nombre: "huevos" }, { cantidad: 1, unidad: "taza", nombre: "leche" }],
    mapa({ tortilla: [kilo(24)], tomate: [kilo(40)], huevo: [{ centavos: 4800, cantidad: 12, base: "pieza", fuente: "casa", de: "2026-12-19", lugar: "Súper" }], leche: [{ centavos: 2800, cantidad: 1000, base: "ml", fuente: "propio", de: null }] }),
    new Set(),
    4,
  );
  assert.deepEqual(c.lineas.map((l) => l.centavos), [1200, 2000, 1600, 672]);
  assert.equal(c.total_centavos, 5472);
  assert.equal(c.por_porcion_centavos, 1368);
  assert.equal(c.completo, true);
});

test("sin precio o sin conversión no se inventa nada y el total es «al menos»", () => {
  const c = costearReceta(
    [{ cantidad: 200, unidad: "g", nombre: "queso" }, { cantidad: 2, unidad: "pieza", nombre: "chile serrano" }, { cantidad: 1, unidad: "rama", nombre: "epazote" }, { cantidad: 1, unidad: "taza", nombre: "crema" }, { nombre: "sal" }],
    mapa({ queso: [kilo(150)], "chile serrano": [kilo(50)] }),
    new Set(),
    4,
  );
  assert.deepEqual(c.lineas.map((l) => l.estado), ["con_precio", "sin_conversion", "sin_precio", "sin_precio", "sin_cantidad"]);
  assert.equal(c.total_centavos, 3000);
  assert.deepEqual([c.contados, c.con_precio, c.faltan, c.completo], [4, 1, 3, false]);
});

test("sin ningún precio no hay total", () => {
  const c = costearReceta([{ cantidad: 1, unidad: "taza", nombre: "arroz" }], new Map(), new Set(), 2);
  assert.deepEqual([c.total_centavos, c.por_porcion_centavos, c.faltan], [null, null, 1]);
});

test("volumen a peso solo con equivalencias escritas", () => {
  const harina = costearReceta([{ cantidad: 2, unidad: "taza", nombre: "harina" }], mapa({ harina: [kilo(20)] }), new Set(), 1);
  assert.equal(harina.total_centavos, 500, "2 tazas de harina son 250 g");
  const otra = costearReceta([{ cantidad: 2, unidad: "taza", nombre: "harina de maíz" }], mapa({ "harina de maiz": [kilo(20)] }), new Set(), 1);
  assert.equal(otra.lineas[0]!.estado, "sin_conversion");
  assert.deepEqual(aBase(1, "cucharada"), { valor: 15, base: "ml" });
});

test("el primer precio que se puede convertir es el que cuenta", () => {
  const porPieza: PrecioCosto = { centavos: 300, cantidad: 1, base: "pieza", fuente: "propio", de: null };
  const c = costearReceta([{ cantidad: 200, unidad: "g", nombre: "cebolla" }], mapa({ cebolla: [porPieza, kilo(40)] }), new Set(), 1);
  assert.equal(c.total_centavos, 800);
});

test("«no contarlo» excluye el ingrediente y no cuenta como faltante", () => {
  const c = costearReceta([{ cantidad: 1, unidad: "pieza", nombre: "ajo" }, { cantidad: 100, unidad: "g", nombre: "queso" }], mapa({ queso: [kilo(150)] }), new Set(["ajo"]), 1);
  assert.deepEqual([c.lineas[0]!.estado, c.faltan, c.completo, c.contados], ["no_contada", 0, true, 1]);
});

test("las partes suman el total que se muestra", () => {
  for (const x of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0.5, 0.5, 0.5], [10.4, 10.4, 10.4], [2.5, 2.5], [0.2, 0.2, 0.2, 0.2, 0.2]]) {
    const { partes, total } = repartir(x);
    assert.equal(partes.reduce((a, b) => a + b, 0), total);
    for (const [n, p] of partes.entries()) assert.ok(Math.abs(p - x[n]!) < 1, "cada parte queda a menos de un centavo");
  }
  assert.equal(repartir([1 / 3, 1 / 3, 1 / 3]).total, 1);
});

test("frases de precio y de origen", () => {
  assert.equal(fraseDePrecio(kilo(24)), "$24 el kilo");
  assert.equal(fraseDePrecio({ centavos: 4800, cantidad: 12, base: "pieza" }), "$48 la docena");
  assert.equal(fraseDePrecio({ centavos: 350, cantidad: 1, base: "rama" }), "$3.50 por rama");
  assert.equal(origenDePrecio({ fuente: "propio", de: "2026-11-28" }), "Lo anotaste el 28 de noviembre");
  assert.equal(origenDePrecio({ fuente: "casa", de: "2026-12-19", lugar: "Súper" }), "Súper, 19 de diciembre");
});
