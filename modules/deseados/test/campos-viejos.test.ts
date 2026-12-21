import assert from "node:assert/strict";
import { test } from "node:test";
import { type Source, computeBlock, validateDashboard } from "@nodo/blocks";
import { colecciones } from "../src/esquema.ts";
import { type Fila, desdeFilas } from "../src/leer.ts";
import { calcularResumen, enPesos, paraBloques } from "../src/resumen.ts";
import { tablerosDeseados } from "../src/tableros.ts";

// Registros con el juego viejo (solo la casilla «comprado», sin «estado») y con el nuevo, juntos en la misma área. Hoy es 2026-12-16.
// La galería filtra por «estado» en sus datos crudos: un registro solo con la casilla no sale ahí (ver el informe, no probado aquí).
const HOY = "2026-12-16";
const ids = Object.fromEntries(Object.keys(colecciones).map((k, i) => [k, `00000000-0000-7000-8000-00000000001${i + 1}`]));
const fila = (clave: string, id: string, data: Record<string, unknown>): Fila => ({ id, collection_id: ids[clave]!, version: 1, data, created_at: new Date("2026-10-01T12:00:00Z") });

const filas: Fila[] = [
  fila("deseados", "nuevo", { cosa: "Audífonos", precio: 289_900, moneda: "MXN", estado: "Deseado", comprado: false, prioridad: "Alta", foto: "https://cdn.example/audifonos.jpg" }),
  fila("deseados", "viejo", { cosa: "Mochila", precio: 129_900, moneda: "MXN", comprado: false, prioridad: "Media" }),
  fila("deseados", "nuevo-2", { cosa: "Lámpara", precio: 60_000, moneda: "MXN", estado: "Deseado", comprado: false, prioridad: "Baja", foto: "https://cdn.example/lampara.jpg" }),
  fila("deseados", "viejo-comprado", { cosa: "Libro", precio: 45_000, moneda: "MXN", comprado: true, precio_pagado: 40_000, comprado_el: "2026-12-05" }),
];
const datos = desdeFilas("area", ids, filas);

test("un registro con el juego viejo y otro con el nuevo salen con nombre y precio en el resumen", () => {
  const r = enPesos(calcularResumen(datos, HOY)) as any;
  assert.deepEqual(r.deseados.map((d: any) => [d.cosa, d.precio, d.estado]).sort(), [
    ["Audífonos", "2899.00", "Deseado"],
    ["Lámpara", "600.00", "Deseado"],
    ["Mochila", "1299.00", "Deseado"],
  ]);
  // lo pendiente suma los dos juegos juntos; el comprado solo con la casilla no entra en lo pendiente
  assert.deepEqual([r.pendientes.MXN.n, r.pendientes.MXN.total], [3, "4798.00"]);
});

test("la galería del tablero recibe la foto de los registros con el campo «foto» lleno", () => {
  const galeria = tablerosDeseados(ids).find((t) => validateDashboard(t.definicion).bloques.some((b) => b.tipo === "galeria"))!;
  const bloque = validateDashboard(galeria.definicion).bloques.find((b) => b.tipo === "galeria")!;
  const fuente = (c: string): Source | undefined => {
    if (c !== ids.deseados) return undefined;
    return { esquema: { campos: colecciones.deseados!.campos, orden: Object.keys(colecciones.deseados!.campos) }, etiquetas: {}, registros: filas.map((f) => ({ id: f.id, version: f.version, datos: f.data, creado: f.created_at.toISOString() })) };
  };
  const d = computeBlock(bloque, fuente, HOY, paraBloques(calcularResumen(datos, HOY), datos)) as any;
  assert.equal(d.estado, "ok");
  assert.deepEqual(d.tarjetas.map((t: any) => [t.titulo, t.imagen]).sort(), [
    ["Audífonos", true],
    ["Lámpara", true],
  ]);
});
