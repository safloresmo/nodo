import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError, type Schema, type Snapshot, planChange, planUndo } from "../src/index.ts";

const schema: Schema = {
  campos: {
    concepto: { tipo: "texto", requerido: true },
    monto: { tipo: "dinero", requerido: true, moneda_en: "moneda" },
    moneda: { tipo: "texto", opciones: ["MXN", "USD"], requerido: true },
    fecha: { tipo: "fecha" },
  },
};
const actual: Snapshot = { data: { concepto: "Tacos", monto: 12000, moneda: "MXN", fecha: null }, version: 3, archived: false };
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;

test("crear convierte pesos a centavos y empieza en la versión 1", () => {
  const plan = planChange(schema, null, { kind: "create", data: { concepto: "Tacos", monto: "$120.50", moneda: "MXN" } }, "cena", "pesos");
  assert.deepEqual(plan.after, { data: { concepto: "Tacos", monto: 12050, moneda: "MXN", fecha: null }, version: 1, archived: false });
  assert.equal(plan.before, null);
});

test("sin motivo, o con un motivo en blanco, no se planea nada", () => {
  for (const motivo of ["", "   ", undefined, null, 7]) {
    assert.throws(() => planChange(schema, null, { kind: "create", data: { concepto: "x", monto: 1, moneda: "MXN" } }, motivo, "centavos"), falla("invalido"));
  }
});

test("un dinero sin unidad se rechaza al crear", () => {
  assert.throws(() => planChange(schema, null, { kind: "create", data: { concepto: "x", monto: 120, moneda: "MXN" } }, "prueba"), falla("invalido"));
});

test("cambiar con una versión vieja es conflicto y dice la versión actual", () => {
  assert.throws(
    () => planChange(schema, actual, { kind: "update", patch: { concepto: "Tortas" }, version: 2 }, "corrijo"),
    (e) => e instanceof DomainError && e.code === "conflicto" && (e.detail as { version: number }).version === 3,
  );
});

test("cambiar solo un campo conserva los demás y sube la versión", () => {
  const plan = planChange(schema, actual, { kind: "update", patch: { concepto: "Tortas" }, version: 3 }, "corrijo");
  assert.deepEqual(plan.after, { data: { ...actual.data, concepto: "Tortas" }, version: 4, archived: false });
  assert.deepEqual(plan.before, actual);
});

test("cambiar un dinero en pesos no exige reenviar la moneda ni toca los centavos ya guardados", () => {
  const plan = planChange(schema, actual, { kind: "update", patch: { monto: 99.9 }, version: 3 }, "era menos", "pesos");
  assert.equal(plan.after.data.monto, 9990);
  assert.equal(plan.after.data.moneda, "MXN");
});

test("un parche no puede vaciar un campo requerido ni traer campos que no existen", () => {
  assert.throws(() => planChange(schema, actual, { kind: "update", patch: { concepto: null }, version: 3 }, "borro"), falla("invalido"));
  assert.throws(() => planChange(schema, actual, { kind: "update", patch: { inventado: 1 }, version: 3 }, "cuelo"), falla("invalido"));
  assert.throws(() => planChange(schema, actual, { kind: "update", patch: {}, version: 3 }, "nada"), falla("invalido"));
});

test("archivar y restaurar se alternan; lo archivado no se cambia", () => {
  const archivado = planChange(schema, actual, { kind: "archive", version: 3 }, "ya no").after;
  assert.equal(archivado.archived, true);
  assert.throws(() => planChange(schema, archivado, { kind: "archive", version: 4 }, "otra vez"), falla("invalido"));
  assert.throws(() => planChange(schema, archivado, { kind: "update", patch: { concepto: "x" }, version: 4 }, "cambio"), falla("invalido"));
  assert.equal(planChange(schema, archivado, { kind: "restore", version: 4 }, "sí va").after.archived, false);
  assert.throws(() => planChange(schema, actual, { kind: "restore", version: 3 }, "no hace falta"), falla("invalido"));
});

test("lo que no existe no se cambia", () => {
  assert.throws(() => planChange(schema, null, { kind: "archive", version: 1 }, "fantasma"), falla("no_existe"));
});

test("deshacer un cambio devuelve los datos de antes con una versión nueva", () => {
  const cambio = planChange(schema, actual, { kind: "update", patch: { concepto: "Tortas" }, version: 3 }, "corrijo");
  const vuelta = planUndo(cambio, cambio.after, "me equivoqué");
  assert.deepEqual(vuelta.after, { ...actual, version: 5 });
  assert.equal(vuelta.action, "undo");
});

test("deshacer un alta archiva el registro, no lo borra", () => {
  const alta = planChange(schema, null, { kind: "create", data: { concepto: "x", monto: 1, moneda: "MXN" } }, "alta", "centavos");
  const vuelta = planUndo(alta, alta.after, "no era");
  assert.equal(vuelta.after.archived, true);
  assert.deepEqual(vuelta.after.data, alta.after.data);
});

test("deshacer algo que otro cambio ya pisó es conflicto", () => {
  const primero = planChange(schema, actual, { kind: "update", patch: { concepto: "Tortas" }, version: 3 }, "uno");
  const segundo = planChange(schema, primero.after, { kind: "update", patch: { concepto: "Pozole" }, version: 4 }, "dos");
  assert.throws(() => planUndo(primero, segundo.after, "deshago el primero"), falla("conflicto"));
  assert.throws(() => planUndo(primero, primero.after, "  "), falla("invalido"));
});
