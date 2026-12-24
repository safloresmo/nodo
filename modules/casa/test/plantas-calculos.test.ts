import assert from "node:assert/strict";
import { test } from "node:test";
import { ajustarIntervalo, cuandoToca, fraseDeAjuste, frase, haceDias, postura, proximoRiego, tocaHasta } from "../src/plantas-calculos.ts";

test("la tierra ajusta el siguiente riego: seca acorta, húmeda alarga, bien deja igual, siempre dentro de 1 a 90", () => {
  assert.equal(ajustarIntervalo(10, "seca"), 8);
  assert.equal(ajustarIntervalo(10, "humeda"), 13);
  assert.equal(ajustarIntervalo(10, "bien"), 10);
  assert.equal(ajustarIntervalo(3, "seca"), 2);
  assert.equal(ajustarIntervalo(1, "seca"), 1);
  assert.equal(ajustarIntervalo(2, "humeda"), 3);
  assert.equal(ajustarIntervalo(90, "humeda"), 90);
});

test("la postura sigue al atraso: erguida a tiempo, cansada si se pasa un poco, caída si se pasa mucho", () => {
  const p = { cada_dias: 7, ultimo_riego: "2026-12-01", proximo_riego: "2026-12-08" };
  assert.equal(postura(p, "2026-12-08").postura, "erguida");
  assert.equal(postura(p, "2026-12-10").postura, "cansada");
  assert.equal(postura(p, "2026-12-13").postura, "caida");
  assert.equal(postura({ cada_dias: 7, ultimo_riego: null, proximo_riego: null }, "2026-12-13").postura, "erguida");
  assert.equal(postura(p, "2026-12-10").dias_sin_agua, 9);
});

test("cuándo toca y cómo se dice", () => {
  assert.deepEqual(cuandoToca("2026-12-23", "2026-12-23"), { estado: "hoy", dias: 0 });
  assert.equal(cuandoToca("2026-12-22", "2026-12-23").estado, "atrasada");
  assert.equal(cuandoToca("2026-12-25", "2026-12-23").estado, "pronto");
  assert.equal(cuandoToca("2026-12-30", "2026-12-23").estado, "despues");
  assert.equal(frase("2026-12-24", "2026-12-23"), "Toca mañana");
  assert.equal(frase("2026-12-20", "2026-12-23"), "Tocaba hace 3 días");
  assert.equal(frase(null, "2026-12-23"), "Sin riego anotado");
  assert.equal(proximoRiego("2026-12-23", 5), "2026-12-28");
  assert.equal(fraseDeAjuste(7, 5), "Ahora se riega cada 5 días (antes cada 7)");
  assert.equal(fraseDeAjuste(7, 7), "Seguirá regándose cada 7 días");
});

test("«Voy a salir»: lo que toca hasta volver y cuántos riegos caen en el viaje", () => {
  const plantas = [
    { nombre: "Pothos", cada_dias: 3, ultimo_riego: "2026-12-20", proximo_riego: "2026-12-23" },
    { nombre: "Cactus", cada_dias: 21, ultimo_riego: "2026-12-10", proximo_riego: "2027-01-01" },
    { nombre: "Albahaca", cada_dias: 2, ultimo_riego: "2026-12-21", proximo_riego: "2026-12-22" },
  ];
  const sale = tocaHasta(plantas, "2026-12-30");
  assert.deepEqual(sale.map((p) => [p.nombre, p.riegos]), [["Albahaca", 5], ["Pothos", 3]]);
  assert.equal(haceDias([{ tipo: "abono", fecha: "2026-12-01" }, { tipo: "abono", fecha: "2026-12-10" }, { tipo: "riego", fecha: "2026-12-20" }], "abono", "2026-12-23"), 13);
  assert.equal(haceDias([], "abono", "2026-12-23"), null);
});
