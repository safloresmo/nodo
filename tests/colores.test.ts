import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

// Los colores viven en un solo sitio, packages/ui (docs/adr/0004-sistema-de-diseno.md).
// Un color escrito a mano en la web o en un bloque se sale del tema y del modo oscuro.
const raiz = join(import.meta.dirname, "..");
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\(/gi;

async function archivos(dir: string): Promise<string[]> {
  const salida: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) salida.push(...(await archivos(ruta)));
    else if (/\.(css|tsx?)$/.test(e.name)) salida.push(ruta);
  }
  return salida;
}

test("ningún color escrito a mano fuera de las variables de diseño", async () => {
  const faltas: string[] = [];
  for (const dir of ["apps/web/src", "packages/blocks/src"]) {
    for (const archivo of await archivos(join(raiz, dir))) {
      const lineas = (await readFile(archivo, "utf8")).split("\n");
      lineas.forEach((linea, i) => {
        // enlaces internos (#seccion) y referencias de SVG (url(#id), href="#id") no son colores
        const limpia = linea.replace(/(?:href|xlinkHref)=["']#[^"']*["']|url\(#[^)]*\)/g, "");
        if (limpia.match(COLOR)) faltas.push(`${archivo.slice(raiz.length + 1)}:${i + 1}: ${linea.trim().slice(0, 80)}`);
      });
    }
  }
  assert.deepEqual(faltas, []);
});
