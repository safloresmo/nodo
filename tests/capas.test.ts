import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

// Las flechas van solo hacia abajo (docs/arquitectura.md §1). Un paquete nuevo se añade aquí
// con su nivel; mientras no esté, la prueba falla para que nadie lo olvide.
const NIVEL: Record<string, number> = { core: 0, db: 1, blocks: 1, ui: 1, "plugin-sdk": 2, nucleo: 3, finanzas: 3, salud: 3, casa: 3, trabajo: 3, proyectos: 3, deseados: 3, impuestos: 3, auto: 3, viajes: 3, mascotas: 3, estudio: 3, personas: 3, recuerdos: 3, ver: 3, recetario: 3, mcp: 4, worker: 4, api: 5, web: 5, movil: 5 };
const raiz = join(import.meta.dirname, "..");

async function archivos(dir: string): Promise<string[]> {
  const salida: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const ruta = join(dir, e.name);
    if (e.isDirectory()) salida.push(...(await archivos(ruta)));
    else if (/\.tsx?$/.test(e.name)) salida.push(ruta);
  }
  return salida;
}

test("ningún paquete importa de su misma capa ni de una superior", async () => {
  const faltas: string[] = [];
  for (const grupo of ["packages", "modules", "apps"]) {
    for (const paquete of await readdir(join(raiz, grupo))) {
      const propio = NIVEL[paquete];
      assert.notEqual(propio, undefined, `falta el nivel de «${paquete}» en tests/capas.test.ts`);
      for (const archivo of await archivos(join(raiz, grupo, paquete))) {
        const codigo = await readFile(archivo, "utf8");
        for (const [, otro] of codigo.matchAll(/from "@nodo\/([a-z-]+)/g)) {
          if (NIVEL[otro!]! >= propio!) faltas.push(`${archivo.slice(raiz.length + 1)} importa @nodo/${otro}`);
        }
      }
    }
  }
  assert.deepEqual(faltas, []);
});

test("solo el paquete de base de datos usa el controlador de Postgres fuera de las pruebas", async () => {
  const faltas: string[] = [];
  for (const grupo of ["packages", "modules"]) {
    for (const paquete of (await readdir(join(raiz, grupo))).filter((p) => p !== "db")) {
      for (const archivo of await archivos(join(raiz, grupo, paquete, "src"))) {
        if (/from "pg"/.test(await readFile(archivo, "utf8"))) faltas.push(archivo.slice(raiz.length + 1));
      }
    }
  }
  assert.deepEqual(faltas, []);
});
