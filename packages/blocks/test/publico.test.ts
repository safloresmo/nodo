import assert from "node:assert/strict";
import { test } from "node:test";
import { type BlockData, type DashboardDef, vistaPublica } from "../src/index.ts";

const ahora = new Date("2026-12-14T10:00:00Z");
const def: DashboardDef = {
  bloques: [
    { id: "lista", tipo: "lista", ancho: 6, opciones: { titulo: "Cosas", coleccion: "col-secreta", campos: ["cosa", "precio"], persona: "cosa" } },
    { id: "gasto", tipo: "cifra", ancho: 6, opciones: { titulo: "Gastado", coleccion: "col-secreta", campo: "precio" } },
    { id: "otro", tipo: "cifra", ancho: 6, opciones: { coleccion: "col-secreta" } },
  ],
};
const datos: Record<string, BlockData> = {
  lista: {
    estado: "ok",
    tipo: "lista",
    columnas: [{ campo: "cosa", etiqueta: "Cosa", tipo: "texto" }, { campo: "precio", etiqueta: "Precio", tipo: "dinero" }],
    filas: [{ registro: "7f3a-id-real", version: 4, valores: { cosa: "leche", precio: 2500 }, autor: "Ana" }],
    total: 1,
  },
  gasto: { estado: "ok", tipo: "cifra", valor: 2500, formato: "dinero", moneda: "MXN" },
  otro: { estado: "ok", tipo: "cifra", valor: 1, formato: "numero" },
};

