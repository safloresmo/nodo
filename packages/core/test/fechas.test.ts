import assert from "node:assert/strict";
import { test } from "node:test";
import { diasEntre, diasEntreFechas, sumaDias, sumarDias } from "../src/index.ts";

// Una sola cuenta de días para todo el sistema: diasEntre(desde, hasta) es positivo cuando `hasta` es posterior.
test("diasEntre cuenta de `desde` a `hasta`: lo que falta es positivo y lo que ya pasó, negativo", () => {
  assert.equal(diasEntre("2026-12-20", "2026-12-23"), 3, "«en 3 días»");
  assert.equal(diasEntre("2026-12-23", "2026-12-20"), -3, "«hace 3 días»");
  assert.equal(diasEntre("2026-12-23", "2026-12-23"), 0);
  assert.equal(diasEntre("2026-12-31", "2027-01-01"), 1, "cruza el año");
  assert.equal(diasEntre("2028-02-28", "2028-03-01"), 2, "febrero bisiesto");
  assert.equal(diasEntre("2026-03-07", "2026-03-09"), 2, "un cambio de horario no mueve el conteo");
});

test("sumarDias suma y resta días de calendario, y los nombres viejos son los mismos", () => {
  assert.equal(sumarDias("2026-12-30", 3), "2027-01-02");
  assert.equal(sumarDias("2027-03-01", -1), "2027-02-28");
  assert.equal(sumarDias("2028-02-28", 1), "2028-02-29");
  assert.equal(sumaDias, sumarDias);
  assert.equal(diasEntreFechas, diasEntre);
});
