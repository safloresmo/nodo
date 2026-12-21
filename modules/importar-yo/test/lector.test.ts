import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import { TABLAS_PROHIBIDAS, leerExportacion } from "../src/lector.ts";
import { crearYoInventado } from "./fixtures/yo-inventado.ts";

// El lector entrega todo salvo Finanzas, las áreas personales y las tablas de llaves y conexiones.

const espiar = (db: DatabaseSync) => {
  const sql: string[] = [];
  const proxy = new Proxy(db, {
    get(t, p) {
      if (p === "prepare") return (q: string) => (sql.push(q), t.prepare(q));
      const v = (t as any)[p];
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  return { proxy, sql };
};

test("entrega las áreas con sus colecciones, registros (archivados incluidos), tableros y libro", () => {
  const { proxy } = espiar(crearYoInventado());
  const e = leerExportacion(proxy, { hoy: "2026-12-13" });
  assert.deepEqual(e.areas.map((a) => a.id), ["salud", "casa", "proyectos", "lectura"]);
  assert.deepEqual(e.omitidas, [{ area: "finanzas", motivo: "finanzas" }, { area: "diario", motivo: "personal" }]);
  const salud = e.areas[0]!;
  assert.deepEqual(salud.colecciones.map((c) => [c.nombre, c.registros.length, c.registros.filter((r) => r.archivado).length]), [["pesajes", 4, 1], ["entrenos", 2, 0], ["metricas_diarias", 2, 0], ["notas", 2, 0]]);
  assert.equal(salud.colecciones[2]!.registros[0]!.huella, "withings|2026-01-01");
  assert.equal(salud.tableros.length, 1);
  assert.equal(salud.libro.length, 5);
  assert.deepEqual(salud.libro.map((l) => l.registro), [null, null, "r2", "r-que-ya-no-esta", null]);
  assert.equal(salud.fotos, 2);
  assert.equal(e.areas[1]!.cerrada, true);
  assert.equal(e.areas[1]!.tableros.filter((t) => t.archivado).length, 1);
  assert.equal(e.areas[2]!.colecciones[0]!.archivada, true);
});

test("ninguna consulta toca las tablas de llaves, conexiones o personas", () => {
  const { proxy, sql } = espiar(crearYoInventado());
  leerExportacion(proxy, { hoy: "2026-12-13" });
  assert.ok(sql.length > 5);
  for (const q of sql) for (const t of TABLAS_PROHIBIDAS) assert.doesNotMatch(q, new RegExp(`\\b${t}\\b`, "i"), q);
});

test("pedir áreas deja las demás como omitidas por petición", () => {
  const e = leerExportacion(crearYoInventado(), { hoy: "2026-12-13", areas: ["Casa"] });
  assert.deepEqual(e.areas.map((a) => a.id), ["casa"]);
  assert.deepEqual(e.omitidas.filter((o) => o.motivo === "pedida").map((o) => o.area), ["salud", "proyectos", "lectura"]);
});
