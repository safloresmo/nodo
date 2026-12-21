import assert from "node:assert/strict";
import { test } from "node:test";
import { resolverClaves } from "../src/revision.ts";

// Pruebas puras (sin base): cómo se leen las claves de colección de un tablero.

const claves = new Map([["servicios", { id: "00000000-0000-7000-8000-000000000001" }]]);
const tablero = (coleccion: string) => ({ bloques: [{ id: "a", tipo: "cifra", opciones: { coleccion, operacion: "cuenta" } }, { id: "t", tipo: "tira", opciones: { cifras: [{ coleccion, operacion: "cuenta" }, { coleccion: "x", operacion: "cuenta" }] } }] });

test("una clave se cambia por el id de la colección, también en una tira, sin tocar lo que se mandó", () => {
  const entrada = tablero("servicios");
  const { def, problemas } = resolverClaves(entrada, claves);
  const d = def as ReturnType<typeof tablero>;
  assert.equal(d.bloques[0]!.opciones.coleccion, "00000000-0000-7000-8000-000000000001");
  assert.equal((d.bloques[1]!.opciones as { cifras: { coleccion: string }[] }).cifras[0]!.coleccion, "00000000-0000-7000-8000-000000000001");
  assert.deepEqual(problemas.map((p) => p.donde), ["bloques[1].opciones.cifras[1].coleccion"]);
  assert.equal(entrada.bloques[0]!.opciones.coleccion, "servicios", "la entrada no se muta");
});

test("un id se respeta, salvo en una definición, donde solo valen las claves", () => {
  const id = "00000000-0000-7000-8000-0000000000aa";
  assert.deepEqual(resolverClaves(tablero(id), claves).problemas.map((p) => p.donde), ["bloques[1].opciones.cifras[1].coleccion"]);
  const estricto = resolverClaves(tablero(id), claves, true).problemas;
  assert.match(estricto[0]!.mensaje, /por su clave, no por su id/);
  assert.match(estricto[0]!.arreglo, /servicios/);
});
