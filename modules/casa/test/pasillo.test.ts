import assert from "node:assert/strict";
import { test } from "node:test";
import { PASILLOS, pasilloDe } from "../src/pasillo.ts";

test("pasilloDe: casos difíciles", () => {
  assert.equal(pasilloDe("pan"), "Panadería y tortillas");
  assert.equal(pasilloDe("Pañales"), "Higiene y farmacia");
  assert.equal(pasilloDe("panque"), "Panadería y tortillas");
  assert.equal(pasilloDe("papel de baño"), "Limpieza");
  assert.equal(pasilloDe("papas"), "Frutas y verduras");
  assert.equal(pasilloDe("papas fritas"), "Abarrotes");
  assert.equal(pasilloDe("leche"), "Lácteos y huevo");
  assert.equal(pasilloDe("leche de coco"), "Abarrotes");
  assert.equal(pasilloDe("crema dental"), "Higiene y farmacia");
  assert.equal(pasilloDe("crema"), "Lácteos y huevo");
  assert.equal(pasilloDe("jugo de naranja"), "Bebidas");
  assert.equal(pasilloDe("naranjas"), "Frutas y verduras");
  assert.equal(pasilloDe("sal de uvas"), "Higiene y farmacia");
  assert.equal(pasilloDe("sal"), "Abarrotes");
});

test("pasilloDe: artículos comunes, plurales, mayúsculas y acentos", () => {
  const casos: [string, (typeof PASILLOS)[number]][] = [
    ["Jitomates", "Frutas y verduras"], ["limones", "Frutas y verduras"], ["Aguacate", "Frutas y verduras"],
    ["pechuga de pollo", "Carnes y pescados"], ["JAMÓN", "Carnes y pescados"], ["huevos", "Lácteos y huevo"],
    ["queso panela", "Lácteos y huevo"], ["tortillas", "Panadería y tortillas"], ["bolillos", "Panadería y tortillas"],
    ["arroz", "Abarrotes"], ["frijoles", "Abarrotes"], ["aceite", "Abarrotes"], ["café", "Abarrotes"],
    ["refrescos", "Bebidas"], ["cerveza", "Bebidas"], ["agua", "Bebidas"], ["helado", "Congelados"],
    ["detergente", "Limpieza"], ["cloro", "Limpieza"], ["shampoo", "Higiene y farmacia"], ["desodorante", "Higiene y farmacia"],
    ["croquetas", "Mascotas"], ["arena para gato", "Mascotas"], ["algo raro", "Otros"], ["", "Otros"],
  ];
  for (const [nombre, pasillo] of casos) assert.equal(pasilloDe(nombre), pasillo, nombre);
});

test("entre palabras sueltas manda la primera", () => {
  const casos = { "Salsa de tomate": "Abarrotes", "Jugo de uva": "Bebidas", "Sopa de pollo": "Abarrotes", "Galletas de limón": "Abarrotes", "Pasta de dientes": "Higiene y farmacia", "Tomate para salsa": "Frutas y verduras" };
  for (const [cosa, pasillo] of Object.entries(casos)) assert.equal(pasilloDe(cosa), pasillo, cosa);
});
