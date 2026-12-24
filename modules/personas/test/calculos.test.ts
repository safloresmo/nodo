import assert from "node:assert/strict";
import { test } from "node:test";
import { CIRCULOS, cadaDias, contacto, frasePlazo, proximoCumple } from "../src/calculos.ts";

test("cada círculo trae su ritmo y «sin ritmo» no tiene", () => {
  assert.deepEqual(CIRCULOS.map((c) => c.dias), [7, 30, 90, 182, null]);
  assert.equal(cadaDias(4), null);
  assert.equal(cadaDias(9), null);
});

test("la frase dice cuánto pasó sin juicio", () => {
  assert.equal(frasePlazo(0), "hoy");
  assert.equal(frasePlazo(1), "ayer");
  assert.equal(frasePlazo(9), "hace 9 días");
  assert.equal(frasePlazo(21), "hace 3 semanas");
  assert.equal(frasePlazo(95), "hace 3 meses");
  assert.equal(frasePlazo(400), "hace más de un año");
  assert.equal(frasePlazo(800), "hace 2 años");
});

test("toca cuando pasó el ritmo y queda olvidada al pasar el doble; sin ritmo nunca", () => {
  assert.deepEqual(contacto(1, "2026-12-01", "2026-01-01", "2026-12-23"), { dias: 22, toca: false, olvidada: false, frase: "Hablaron hace 3 semanas" });
  const toca = contacto(1, "2026-11-20", "2026-01-01", "2026-12-23");
  assert.equal(toca.toca, true);
  assert.equal(toca.olvidada, false);
  assert.equal(contacto(1, "2026-10-01", "2026-01-01", "2026-12-23").olvidada, true);
  const sin = contacto(4, null, "2020-01-01", "2026-12-23");
  assert.deepEqual([sin.toca, sin.olvidada, sin.frase], [false, false, "Aún no anotas que hablaron"]);
});

test("sin charlas se cuenta desde que se añadió, y recién añadida nunca toca", () => {
  const nueva = contacto(0, null, "2026-12-23", "2026-12-23");
  assert.deepEqual([nueva.dias, nueva.toca, nueva.frase], [0, false, "La añadiste hoy"]);
  assert.equal(contacto(0, null, "2026-11-01", "2026-12-23").toca, true);
  // una fecha de charla futura no da días negativos
  assert.equal(contacto(0, "2027-01-01", "2026-01-01", "2026-12-23").dias, 0);
});

test("el cumpleaños dice la edad solo si se sabe el año, y el 29 de febrero se celebra el 28 si no es bisiesto", () => {
  assert.equal(proximoCumple(null, null, null, "2026-12-23"), null);
  const c = proximoCumple(12, 25, 1990, "2026-12-23")!;
  assert.deepEqual([c.proxima, c.dias, c.texto], ["2026-12-25", 2, "cumple 36"]);
  assert.equal(proximoCumple(12, 25, null, "2026-12-23")!.texto, "cumpleaños");
  assert.equal(proximoCumple(2, 29, 2000, "2027-01-10")!.proxima, "2027-02-28");
  assert.equal(proximoCumple(12, 23, 2000, "2026-12-23")!.dias, 0);
});
