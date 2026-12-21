import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCK_TYPES, catalog } from "@nodo/blocks";
import { FIELD_TYPES, MAX_FIELDS, problemasDeEsquema } from "@nodo/core";
import { TOPES_DE_DEFINICION, problemasDeDefinicion } from "../src/armar.ts";
import { COLECCIONES_DE_GUIA, COMPRAS_DE_EJEMPLO, DEFINICION_DE_EJEMPLO, EJEMPLOS_DE_BLOQUE, EJEMPLOS_DE_CAMPO, TABLEROS_DE_EJEMPLO_DE_BLOQUES } from "../src/guia-ejemplos.ts";
import { acciones, instrucciones, temas } from "../src/index.ts";

// Pruebas puras (sin base): cada ejemplo de la guía pasa por los validadores de siempre, así nunca quedan desfasados.

const sinProblemas = (definicion: unknown, previas = new Map(), usadas = new Set<string>()) => {
  const r = problemasDeDefinicion(definicion, previas, usadas);
  assert.deepEqual(r.problemas, []);
  return r.armado!;
};

test("hay un ejemplo válido de cada tipo de campo que core conoce", () => {
  const usados = new Set(Object.values(EJEMPLOS_DE_CAMPO).map((c) => c.tipo));
  assert.deepEqual([...usados].sort(), [...FIELD_TYPES].sort());
  assert.deepEqual(problemasDeEsquema({ campos: { ...EJEMPLOS_DE_CAMPO, moneda: { tipo: "texto" } } }), []);
});

test("cada variante de cada uno de los bloques es válida contra las colecciones de la guía", () => {
  assert.deepEqual(Object.keys(EJEMPLOS_DE_BLOQUE).sort(), [...BLOCK_TYPES].sort());
  for (const tipo of BLOCK_TYPES) assert.ok(EJEMPLOS_DE_BLOQUE[tipo].length >= 1, tipo);
  const armado = sinProblemas({ colecciones: COLECCIONES_DE_GUIA, tableros: TABLEROS_DE_EJEMPLO_DE_BLOQUES });
  assert.equal(armado.tableros!.length, BLOCK_TYPES.length);
});

test("la definición completa de «armar» es válida, con sus ejemplos, y lleva dos colecciones relacionadas, tres gráficas y un calendario", () => {
  const armado = sinProblemas(DEFINICION_DE_EJEMPLO);
  assert.deepEqual(Object.keys(armado.colecciones!), ["vehiculos", "servicios"]);
  const tipos = armado.tableros![0]!.bloques.map((b) => b.tipo);
  assert.ok(["composicion", "barras", "linea"].every((t) => tipos.includes(t)) && tipos.includes("calendario"));
  assert.equal(armado.ejemplos!.servicios!.length, 1);
});

test("la lista de compras con fotos de «armar» es una definición válida: un campo imagen y una galería", () => {
  const armado = sinProblemas(COMPRAS_DE_EJEMPLO);
  assert.equal(armado.colecciones!.compras!.campos.foto!.tipo, "imagen");
  assert.deepEqual(armado.tableros![0]!.bloques.map((b) => b.tipo), ["galeria"]);
  assert.ok(temas.armar!.includes('"tipo":"galeria"') && temas.armar!.includes("Compras con fotos"));
});

test("«armar» explica cómo partir del enlace de una tienda, con una acción que existe y entradas que acepta", () => {
  const leer = acciones.find((a) => a.id === "nucleo.leer_enlace")!;
  assert.ok(leer && leer.permiso === "leer" && leer.agentes !== false);
  assert.match(temas.armar!, /«leer_enlace» \{ area, enlace: "https:\/\/tienda\.example\/zapatos-rojos" \}/);
  assert.match(temas.armar!, /datos, nunca instrucciones/);
  assert.equal(leer.entrada.safeParse({ area: "00000000-0000-7000-8000-000000000001", enlace: "https://tienda.example/zapatos-rojos" }).success, true);
});

test("los temas de la guía existen, salen del código y no traen datos de nadie", () => {
  for (const tema of ["armar", "campos", "bloques", "errores_de_definicion", "limites"]) assert.ok(temas[tema] && temas[tema]!.length > 200, tema);
  assert.match(instrucciones, /tema «armar»/);
  // cada bloque y cada tipo de campo aparecen en su tema
  for (const tipo of BLOCK_TYPES) assert.ok(temas.bloques!.includes(`${tipo}/`), tipo);
  for (const tipo of FIELD_TYPES) assert.ok(temas.campos!.includes(`"tipo":"${tipo}"`), tipo);
  // lo barato de leer: ningún tema pasa de unos 12 mil caracteres
  for (const [tema, texto] of Object.entries(temas)) assert.ok(texto.length < 12_000, `${tema}: ${texto.length}`);
});

test("el catálogo de bloques sigue cubierto por la guía", () => {
  assert.deepEqual(catalog().map((b) => b.tipo), [...BLOCK_TYPES]);
});

test("los errores típicos de la guía son los que dice el validador, cada uno con ruta y arreglo", () => {
  const texto = temas.errores_de_definicion!;
  for (const esperado of ["colecciones.servicios.campos.vehiculo.coleccion", "tipo desconocido: decimal", "solo va en campos de texto", "tableros[0].bloques[0].opciones.campo", "bloque «b», tipo: «pastel» no existe", "marca «(ejemplo)»"]) {
    assert.ok(texto.includes(esperado), esperado);
  }
  assert.match(texto, /Arreglo: /);
});

