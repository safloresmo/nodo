import assert from "node:assert/strict";
import { test } from "node:test";
import { vacioDe } from "../src/bloques/vacios.ts";

const def = (tipo: string, opciones: Record<string, unknown> = {}) => ({ id: "x", tipo, ancho: 6, opciones: { titulo: "Cosas", coleccion: "c1", ...opciones } }) as never;

test("una lista, fichas, galería o barras sin nada es un vacío con su título y su frase", () => {
  assert.deepEqual(vacioDe(def("lista"), { estado: "ok", tipo: "lista", columnas: [], filas: [], total: 0 } as never), { titulo: "Cosas", texto: "Todavía no hay registros.", coleccion: "c1" });
  assert.equal(vacioDe(def("fichas"), { estado: "ok", tipo: "fichas", fichas: [], total: 0 } as never)?.texto, "Todavía no hay registros.");
  assert.equal(vacioDe(def("galeria"), { estado: "ok", tipo: "galeria", tarjetas: [], total: 0 } as never)?.texto, "Todavía no hay registros.");
  assert.equal(vacioDe(def("barras"), { estado: "ok", tipo: "barras", barras: [] } as never)?.texto, "Aún no hay registros que agrupar.");
  assert.equal(vacioDe(def("barras"), { estado: "ok", tipo: "barras", barras: [{ etiqueta: "a", valor: 0 }] } as never)?.texto, "Todo está en cero en este periodo.");
});

test("la frase propia de un resumen gana a la genérica", () => {
  const v = vacioDe(def("lista", { resumen: { clave: "super" } }), { estado: "ok", tipo: "lista", columnas: [], filas: [], total: 0 } as never);
  assert.equal(v?.texto, "La lista del súper está vacía.");
});

test("no son vacíos: con datos, la hoja principal, un calendario, una nota ni un error de lectura", () => {
  assert.equal(vacioDe(def("lista"), { estado: "ok", tipo: "lista", columnas: [], filas: [{ registro: "r", version: 1, valores: {} }], total: 1 } as never), null);
  assert.equal(vacioDe(def("lista", { foco: true }), { estado: "ok", tipo: "lista", columnas: [], filas: [], total: 0 } as never), null);
  assert.equal(vacioDe(def("lista", { estilo: "nota" }), { estado: "ok", tipo: "lista", columnas: [], filas: [], total: 0 } as never), null);
  assert.equal(vacioDe(def("calendario"), { estado: "ok", tipo: "calendario" } as never), null);
  assert.equal(vacioDe(def("lista"), { estado: "error", mensaje: "no" } as never), null);
  assert.equal(vacioDe(def("lista"), undefined), null);
});

test("las gráficas sin nada también, pero no si otro periodo tiene datos o falta explicar algo", () => {
  const ok = (d: object) => ({ estado: "ok", ...d }) as never;
  const reparto = { tipo: "composicion", partes: [], total: 0, descartadas: 0 };
  assert.equal(vacioDe(def("composicion"), ok(reparto))?.texto, "Aún no hay nada que repartir.");
  assert.equal(vacioDe(def("composicion"), ok({ ...reparto, descartadas: 2 })), null);
  assert.equal(vacioDe(def("composicion"), ok({ ...reparto, periodos: [{ etiqueta: "90 días", partes: [{ etiqueta: "a", valor: 1 }], total: 1, descartadas: 0 }] })), null);
  assert.equal(vacioDe(def("comparacion"), ok({ tipo: "comparacion", periodo: "mes", actual: [0, 0], anterior: [0], dia: 2 }))?.texto, "Sin registros este mes ni el anterior.");
  assert.equal(vacioDe(def("comparacion"), ok({ tipo: "comparacion", periodo: "mes", actual: [0, 0], anterior: [5], dia: 2 })), null);
  assert.equal(vacioDe(def("linea"), ok({ tipo: "linea", puntos: [{ fecha: "2026-01-01", valor: 1 }] }))?.texto, "La gráfica aparece con el segundo periodo.");
  assert.equal(vacioDe(def("progreso"), ok({ tipo: "progreso", valor: 0, meta: 0, filas: [] }))?.texto, "Aún no hay metas con las que medir el avance.");
  assert.equal(vacioDe(def("progreso"), ok({ tipo: "progreso", valor: 1, meta: 5 })), null);
});
