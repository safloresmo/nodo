import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError } from "@nodo/core";
import { elegir } from "../src/referencias.ts";

const A = "01a29421-23e4-750a-b742-30f784d9b892";
const B = "01a29421-23e4-750a-b742-30f784d9b893";
const cand = [{ id: A, nombre: "Finanzas", clave: "finanzas" }, { id: B, nombre: "Café y más" }];
const falla = (f: () => unknown) => { try { f(); } catch (e) { return e as DomainError; } throw new Error("no falló"); };

test("un nombre único se resuelve sin importar mayúsculas ni acentos", () => {
  assert.equal(elegir("area", "  FINANZAS ", cand), A);
  assert.equal(elegir("area", "cafe Y mas", cand), B);
});
test("un id pasa tal cual y la clave sirve si el nombre no coincide", () => {
  assert.equal(elegir("area", B, []), B);
  assert.equal(elegir("coleccion", "finanzas", [{ id: A, nombre: "Mis cuentas", clave: "finanzas" }]), A);
});
test("un nombre repetido da invalido con las opciones y su id", () => {
  const e = falla(() => elegir("coleccion", "cosas", [{ id: A, nombre: "Cosas", donde: "Casa" }, { id: B, nombre: "Cosas", donde: "Coche" }]));
  assert.equal(e.code, "invalido");
  assert.deepEqual((e.detail as { opciones: { id: string }[] }).opciones.map((o) => o.id), [A, B]);
});
test("un nombre que no existe o que la llave no ve da no_existe", () => {
  assert.equal(falla(() => elegir("tablero", "Fantasma", cand)).code, "no_existe");
  assert.equal(falla(() => elegir("area", "Finanzas", [])).code, "no_existe");
});
