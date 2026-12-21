import assert from "node:assert/strict";
import { test } from "node:test";
import { collapseRepeatedPrefix, movementFingerprint, normalizeConcept } from "../src/fingerprint.ts";

test("la huella de un movimiento normaliza mayúsculas, acentos y espacios", () => {
  assert.equal(movementFingerprint({ date: "2026-12-05", cents: 8500, concept: "  Café   Ñandú " }), "mov|2026-12-05|8500|cafe nandu");
  assert.equal(movementFingerprint({ date: "2026-12-05", cents: 8500, concept: "cafe nandu" }), "mov|2026-12-05|8500|cafe nandu");
  assert.equal(movementFingerprint({ date: "2026-12-06", cents: -9000, concept: "Taxi" }), "mov|2026-12-06|-9000|taxi");
});

test("la barra del concepto no rompe las partes de la huella", () => {
  assert.equal(movementFingerprint({ date: "2026-12-05", cents: 1, concept: "a|b\tc\nd" }), "mov|2026-12-05|1|a b c d");
});

test("el concepto se corta a 80 caracteres", () => {
  assert.equal(normalizeConcept("x".repeat(200)).length, 80);
});

test("sin fecha que exista, centavos enteros o concepto, no hay huella", () => {
  const ok = { date: "2026-12-05", cents: 100, concept: "c" };
  assert.notEqual(movementFingerprint(ok), null);
  for (const mal of [{ date: "2026-02-30" }, { date: "5/12/2026" }, { date: null }, { cents: 10.5 }, { cents: "100" }, { cents: NaN }, { concept: "" }, { concept: "  |  " }, { concept: 5 }, { concept: undefined }]) {
    assert.equal(movementFingerprint({ ...ok, ...mal }), null, JSON.stringify(mal));
  }
});

test("un prefijo repetido en la huella se deja en uno", () => {
  assert.equal(collapseRepeatedPrefix("mov|mov|2026-12-01|100|x"), "mov|2026-12-01|100|x");
  assert.equal(collapseRepeatedPrefix("mov|mov|mov|x"), "mov|x");
  assert.equal(collapseRepeatedPrefix("mov|x"), "mov|x");
  assert.equal(collapseRepeatedPrefix("mov|r1|mov|r1"), "mov|r1|mov|r1");
});