test("solo salen los bloques elegidos y ninguna opción dice de dónde vienen los datos", () => {
  const v = vistaPublica("Casa", def, datos, ["lista"], { montos: false, autores: false }, ahora);
  assert.deepEqual(v.bloques.map((b) => b.id), ["lista"]);
  const texto = JSON.stringify(v);
  assert.doesNotMatch(texto, /col-secreta|7f3a-id-real|version":4|Ana|"campos"/);
  assert.deepEqual(v.bloques[0]!.opciones, { titulo: "Cosas", persona: "cosa" });
});

test("sin montos, lo que es dinero se oculta y las columnas de dinero desaparecen", () => {
  const v = vistaPublica("Casa", def, datos, ["lista", "gasto", "otro"], { montos: false, autores: false }, ahora);
  assert.deepEqual(v.bloques[1]!.datos, { estado: "oculto", motivo: "montos" });
  assert.deepEqual(v.bloques[2]!.datos, datos.otro);
  const lista = v.bloques[0]!.datos as Extract<BlockData, { tipo: "lista" }>;
  assert.deepEqual(lista.columnas.map((c) => c.campo), ["cosa"]);
  assert.deepEqual(lista.filas[0]!.valores, { cosa: "leche" });
  assert.doesNotMatch(JSON.stringify(v), /2500|MXN/);
});

test("con montos y con autores se ven, y el id del registro sigue sin salir", () => {
  const v = vistaPublica("Casa", def, datos, ["lista", "gasto"], { montos: true, autores: true }, ahora);
  assert.equal((v.bloques[1]!.datos as { valor: number }).valor, 2500);
  const lista = v.bloques[0]!.datos as Extract<BlockData, { tipo: "lista" }>;
  assert.deepEqual([lista.filas[0]!.valores.precio, lista.filas[0]!.autor, lista.filas[0]!.registro], [2500, "Ana", "r0"]);
});

test("un bloque sin acceso o con error no dice por qué, y uno borrado se muestra como no disponible", () => {
  const v = vistaPublica("Casa", def, { lista: { estado: "error", mensaje: "el campo «secreto» no existe" }, gasto: { estado: "sin_acceso" } }, ["lista", "gasto", "otro"], { montos: false, autores: false }, ahora);
  for (const b of v.bloques) assert.deepEqual(b.datos, { estado: "error", mensaje: "Este bloque no está disponible." });
  assert.doesNotMatch(JSON.stringify(v), /secreto/);
});

test("una tira sin cifras de dinero queda oculta y con otras conserva las demás", () => {
  const tira = (cifras: { titulo: string; valor: number; formato: "dinero" | "numero" }[]): BlockData => ({ estado: "ok", tipo: "tira", cifras });
  const d: DashboardDef = { bloques: [{ id: "t", tipo: "tira", ancho: 12, opciones: {} }] };
  const solo = vistaPublica("T", d, { t: tira([{ titulo: "Gasto", valor: 5, formato: "dinero" }]) }, ["t"], { montos: false, autores: false }, ahora);
  assert.deepEqual(solo.bloques[0]!.datos, { estado: "oculto", motivo: "montos" });
  const mezcla = vistaPublica("T", d, { t: tira([{ titulo: "Gasto", valor: 5, formato: "dinero" }, { titulo: "Cosas", valor: 3, formato: "numero" }]) }, ["t"], { montos: false, autores: false }, ahora);
  assert.deepEqual((mezcla.bloques[0]!.datos as { cifras: unknown[] }).cifras, [{ titulo: "Cosas", valor: 3, formato: "numero" }]);
});

test("una galería en un enlace público no lleva ids de registro ni fotos, y respeta lo de los montos", () => {
  const galeria: BlockData = {
    estado: "ok",
    tipo: "galeria",
    campo_imagen: "foto",
    total: 1,
    tarjetas: [{ registro: "7f3a-id-real", version: 4, titulo: "Zapatos", alt: "Zapatos rojos", imagen: true, enlace: "https://tienda.ejemplo.com/z", campos: [{ campo: "precio", etiqueta: "Precio", tipo: "dinero", valor: 150000 }, { campo: "estado", etiqueta: "Estado", tipo: "texto", valor: "Deseado" }] }],
  };
  const g: DashboardDef = { bloques: [{ id: "g", tipo: "galeria", ancho: 12, opciones: { titulo: "Por comprar", coleccion: "col-secreta", campo_imagen: "foto", campo_titulo: "cosa" } }] };
  const sin = vistaPublica("Casa", g, { g: galeria }, ["g"], { montos: false, autores: false }, ahora);
  const d = sin.bloques[0]!.datos as Extract<BlockData, { tipo: "galeria" }>;
  assert.deepEqual(d.tarjetas[0], { registro: "r0", version: 0, titulo: "Zapatos", alt: "Zapatos rojos", imagen: false, enlace: "https://tienda.ejemplo.com/z", campos: [{ campo: "estado", etiqueta: "Estado", tipo: "texto", valor: "Deseado" }] });
  assert.doesNotMatch(JSON.stringify(sin), /7f3a-id-real|col-secreta|150000/);
  const con = vistaPublica("Casa", g, { g: galeria }, ["g"], { montos: true, autores: false }, ahora);
  assert.equal((con.bloques[0]!.datos as Extract<BlockData, { tipo: "galeria" }>).tarjetas[0]!.campos.length, 2);
});

test("un reparto con periodos comparte solo el que muestra de entrada", () => {
  const reparto = { partes: [{ etiqueta: "Sueldo", valor: 100, enlace: "/a/x/movimientos?categoria=s" }], total: 100, descartadas: 0 };
  const d: BlockData = { estado: "ok", tipo: "composicion", ...reparto, formato: "dinero", moneda: "MXN", periodos: [{ etiqueta: "7 días", ...reparto }] };
  const v = vistaPublica("Finanzas", { bloques: [{ id: "r", tipo: "composicion", ancho: 6, opciones: { titulo: "De dónde viene" } }] }, { r: d }, ["r"], { montos: true, autores: false }, ahora);
  assert.match(JSON.stringify(v), /Sueldo/);
  assert.doesNotMatch(JSON.stringify(v), /periodos|7 días|movimientos/);
});

test("la línea compartida no lleva el detalle de cada día", () => {
  const linea: BlockData = { estado: "ok", tipo: "linea", formato: "dinero", puntos: [{ fecha: "2026-12-24", valor: 1, detalle: "+$1.00 Sueldo" }] };
  const v = vistaPublica("Casa", { bloques: [{ id: "l", tipo: "linea", ancho: 6, opciones: {} }] } as never, { l: linea }, ["l"], { montos: true, autores: false }, ahora);
  assert.deepEqual((v.bloques[0]!.datos as { puntos: unknown }).puntos, [{ fecha: "2026-12-24", valor: 1 }]);
});
