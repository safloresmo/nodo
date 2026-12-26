import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

type Vars = Record<string, string>;

const css = await readFile(new URL("../src/tokens.css", import.meta.url), "utf8");
const reglas = new Map<string, Vars>();
for (const [, selector, cuerpo] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) {
  const vars: Vars = {};
  for (const [, nombre, valor] of cuerpo!.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) vars[nombre!] = valor!.trim();
  reglas.set(selector!.trim(), vars);
}

const AREAS = ["sin módulo", "finanzas", "salud", "trabajo", "casa", "proyectos", "estudio", "viajes", "deseados", "auto", "documentos", "mascotas", "personas", "recuerdos", "ver", "recetario"];
/** Las variables que valen en un tema y un área, aplicadas en el orden de la cascada. */
function vars(tema: "claro" | "oscuro", area: string): Vars {
  const capas = [reglas.get(":root"), tema === "oscuro" && reglas.get('[data-tema="oscuro"]'), reglas.get(`[data-area="${area}"]`), tema === "oscuro" && reglas.get(`[data-tema="oscuro"] [data-area="${area}"]`)];
  return Object.assign({}, ...capas.filter(Boolean));
}

function luminancia(hex: string): number {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `no es un color de seis cifras: ${hex}`);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contraste(a: string, b: string): number {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro! + 0.05) / (oscuro! + 0.05);
}

// [texto, fondo, mínimo]. 4.5 para texto; 3 para marcas de datos y contornos que hay que distinguir.
const PARES: [string, string, number][] = [
  ["tinta", "mesa", 4.5],
  ["tinta", "hoja", 4.5],
  ["gris", "mesa", 4.5],
  ["gris", "hoja", 4.5],
  ["foco-texto", "foco", 4.5],
  ["nota-texto", "nota", 4.5],
  ["rojo", "hoja", 4.5],
  ["rojo", "mesa", 4.5],
  ["rojo", "suave", 4.5],
  // el contorno de un campo es lo que lo distingue de la hoja (WCAG 1.4.11)
  ["borde", "hoja", 3],
  ["sobre-acento", "rojo", 4.5],
  ["sobre-acento", "acento", 4.5],
  ["acento", "suave", 4.5],
  ["acento", "hoja", 3],
  ["tinta", "suave", 4.5],
  // la losa pastel de un área: título, cifra, rótulos, el acento y el botón oscuro encima
  ["tinta", "pastel", 4.5],
  ["gris", "pastel", 4.5],
  ["acento", "pastel", 4.5],
  ["rojo", "pastel", 4.5],
  ["foco", "pastel", 3],
  ["gris", "menta", 4.5],
  ["gris", "cielo", 4.5],
  ["gris", "durazno", 4.5],
  // los lomos de Estudio: cada color se ve contra la hoja y lleva su texto
  ...["terracota", "azul", "verde", "mostaza", "ciruela", "grafito", "arena"].flatMap((c): [string, string, number][] => [["lomo-texto", `lomo-${c}`, 4.5], [`lomo-${c}`, "hoja", 3]]),
];

for (const tema of ["claro", "oscuro"] as const) {
  test(`tema ${tema}: cada par de texto y fondo se lee, en todas las áreas`, () => {
    const faltas: string[] = [];
    for (const area of AREAS) {
      const v = vars(tema, area);
      for (const [texto, fondo, minimo] of PARES) {
        const c = contraste(v[texto]!, v[fondo]!);
        if (c < minimo) faltas.push(`${area}: ${texto} sobre ${fondo} da ${c.toFixed(2)}, pide ${minimo}`);
      }
    }
    assert.deepEqual(faltas, []);
  });
}

test("cada área declarada tiene su acento en los dos temas", () => {
  for (const area of AREAS.slice(1)) {
    assert.ok(reglas.get(`[data-area="${area}"]`)?.acento, `${area} sin acento claro`);
    assert.ok(reglas.get(`[data-tema="oscuro"] [data-area="${area}"]`)?.acento, `${area} sin acento oscuro`);
  }
});

// las seis categorías de una gráfica: cada una contra la hoja (WCAG 1.4.11) y cada una contra la siguiente, también de la última a la primera
for (const tema of ["claro", "oscuro"] as const) {
  test(`tema ${tema}: las categorías de una gráfica pasan 3 a 1 contra la hoja y entre contiguas`, () => {
    const v = vars(tema, "sin módulo");
    const cat = [1, 2, 3, 4, 5, 6].map((n) => v[`cat-${n}`]!);
    const faltas: string[] = [];
    cat.forEach((c, i) => {
      if (contraste(c, v.hoja!) < 3) faltas.push(`cat-${i + 1} sobre hoja da ${contraste(c, v.hoja!).toFixed(2)}`);
      const sig = cat[(i + 1) % cat.length]!;
      if (contraste(c, sig) < 3) faltas.push(`cat-${i + 1} contra cat-${((i + 1) % cat.length) + 1} da ${contraste(c, sig).toFixed(2)}`);
    });
    assert.deepEqual(faltas, []);
  });
}
