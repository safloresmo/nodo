import assert from "node:assert/strict";
import { test } from "node:test";
import { cargosDelMes, mesMas, semanasDelMes } from "../src/lib/calendario-mes.ts";

test("mesMas cruza el año hacia los dos lados", () => {
  assert.equal(mesMas("2026-12", 1), "2027-01");
  assert.equal(mesMas("2026-01", -1), "2025-12");
  assert.equal(mesMas("2026-12", 11), "2027-11");
});

test("los cargos del mes salen por día: mensual, anual, día 31 en mes corto y semanal repetido", () => {
  // las fechas ya vienen de la cadencia del servidor: el 31 cae el 28 de febrero y el anual solo en marzo
  const mensual = { n: "Gym", fechas: ["2026-12-31", "2027-01-31", "2027-02-28"] };
  const anual = { n: "Dominio", fechas: ["2027-03-10"] };
  const semanal = { n: "Cafe", fechas: ["2027-02-05", "2027-02-12", "2027-02-19", "2027-02-26", "2027-03-05"] };
  const feb = cargosDelMes([mensual, anual, semanal], "2027-02");
  assert.deepEqual(feb.map((x) => [x.fecha, x.cargo.n]), [["2027-02-05", "Cafe"], ["2027-02-12", "Cafe"], ["2027-02-19", "Cafe"], ["2027-02-26", "Cafe"], ["2027-02-28", "Gym"]]);
  assert.deepEqual(cargosDelMes([mensual, anual], "2027-03").map((x) => x.cargo.n), ["Dominio"]);
  assert.deepEqual(cargosDelMes([mensual, anual], "2027-01").map((x) => x.fecha), ["2027-01-31"]);
});

test("las semanas empiezan en lunes y se completan con días de los meses vecinos", () => {
  const dic = semanasDelMes("2026-12");
  assert.equal(dic.length, 5);
  assert.equal(dic[0]![0]!.fecha, "2026-11-30");
  assert.equal(dic[0]![0]!.delMes, false);
  assert.equal(dic[0]![1]!.fecha, "2026-12-01");
  assert.equal(dic[4]![6]!.fecha, "2027-01-03");
  assert.ok(dic.every((s) => s.length === 7));
  // febrero de 2027 empieza en lunes y tiene 28 días: cuatro semanas justas
  assert.equal(semanasDelMes("2027-02").length, 4);
});
