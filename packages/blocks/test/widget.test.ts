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

test("el dinero de una lista, una ficha y una galería sale en pesos, no en centavos", () => {
  const col = { campo: "costo", etiqueta: "Costo", tipo: "dinero" as const };
  const lista = widgetView("Gastos", "Finanzas", { estado: "ok", tipo: "lista", columnas: [{ campo: "que", etiqueta: "Qué", tipo: "texto" }, col], filas: [{ registro: "r1", version: 1, valores: { que: "Gimnasio", costo: 45000 } }], total: 1 }, ahora);
  assert.deepEqual(lista.lineas, ["Gastos", "Gimnasio · $450.00"]);
  const ficha = widgetView("Gastos", "Finanzas", { estado: "ok", tipo: "fichas", fichas: [{ registro: "r1", version: 1, titulo: "Gimnasio", campos: [{ ...col, moneda: "USD", valor: 45000 }] }], total: 1 }, ahora);
  assert.deepEqual(ficha.lineas.map((l) => l.replace(/\u00a0/g, " ")), ["Gastos", "Gimnasio · USD 450.00"]);
  const galeria = widgetView("Gastos", "Finanzas", { estado: "ok", tipo: "galeria", campo_imagen: "foto", total: 1, tarjetas: [{ registro: "r1", version: 1, titulo: "Gimnasio", alt: "Gimnasio", imagen: false, enlace: null, campos: [{ ...col, valor: 45000 }] }] }, ahora);
  assert.deepEqual(galeria.lineas, ["Gastos", "Gimnasio · $450.00"]);
});

test("las fechas salen cortas y en español, con el año solo si no es el de hoy", () => {
  const f = { campo: "dia", etiqueta: "Día", tipo: "fecha" as const };
  const v = widgetView("Citas", "Salud", { estado: "ok", tipo: "lista", columnas: [f], filas: [{ registro: "r1", version: 1, valores: { dia: "2026-12-24" } }, { registro: "r2", version: 1, valores: { dia: "2027-01-05" } }], total: 2 }, ahora);
  assert.deepEqual(v.lineas, ["Citas", "24 dic", "5 ene 2027"]);
  const c = widgetView("Vence", "Finanzas", { estado: "ok", tipo: "calendario", desde: "2026-12-01", hasta: "2026-12-31", eventos: [{ registro: "r1", version: 1, fecha: "2026-12-24", titulo: "Luz" }] }, ahora);
  assert.deepEqual(c.lineas, ["Vence", "24 dic Luz"]);
});

test("una casilla marcada lleva su nombre y una sin marcar no deja un «no» suelto", () => {
  const cols = [{ campo: "cosa", etiqueta: "Cosa", tipo: "texto" as const }, { campo: "comprado", etiqueta: "Comprado", tipo: "booleano" as const }];
  const v = widgetView("Súper", "Casa", { estado: "ok", tipo: "lista", columnas: cols, filas: [{ registro: "r1", version: 1, valores: { cosa: "leche", comprado: true } }, { registro: "r2", version: 1, valores: { cosa: "pan", comprado: false } }], total: 2 }, ahora);
  assert.deepEqual(v.lineas, ["Súper", "leche · Comprado", "pan"]);
});

test("«Saldo previsto» muestra el valor de hoy, no el último de la proyección", () => {
  const puntos = [{ fecha: "2026-12-12", valor: 100000 }, { fecha: "2026-12-13", valor: 120000 }, { fecha: "2026-12-14", valor: 500000 }, { fecha: "2027-06-01", valor: 900000 }];
  const v = widgetView("Saldo previsto", "Finanzas", { estado: "ok", tipo: "linea", puntos, formato: "dinero", moneda: "MXN" }, ahora);
  assert.equal(v.principal, "$1,200.00 (13 dic)");
  // una serie que empieza hoy, o toda futura, da su primer punto
  const futura = widgetView("Saldo previsto", "Finanzas", { estado: "ok", tipo: "linea", puntos: puntos.slice(2), formato: "dinero", moneda: "MXN" }, ahora);
  assert.equal(futura.principal, "$5,000.00 (14 dic)");
  // el «hoy» de quien mira manda sobre el de UTC
  assert.equal(widgetView("S", "F", { estado: "ok", tipo: "linea", puntos, formato: "dinero", moneda: "MXN" }, ahora, null, "2026-12-12").principal, "$1,000.00 (12 dic)");
});

test("un reparto de deuda sale renglón por renglón y no suma avances contra un mismo total", () => {
  const filas = [{ etiqueta: "Visa", valor: 300000, meta: 600000 }, { etiqueta: "Nu", valor: 200000, meta: 600000 }, { etiqueta: "Auto", valor: 100000, meta: 600000 }];
  const v = widgetView("Quién se lleva tu deuda", "Finanzas", { estado: "ok", tipo: "progreso", valor: 600000, meta: 1800000, formato: "dinero", moneda: "MXN", filas }, ahora);
  assert.deepEqual(v.lineas, ["Quién se lleva tu deuda", "Visa: $3,000.00 (50 %)", "Nu: $2,000.00 (33 %)", "Auto: $1,000.00 (17 %)"]);
  assert.equal(v.porcentaje, null);
  // con un tope propio por renglón (tarjetas y su límite) sí es un avance del conjunto
  const tarjetas = widgetView("Uso", "Finanzas", { estado: "ok", tipo: "progreso", valor: 500000, meta: 3000000, formato: "dinero", moneda: "MXN", filas: [{ etiqueta: "A", valor: 300000, meta: 1000000 }, { etiqueta: "B", valor: 200000, meta: 2000000 }] }, ahora);
  assert.equal(tarjetas.porcentaje, 17);
});
