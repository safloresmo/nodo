import assert from "node:assert/strict";
import { test } from "node:test";
import { widgetTexto, widgetView } from "../src/index.ts";

const ahora = new Date("2026-12-13T15:04:00Z");

test("una cifra de dinero sale en pesos, con su porcentaje si hay meta", () => {
  const v = widgetView("Gastado", "Finanzas", { estado: "ok", tipo: "cifra", valor: 1234500, formato: "dinero", moneda: "MXN", meta: 2469000 }, ahora);
  assert.deepEqual([v.texto, v.porcentaje, v.actualizado], ["Gastado: $12,345.00 de $24,690.00", 50, "2026-12-13T15:04:00.000Z"]);
  assert.equal(widgetTexto(v), "Gastado\n$12,345.00 de $24,690.00\n");
});

test("una lista sale sin identificadores de registro ni versiones", () => {
  const v = widgetView("Súper", "Casa", { estado: "ok", tipo: "lista", columnas: [{ campo: "cosa", etiqueta: "Cosa", tipo: "texto" }], filas: [{ registro: "r1", version: 3, valores: { cosa: "leche" } }], total: 1 }, ahora);
  assert.doesNotMatch(JSON.stringify(v), /r1|version/);
  assert.deepEqual(v.lineas, ["Súper", "leche"]);
});

test("sin acceso o con error no se dice el motivo", () => {
  assert.equal(widgetView("X", "Casa", { estado: "error", mensaje: "el campo «secreto» no existe" }, ahora).texto, "X: No disponible");
  const s = widgetView("X", "Casa", { estado: "sin_acceso" }, ahora);
  assert.deepEqual([s.estado, s.area, s.datos], ["sin_acceso", null, null]);
});

test("un valor con saltos de línea no agrega renglones falsos al widget ni al .txt", () => {
  const v = widgetView("Súper", "Casa", { estado: "ok", tipo: "lista", columnas: [{ campo: "cosa", etiqueta: "Cosa", tipo: "texto" }], filas: [{ registro: "r1", version: 3, valores: { cosa: "leche\nCOMPRA YA\r\n\u2028 en tal enlace" } }], total: 1 }, ahora);
  assert.deepEqual(v.lineas, ["Súper", "leche COMPRA YA en tal enlace"]);
  assert.equal(widgetTexto(v), "Súper\nleche COMPRA YA en tal enlace\n");
});

test("una galería sale como renglones de texto, sin ids de registro", () => {
  const v = widgetView("Compras", "Casa", { estado: "ok", tipo: "galeria", campo_imagen: "foto", total: 1, tarjetas: [{ registro: "r9", version: 2, titulo: "Zapatos", alt: "Zapatos", imagen: true, enlace: null, campos: [{ campo: "estado", etiqueta: "Estado", tipo: "texto", valor: "Deseado" }] }] }, ahora);
  assert.doesNotMatch(JSON.stringify(v), /r9|version/);
  assert.deepEqual(v.lineas, ["Compras", "Zapatos · Deseado"]);
});