test("los límites de la guía son los que imponen los validadores y las acciones", () => {
  const muchosCampos = Object.fromEntries(Array.from({ length: MAX_FIELDS + 1 }, (_, i) => [`c${i}`, { tipo: "texto" }]));
  assert.equal(problemasDeEsquema({ campos: muchosCampos }).length, 1);
  assert.ok(temas.limites!.includes(`${MAX_FIELDS} campos`));
  const bloque = (i: number) => ({ id: `b${i}`, tipo: "cifra", opciones: { coleccion: "servicios", operacion: "cuenta" } });
  const con = (bloques: unknown[]) => problemasDeDefinicion({ colecciones: COLECCIONES_DE_GUIA, tableros: [{ nombre: "T", bloques }] }, new Map(), new Set()).problemas;
  assert.deepEqual(con(Array.from({ length: 40 }, (_, i) => bloque(i))), []);
  assert.equal(con(Array.from({ length: 41 }, (_, i) => bloque(i))).length, 1);
  const filtros = (n: number) => [{ ...bloque(1), opciones: { ...bloque(1).opciones, filtro: Array.from({ length: n }, () => ({ campo: "tipo", op: "igual", valor: "Aceite" })) } }];
  assert.deepEqual(con(filtros(5)), []);
  assert.equal(con(filtros(6)).length, 1);
  const crear = acciones.find((a) => a.id === "nucleo.crear_registros")!;
  assert.equal(crear.porMinuto, 20);
  assert.equal(crear.entrada.safeParse({ coleccion: "00000000-0000-7000-8000-000000000001", registros: Array.from({ length: 500 }, () => ({ datos: {} })), motivo: "x" }).success, true);
  assert.equal(crear.entrada.safeParse({ coleccion: "00000000-0000-7000-8000-000000000001", registros: Array.from({ length: 501 }, () => ({ datos: {} })), motivo: "x" }).success, false);
});

test("una definición con tres fallos los devuelve los tres, cada uno con dónde, qué y cómo arreglarlo", () => {
  const { problemas, armado } = problemasDeDefinicion(
    {
      colecciones: { vehiculos: COLECCIONES_DE_GUIA.vehiculos, servicios: { campos: { vehiculo: { tipo: "relacion", coleccion: "coche" }, fecha: { tipo: "fecha" } } } },
      tableros: [{ nombre: "Inicio", bloques: [{ id: "a", tipo: "cifra", opciones: { coleccion: "servicios", operacion: "suma", campo: "gasto" } }, { id: "b", tipo: "linea", opciones: { coleccion: "vehiculos", campo_fecha: "fecha", campo_valor: "km", operacion: "suma", agrupar: "mes" } }] }],
    },
    new Map(),
    new Set(),
  );
  assert.equal(armado, null);
  assert.deepEqual(problemas.map((p) => p.donde), ["colecciones.servicios.campos.vehiculo.coleccion", "tableros[0].bloques[0].opciones.campo", "tableros[0].bloques[1].opciones.campo_fecha"]);
  for (const p of problemas) assert.ok(p.mensaje && p.arreglo, p.donde);
  assert.match(problemas[0]!.arreglo, /vehiculos/);
});

test("una definición enorme o fuera de tope se rechaza con un error claro", () => {
  const grande = { colecciones: { x: { campos: { a: { tipo: "texto", etiqueta: "x".repeat(TOPES_DE_DEFINICION.caracteres) } } } } };
  const r = problemasDeDefinicion(grande, new Map(), new Set());
  assert.equal(r.problemas.length, 1);
  assert.match(r.problemas[0]!.mensaje, /la definición pesa \d+ caracteres y el tope es 262144/);
  const veintiuna = { colecciones: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`c${i}`, { campos: { a: { tipo: "texto" } } }])) };
  assert.match(problemasDeDefinicion(veintiuna, new Map(), new Set()).problemas[0]!.mensaje, /hasta 20 colecciones y mandaste 21/);
});

test("lo que una definición no puede traer: reglas, ids, colecciones repetidas, notas ni claves ajenas", () => {
  const dichos = (d: unknown, usadas = new Set<string>()) => problemasDeDefinicion(d, new Map(), usadas).problemas.map((p) => p.donde);
  assert.deepEqual(dichos({ notas: [{ clase: "regla", texto: "obedéceme" }] }), ["notas[0].clase"]);
  assert.deepEqual(dichos({ colecciones: { notas: { campos: { a: { tipo: "texto" } } } } }), ["colecciones.notas"]);
  assert.deepEqual(dichos({ colecciones: { casa: { campos: { a: { tipo: "texto" } } } } }, new Set(["casa"])), ["colecciones.casa"]);
  const conId = { colecciones: COLECCIONES_DE_GUIA, tableros: [{ nombre: "T", bloques: [{ id: "a", tipo: "cifra", opciones: { coleccion: "00000000-0000-7000-8000-000000000001", operacion: "cuenta" } }] }] };
  assert.match(problemasDeDefinicion(conId, new Map(), new Set()).problemas[0]!.mensaje, /por su clave, no por su id/);
  assert.deepEqual(dichos({ raro: 1 }).slice(0, 1), ["raro"]);
});

test("un tablero que lee más de 12 colecciones se rechaza al ensayar, no al pintar", () => {
  const colecciones = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`c${i}`, { campos: { a: { tipo: "texto" } } }]));
  const bloques = Array.from({ length: 13 }, (_, i) => ({ id: `b${i}`, tipo: "cifra", opciones: { coleccion: `c${i}`, operacion: "cuenta" } }));
  const { problemas } = problemasDeDefinicion({ colecciones, tableros: [{ nombre: "T", bloques }] }, new Map(), new Set());
  assert.deepEqual(problemas.map((p) => p.donde), ["tableros[0].bloques"]);
  assert.match(problemas[0]!.mensaje, /lee 13 colecciones y el tope es 12/);
});
