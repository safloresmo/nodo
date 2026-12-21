import assert from "node:assert/strict";
import { test } from "node:test";
import { minutosIso, recetaDeHtml } from "../src/receta-de-enlace.ts";

const BASE = new URL("https://www.cocina.ejemplo.com/recetas/arroz-rojo");
const ld = (obj: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(obj).replaceAll("<", "\\u003c")}</script></head><body></body></html>`;
const leer = (obj: unknown) => recetaDeHtml(ld(obj), BASE);
const BASICA = { "@context": "https://schema.org", "@type": "Recipe", name: "Arroz rojo", recipeIngredient: ["1 taza de arroz"], recipeInstructions: ["Fríe el arroz."] };

test("Recipe plano: nombre, ingredientes, pasos, porciones, tiempos y fuente", () => {
  const r = leer({ ...BASICA, recipeIngredient: ["2 tazas de arroz", "sal al gusto"], recipeInstructions: ["Lava el arroz.", "Cuécelo 20 minutos."], recipeYield: "4 porciones", prepTime: "PT10M", cookTime: "PT1H5M", image: "https://cdn.ejemplo.com/x.jpg", description: "Texto largo del sitio" });
  assert.deepEqual(r, {
    nombre: "Arroz rojo",
    porciones: 4,
    minutos_preparacion: 10,
    minutos_coccion: 65,
    ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "arroz" }, { cantidad: null, unidad: "al gusto", nombre: "sal" }],
    pasos: ["Lava el arroz.", "Cuécelo 20 minutos."],
    fuente_url: "https://www.cocina.ejemplo.com/recetas/arroz-rojo",
    sitio: "cocina.ejemplo.com",
  });
  // ni la foto ni la descripción de la página salen
  assert.equal(JSON.stringify(r).includes("cdn.ejemplo.com"), false);
  assert.equal(JSON.stringify(r).includes("Texto largo"), false);
});

test("Recipe dentro de @graph, de una lista y con @type en arreglo", () => {
  assert.equal(leer({ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "x" }, { ...BASICA, "@type": ["Recipe", "Thing"] }] })?.nombre, "Arroz rojo");
  assert.equal(leer([{ "@type": "Organization" }, { ...BASICA, "@type": "https://schema.org/Recipe" }])?.nombre, "Arroz rojo");
  assert.equal(leer([{ ...BASICA, "@type": ["Thing", "Recipe"] }])?.pasos.length, 1);
});

test("pasos: texto, HowToStep, HowToSection y un texto con saltos de línea", () => {
  const pasos = leer({
    ...BASICA,
    recipeInstructions: [
      { "@type": "HowToStep", text: "Pica la cebolla." },
      { "@type": "HowToSection", name: "La salsa", itemListElement: [{ "@type": "HowToStep", text: "1. Licúa el jitomate." }, { "@type": "HowToStep", name: "Fríela." }] },
      "Sirve caliente.",
    ],
  })?.pasos;
  assert.deepEqual(pasos, ["Pica la cebolla.", "Licúa el jitomate.", "Fríela.", "Sirve caliente."]);
  assert.deepEqual(leer({ ...BASICA, recipeInstructions: "1. Mezcla.\n2. Hornea.<br>3. Enfría." })?.pasos, ["Mezcla.", "Hornea.", "Enfría."]);
});

test("ingredientes: fracciones se entienden y los rangos se quedan como texto", () => {
  const ings = leer({ ...BASICA, recipeIngredient: ["1/2 taza de leche", "½ cucharadita de sal", "1 1/2 tazas de harina", "2-3 dientes de ajo", "una pizca de comino", "1 ½ kg de papa"] })?.ingredientes;
  assert.deepEqual(ings?.slice(0, 3), [
    { cantidad: 0.5, unidad: "taza", nombre: "leche" },
    { cantidad: 0.5, unidad: "cucharadita", nombre: "sal" },
    { cantidad: 1.5, unidad: "taza", nombre: "harina" },
  ]);
  // un rango no se adivina: todo el renglón queda en el nombre
  assert.deepEqual(ings?.[3], { cantidad: null, unidad: null, nombre: "2-3 dientes de ajo" });
  assert.equal(ings?.[5]?.cantidad, 1.5);
});

test("tiempos ISO 8601 y porciones: lo ambiguo queda en null", () => {
  assert.equal(minutosIso("PT45M"), 45);
  assert.equal(minutosIso("P0DT1H30M"), 90);
  assert.equal(minutosIso("PT90S"), 2);
  assert.equal(minutosIso("P2D"), null);
  assert.equal(minutosIso("PT0S"), null);
  assert.equal(minutosIso("45 minutos"), null);
  assert.equal(leer({ ...BASICA, recipeYield: ["6", "6 porciones"] })?.porciones, 6);
  assert.equal(leer({ ...BASICA, recipeYield: 8 })?.porciones, 8);
  assert.equal(leer({ ...BASICA, recipeYield: "4-6 porciones" })?.porciones, null);
  assert.equal(leer({ ...BASICA, recipeYield: "500" })?.porciones, null);
  // sin desglose, el tiempo total va a la cocción
  const total = leer({ ...BASICA, totalTime: "PT30M" });
  assert.deepEqual([total?.minutos_preparacion, total?.minutos_coccion], [null, 30]);
});

test("HTML y entidades salen como texto plano; ni etiquetas ni scripts sobreviven", () => {
  const r = leer({ ...BASICA, name: "Arroz &amp; frijoles <script>alert(1)</script>", recipeIngredient: ["2 <b>tazas</b> de arroz &lt;img src=x onerror=alert(1)&gt;", "<a href=\"javascript:alert(1)\">sal</a>"], recipeInstructions: [{ "@type": "HowToStep", text: "<p>Cuece&nbsp;todo</p><img src=x onerror=alert(1)>" }] });
  const todo = JSON.stringify(r);
  assert.equal(r?.nombre, "Arroz & frijoles alert(1)");
  assert.equal(/[<>]/.test(todo), false);
  assert.equal(r?.pasos[0], "Cuece todo");
});

test("los topes del recetario: 60 ingredientes, 40 pasos, 1000 letras por paso, 120 por nombre", () => {
  const r = leer({ ...BASICA, name: "N".repeat(500), recipeIngredient: Array.from({ length: 90 }, (_, i) => `ingrediente ${i}`), recipeInstructions: Array.from({ length: 70 }, (_, i) => `paso ${i}`) });
  assert.equal(r?.ingredientes.length, 60);
  assert.equal(r?.pasos.length, 40);
  assert.ok((r?.nombre.length ?? 0) <= 120);
  assert.ok((leer({ ...BASICA, recipeInstructions: ["x".repeat(5000)] })?.pasos[0]?.length ?? 0) <= 1000);
});

test("JSON-LD roto, páginas sin receta y recetas vacías dan null; un bloque roto no tapa a otro bueno", () => {
  assert.equal(recetaDeHtml('<script type="application/ld+json">{"@type": "Recipe", name: </script>', BASE), null);
  assert.equal(recetaDeHtml("<html><body><h1>Hola</h1></body></html>", BASE), null);
  assert.equal(leer({ "@type": "Product", name: "Lámpara" }), null);
  assert.equal(leer({ "@type": "Recipe", name: "Solo nombre" }), null);
  const mezcla = `<script type="application/ld+json">{roto</script>${ld(BASICA)}`;
  assert.equal(recetaDeHtml(mezcla, BASE)?.nombre, "Arroz rojo");
});

test("un JSON-LD con tipos extraños o muy hondo no rompe la lectura", () => {
  assert.equal(leer({ "@type": 7, recipeIngredient: "x" }), null);
  let hondo: unknown = BASICA;
  for (let i = 0; i < 30; i++) hondo = { "@graph": [hondo] };
  assert.equal(leer(hondo), null);
  assert.equal(leer({ ...BASICA, recipeIngredient: { no: "es lista" }, recipeInstructions: 42 })?.ingredientes.length ?? 0, 0);
});
