import assert from "node:assert/strict";
import { test } from "node:test";
import { avanceDeVigencia, cuantoFalta, diasEntre, etapasDeAviso, frasePlazo, limpiarLista, listaDeFabrica, normalizarDigitos, renovar, validarRenovacion } from "../src/index.ts";

test("cuánto falta se dice en días, meses o años", () => {
  assert.deepEqual([-3, 0, 1, 19, 99, 100, 241, 729, 730, 1500].map(cuantoFalta), ["Vencido", "Hoy", "Mañana", "19 días", "99 días", "3 meses", "8 meses", "24 meses", "2 años", "4 años"]);
  assert.equal(diasEntre("2026-12-22", "2027-01-10"), 19);
  assert.equal(diasEntre("2027-01-10", "2026-12-22"), -19);
});

test("el aviso no revela nada del documento", () => {
  assert.deepEqual([45, 1, 0, -1, -4].map(frasePlazo), ["vence en 45 días", "vence mañana", "vence hoy", "venció ayer", "venció hace 4 días"]);
});

test("etapas: la elegida, 7 días antes si la primera es más temprana, y el mismo día", () => {
  assert.deepEqual(etapasDeAviso("2027-01-10", 30), [
    { etapa: "primero", antes: 30, fecha: "2026-12-11" },
    { etapa: "segundo", antes: 7, fecha: "2027-01-03" },
    { etapa: "dia", antes: 0, fecha: "2027-01-10" },
  ]);
  assert.deepEqual(etapasDeAviso("2027-01-10", 7).map((e) => e.etapa), ["primero", "dia"], "sin segundo aviso encimado");
  assert.deepEqual(etapasDeAviso("2027-03-01", 3).map((e) => e.fecha), ["2027-02-26", "2027-03-01"]);
});

test("solo se guardan los últimos dígitos: hasta 4, nunca el número completo", () => {
  assert.deepEqual(normalizarDigitos(" 20 40 "), { ok: true, digitos: "2040" });
  assert.deepEqual(normalizarDigitos(""), { ok: true, digitos: null });
  assert.deepEqual(normalizarDigitos(null), { ok: true, digitos: null });
  assert.equal(normalizarDigitos("1234567890").ok, false);
  assert.equal(normalizarDigitos("12345").ok, false);
  assert.equal(normalizarDigitos("12-3").ok, false);
});

test("avance de la vigencia", () => {
  assert.equal(avanceDeVigencia("2024-01-10", "2027-01-10", "2026-12-22"), 98);
  assert.equal(avanceDeVigencia(null, "2027-01-10", "2026-12-22"), null);
  assert.equal(avanceDeVigencia("2024-01-10", "2027-01-10", "2030-01-01"), 100);
});

test("renovar guarda la fecha anterior, reinicia la lista y exige una fecha futura y posterior", () => {
  assert.equal(validarRenovacion("2027-01-10", "2027-01-10", "2026-12-22"), "la fecha nueva debe ser posterior a la anterior");
  assert.equal(validarRenovacion("2026-12-01", "2026-12-20", "2026-12-22"), "la fecha nueva debe ser de mañana en adelante");
  assert.equal(validarRenovacion("2027-01-10", "2027-02-30", "2026-12-22"), "la fecha nueva no existe");
  assert.equal(validarRenovacion("2027-01-10", "2030-01-10", "2026-12-22"), null);
  const antes = { vence: "2027-01-10", checklist: listaDeFabrica("licencia").map((p) => ({ ...p, hecho: true })), history: [{ vencia: "2021-01-10", renovado: "2020-12-30" }] };
  const r = renovar(antes, "2030-01-10", "2026-12-22");
  assert.equal(r.vence, "2030-01-10");
  assert.equal(r.expedido, "2026-12-22");
  assert.deepEqual(r.history, [{ vencia: "2021-01-10", renovado: "2020-12-30" }, { vencia: "2027-01-10", renovado: "2026-12-22" }]);
  assert.ok(r.checklist.length === 4 && r.checklist.every((p) => !p.hecho));
  assert.ok(antes.checklist.every((p) => p.hecho), "no cambia lo que recibió");
  const largo = renovar({ ...antes, history: Array.from({ length: 30 }, () => ({ vencia: "2000-01-01", renovado: "2000-01-01" })) }, "2030-01-10", "2026-12-22");
  assert.equal(largo.history.length, 30);
});

test("limpiar la lista: ids únicos, sin pasos vacíos y con tope", () => {
  let n = 0;
  const nuevo = () => `n${++n}`;
  assert.deepEqual(limpiarLista([{ id: "a", texto: " Sacar cita ", detalle: " " }, { id: "a", texto: "Pagar", hecho: true }, { texto: "Llevar copia", detalle: "Dos" }], nuevo), [
    { id: "a", texto: "Sacar cita", detalle: null, hecho: false },
    { id: "n1", texto: "Pagar", detalle: null, hecho: true },
    { id: "n2", texto: "Llevar copia", detalle: "Dos", hecho: false },
  ]);
  assert.throws(() => limpiarLista([{ texto: "  " }], nuevo));
  assert.throws(() => limpiarLista(Array.from({ length: 13 }, () => ({ texto: "x" })), nuevo));
});
