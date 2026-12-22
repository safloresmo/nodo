import assert from "node:assert/strict";
import { test } from "node:test";
import { aparte, finanzasQueContiene, impuestosDe, ordenCompleto } from "../src/marco/dentro-de-finanzas.ts";

const a = (area: string, modulo: string, espacio_id = "e1") => ({ area, modulo, espacio_id });
const fin = a("f1", "finanzas");
const imp = a("i1", "impuestos");
const casa = a("c1", "casa");

test("Impuestos se contiene en la Finanzas de su espacio", () => {
  const todas = [casa, imp, fin];
  assert.equal(finanzasQueContiene(todas, imp)?.area, "f1");
  assert.deepEqual(aparte(todas).map((x) => x.area), ["c1", "f1"]);
  assert.deepEqual(impuestosDe(todas, fin).map((x) => x.area), ["i1"]);
});

test("sin Finanzas visible, Impuestos sigue como área", () => {
  assert.equal(finanzasQueContiene([casa, imp], imp), undefined);
  assert.deepEqual(aparte([casa, imp]).map((x) => x.area), ["c1", "i1"]);
});

test("una Finanzas de otro espacio no la contiene", () => {
  const otra = a("f2", "finanzas", "e2");
  assert.equal(finanzasQueContiene([imp, otra], imp), undefined);
  assert.deepEqual(aparte([imp, otra]).map((x) => x.area), ["i1", "f2"]);
  assert.deepEqual(impuestosDe([imp, otra], otra), []);
});

test("con dos Finanzas en el espacio la primera del orden la contiene", () => {
  const f2 = a("f2", "finanzas");
  const todas = [f2, imp, fin];
  assert.equal(finanzasQueContiene(todas, imp)?.area, "f2");
  assert.deepEqual(impuestosDe(todas, f2).map((x) => x.area), ["i1"]);
  assert.deepEqual(impuestosDe(todas, fin), []);
});

test("el orden guardado incluye a Impuestos en su lugar", () => {
  const todas = [casa, imp, fin, a("s1", "salud")];
  assert.deepEqual(ordenCompleto(todas, ["s1", "f1", "c1"]), ["s1", "i1", "f1", "c1"]);
  assert.deepEqual(ordenCompleto(todas, ["c1", "f1", "s1"]), ["c1", "i1", "f1", "s1"]);
});

test("el orden completo no pierde áreas que faltan en lo que se mandó ni inventa otras", () => {
  const todas = [casa, imp, fin];
  assert.deepEqual(ordenCompleto(todas, ["f1"]), ["f1", "i1", "c1"]);
  assert.deepEqual(ordenCompleto([imp, a("c2", "casa")], ["c2", "i1"]), ["c2", "i1"]);
});
