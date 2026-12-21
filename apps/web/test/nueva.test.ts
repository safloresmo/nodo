import assert from "node:assert/strict";
import { test } from "node:test";
import type { FieldDef } from "@nodo/core";
import { debeApagarNueva } from "../src/lib/nueva.ts";

const campos = { nueva: { tipo: "booleano" } } as unknown as Record<string, FieldDef>;

test("apaga la marca solo si es nueva, es booleano y se puede escribir", () => {
  assert.equal(debeApagarNueva(campos, { nueva: true }, true), true);
  assert.equal(debeApagarNueva(campos, { nueva: true }, false), false);
  assert.equal(debeApagarNueva(campos, { nueva: false }, true), false);
  assert.equal(debeApagarNueva(campos, {}, true), false);
  assert.equal(debeApagarNueva({ nueva: { tipo: "texto" } } as unknown as Record<string, FieldDef>, { nueva: true }, true), false);
});
