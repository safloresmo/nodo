import assert from "node:assert/strict";
import { test } from "node:test";
import { aniosEntre, esDia, esMes, fraseDePortada, haceAnios, limitesDeMes } from "../src/calculos.ts";

test("los meses y los días se validan: el 30 de febrero y un mes 13 no existen", () => {
  assert.ok(esMes("2026-12") && !esMes("2026-13") && !esMes("2026-1") && !esMes("1800-01"));
  assert.ok(esDia("2028-02-29") && !esDia("2027-02-29") && !esDia("2026-02-30") && !esDia("1800-01-01"));
});

test("los límites de un mes incluyen los bisiestos", () => {
  assert.deepEqual(limitesDeMes("2026-12"), { desde: "2026-12-01", hasta: "2026-12-31", dias: 31 });
  assert.deepEqual(limitesDeMes("2028-02"), { desde: "2028-02-01", hasta: "2028-02-29", dias: 29 });
  assert.equal(limitesDeMes("2027-02").dias, 28);
});

test("«hace N años» y la frase de la portada no reprochan nada", () => {
  assert.equal(haceAnios(1), "Hace 1 año");
  assert.equal(haceAnios(3), "Hace 3 años");
  assert.equal(aniosEntre("2023-12-22", "2026-12-22"), 3);
  assert.equal(fraseDePortada(0, 0), "Una línea al día, cuando quieras");
  assert.equal(fraseDePortada(1, 0), "Llevas 1 día escrito");
  assert.equal(fraseDePortada(40, 0), "Llevas 40 días escritos");
  assert.equal(fraseDePortada(40, 1), "Un día como hoy escribiste algo");
  assert.equal(fraseDePortada(40, 3), "Un día como hoy escribiste algo en 3 años");
});
