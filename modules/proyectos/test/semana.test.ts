import assert from "node:assert/strict";
import { test } from "node:test";
import { semanaDeProyectos } from "../src/semana.ts";

const HOY = "2026-12-21"; // la semana es del 15 al 21; la anterior, del 8 al 14
const t = (hecha: boolean, hecha_el: string | null) => ({ hecha, hecha_el });

test("tareas terminadas de la semana contra la anterior", () => {
  assert.deepEqual(semanaDeProyectos([t(true, "2026-12-15"), t(true, "2026-12-21"), t(true, "2026-12-10"), t(false, "2026-12-16"), t(true, null)], HOY), [{ texto: "Tareas terminadas", valor: "2", nota: "1 más que la semana anterior" }]);
});

test("sin tareas terminadas esta semana no hay renglón", () => {
  assert.deepEqual(semanaDeProyectos([t(true, "2026-12-01")], HOY), []);
  assert.deepEqual(semanaDeProyectos([t(true, "2026-12-16")], HOY), [{ texto: "Tareas terminadas", valor: "1" }]);
});
