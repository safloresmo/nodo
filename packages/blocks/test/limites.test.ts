import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError } from "@nodo/core";
import { LIMITES_DE_TABLERO, coleccionesDelTablero, comprobarRespuesta, presupuestoDeLectura } from "../src/index.ts";

const bloque = (c: string) => ({ tipo: "cifra", opciones: { coleccion: c, operacion: "cuenta" } });
const invalido = (re: RegExp) => (e: unknown) => e instanceof DomainError && e.code === "invalido" && re.test(e.message);

test("un tablero nombra a lo más 12 colecciones distintas", () => {
  assert.equal(coleccionesDelTablero(Array.from({ length: 12 }, (_, i) => bloque(`c${i}`))).length, 12);
  // las repetidas no cuentan
  assert.equal(coleccionesDelTablero(Array.from({ length: 40 }, () => bloque("c1"))).length, 1);
  assert.throws(() => coleccionesDelTablero(Array.from({ length: 13 }, (_, i) => bloque(`c${i}`))), invalido(/lee 13 colecciones y el tope es 12/));
});

test("la lectura de un tablero tiene un presupuesto de 20 000 registros, de a 5 000 por colección", () => {
  const p = presupuestoDeLectura();
  for (let i = 0; i < 3; i++) {
    const pedidos = p.siguiente();
    assert.equal(pedidos, 5000);
    p.leidos(5000, pedidos);
  }
  // la cuarta cabe justo: 5 000 de 5 000 más es el tope de la colección, no del tablero
  const cuarta = p.siguiente();
  assert.equal(cuarta, 5000);
  p.leidos(5000, cuarta);
  assert.throws(() => p.siguiente(), invalido(/lee más de 20.000 registros/));
  // con menos presupuesto del que una colección pide, llegar justo al tope es no caber
  const q = presupuestoDeLectura();
  q.leidos(18_000, q.siguiente());
  const resto = q.siguiente();
  assert.equal(resto, 2000);
  assert.doesNotThrow(() => q.leidos(1999, resto));
  assert.throws(() => q.leidos(2000, resto), invalido(/más de 20.000 registros/));
  assert.equal(LIMITES_DE_TABLERO.registrosPorTablero, 20_000);
});

test("un tablero calculado no pasa de 2 millones de caracteres", () => {
  assert.doesNotThrow(() => comprobarRespuesta({ a: "x".repeat(1_000_000) }));
  assert.throws(() => comprobarRespuesta({ a: "x".repeat(2_100_000) }), invalido(/el tope es 2000 mil/));
});
