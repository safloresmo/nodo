import assert from "node:assert/strict";
import { test } from "node:test";
import { hayAlgoSinGuardar } from "../src/sinconexion/sinGuardar.ts";

// Un documento de mentira con lo único que lee la función: un diálogo abierto o campos con texto sin enviar.
const doc = (dialogo: boolean, campos: { value: string; defaultValue: string }[]) =>
  ({ querySelector: (s: string) => (s === "dialog[open]" && dialogo ? {} : null), querySelectorAll: () => campos }) as unknown as Document;

test("con todo guardado se puede recargar", () => {
  assert.equal(hayAlgoSinGuardar(doc(false, [])), false);
  assert.equal(hayAlgoSinGuardar(doc(false, [{ value: "", defaultValue: "" }, { value: "x", defaultValue: "x" }])), false);
});

test("un diálogo abierto o un campo con texto nuevo impide recargar", () => {
  assert.equal(hayAlgoSinGuardar(doc(true, [])), true);
  assert.equal(hayAlgoSinGuardar(doc(false, [{ value: "Tacos", defaultValue: "" }])), true);
});
