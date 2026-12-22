import assert from "node:assert/strict";
import { test } from "node:test";
import { contraLaAnterior, ventanasDeSemana } from "../src/avisos.ts";

test("la semana son los últimos 7 días con hoy y los 7 anteriores, también al cruzar de mes y de año", () => {
  assert.deepEqual(ventanasDeSemana("2026-12-21"), { desde: "2026-12-15", hasta: "2026-12-21", antesDesde: "2026-12-08", antesHasta: "2026-12-14" });
  assert.deepEqual(ventanasDeSemana("2027-01-03"), { desde: "2026-12-28", hasta: "2027-01-03", antesDesde: "2026-12-21", antesHasta: "2026-12-27" });
});

test("la comparación es neutral y no inventa una semana anterior", () => {
  assert.equal(contraLaAnterior(3, 1), "2 más que la semana anterior");
  assert.equal(contraLaAnterior(1, 3), "2 menos que la semana anterior");
  assert.equal(contraLaAnterior(2, 2), "Igual que la semana anterior");
  assert.equal(contraLaAnterior(2, null), undefined);
  assert.equal(contraLaAnterior(2, undefined), undefined);
});
