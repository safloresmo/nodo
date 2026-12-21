import assert from "node:assert/strict";
import { test } from "node:test";
import { fechaCorta } from "../src/lib/formato.ts";

test("fechaCorta: el mes de hoy no se repite; otro mes sí, y otro año también", () => {
  const hoy = "2027-12-10";
  assert.equal(fechaCorta("2027-12-24", hoy), "vie 24");
  assert.equal(fechaCorta("2027-12-09", hoy), "jue 9");
  assert.equal(fechaCorta("2027-11-26", hoy), "vie 26 nov");
  assert.equal(fechaCorta("2028-01-07", hoy), "vie 7 ene 2028");
  assert.equal(fechaCorta("2026-12-09", hoy), "mié 9 dic 2026");
});

test("fechaCorta: sin fecha de referencia usa hoy del navegador", () => {
  const hoy = new Intl.DateTimeFormat("en-CA").format(new Date());
  assert.equal(fechaCorta(hoy), fechaCorta(hoy, hoy));
  assert.ok(!/\d{4}$/.test(fechaCorta(hoy)));
});
