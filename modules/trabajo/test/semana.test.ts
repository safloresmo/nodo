import assert from "node:assert/strict";
import { test } from "node:test";
import { semanaDeTrabajo } from "../src/semana.ts";

const HOY = "2026-12-21"; // la semana es del 15 al 21; la anterior, del 8 al 14
const AHORA = Date.parse("2026-12-21T18:00:00Z");
const turno = (fecha: string, horas: number, estado = "Trabajado", descanso = 0) => {
  const entrada = `${fecha}T14:00:00.000Z`;
  return { id: fecha + estado, version: 1, d: { id: fecha + estado, empleo: "e", fecha, entrada, salida: new Date(Date.parse(entrada) + horas * 3_600_000).toISOString(), descanso_min: descanso, estado, propinas: 0, bono: 0 } } as never;
};

test("horas y turnos trabajados de la semana, contra la anterior, sin contar lo programado ni lo cancelado", () => {
  const r = semanaDeTrabajo([turno("2026-12-16", 8, "Trabajado", 30), turno("2026-12-17", 4), turno("2026-12-18", 8, "Programado"), turno("2026-12-19", 8, "Cancelado"), turno("2026-12-10", 8)], AHORA, HOY);
  assert.deepEqual(r, [
    { texto: "Horas trabajadas", valor: "11 h 30 min", nota: "3 h 30 min más que la semana anterior" },
    { texto: "Turnos", valor: "2", nota: "1 más que la semana anterior" },
  ]);
});

test("sin turnos trabajados esta semana no hay renglones", () => {
  assert.deepEqual(semanaDeTrabajo([], AHORA, HOY), []);
  assert.deepEqual(semanaDeTrabajo([turno("2026-12-10", 8)], AHORA, HOY), []);
  assert.deepEqual(semanaDeTrabajo([turno("2026-12-16", 8)], AHORA, HOY), [{ texto: "Horas trabajadas", valor: "8 h" }, { texto: "Turnos", valor: "1" }]);
});
