import assert from "node:assert/strict";
import { test } from "node:test";
import { NOVEDADES, hayNovedadSinVer, leerVistas, novedadesParaMostrar, totalDePuntos } from "../src/novedades.ts";

const l = [
  { fecha: "2026-12-21", puntos: ["d", "c"] },
  { fecha: "2026-12-20", puntos: ["b"] },
  { fecha: "2026-12-10", puntos: ["a"] },
  { fecha: "2026-11-01", puntos: ["z"] },
];

test("la primera vez, o sin nada nuevo, salen los 3 días más recientes", () => {
  assert.deepEqual(novedadesParaMostrar(l, null).map((n) => n.fecha), ["2026-12-21", "2026-12-20", "2026-12-10"]);
  assert.deepEqual(novedadesParaMostrar(l, 5).map((n) => n.fecha), ["2026-12-21", "2026-12-20", "2026-12-10"]);
});

test("salen solo los puntos sin ver, los más nuevos primero", () => {
  assert.deepEqual(novedadesParaMostrar(l, 2), [{ fecha: "2026-12-21", puntos: ["d", "c"] }, { fecha: "2026-12-20", puntos: ["b"] }]);
});

test("lo añadido más tarde el mismo día también se anuncia", () => {
  assert.equal(hayNovedadSinVer(l, 4), true);
  assert.deepEqual(novedadesParaMostrar(l, 4), [{ fecha: "2026-12-21", puntos: ["d"] }]);
});

test("la fecha que se guardaba antes cuenta como visto solo lo anterior a ese día", () => {
  assert.equal(leerVistas(l, "2026-12-20"), 2);
  assert.deepEqual(novedadesParaMostrar(l, leerVistas(l, "2026-12-21")), [{ fecha: "2026-12-21", puntos: ["d", "c"] }]);
  assert.equal(leerVistas(l, "5"), 5);
  assert.equal(leerVistas(l, null), null);
});

test("el aviso sale si hay algo sin ver", () => {
  assert.equal(hayNovedadSinVer(l, null), true);
  assert.equal(hayNovedadSinVer(l, totalDePuntos(l)), false);
  assert.equal(hayNovedadSinVer([], null), false);
});

test("la lista real va del día más nuevo al más viejo, sin días repetidos", () => {
  const fechas = NOVEDADES.map((n) => n.fecha);
  assert.deepEqual(fechas, [...new Set(fechas)].sort().reverse());
});
