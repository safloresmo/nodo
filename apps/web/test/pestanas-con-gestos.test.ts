import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// el gesto de deslizar busca nav[data-pestanas]: una fila de pestañas sin la marca deja el área sin gesto
const raiz = join(import.meta.dirname, "../src");
const archivos = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? archivos(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : []));
// filas que no son pestañas de páginas: la barra, la de abajo, las secciones de Yo y los pasos de la declaración
const noSonPestanas = /aria-label="(Áreas|Principal|Secciones de tu cuenta|Pasos de la declaración)"/;

test("cada fila de pestañas con página actual lleva la marca del gesto", () => {
  const sinMarca: string[] = [];
  for (const f of archivos(raiz)) {
    const texto = readFileSync(f, "utf8");
    if (!texto.includes('aria-current={')) continue;
    for (const nav of texto.match(/<nav\b[^>]*>/g) ?? []) if (!nav.includes("data-pestanas") && !noSonPestanas.test(nav)) sinMarca.push(`${f.slice(raiz.length + 1)}: ${nav}`);
  }
  assert.deepEqual(sinMarca, []);
});
