import assert from "node:assert/strict";
import { test } from "node:test";
import { nombresDeYo, planDeGastos, quehacerDeYo, repartoYo, resolverNombres } from "../src/desdeyo.ts";

// Las reglas de «yo» (public/casa.js) sobre datos inventados, a mano.

const miembros = [{ nombre: "ana" }, { nombre: "beto" }];
const g = (extra: object = {}) => ({ id: "g", version: 1, concepto: "x", monto: 90000, pago: "ana", fecha: "2026-12-01", moneda: null, ...extra });

test("repartoYo: sin «entre» ni «partes», iguales entre quienes vivían ahí ese día", () => {
  assert.deepEqual(repartoYo(g(), miembros), [["ana", 45000], ["beto", 45000]]);
  // carla entró el 10 de diciembre: un gasto del día 1 no es suyo, uno del día 12 sí
  const tres = [...miembros, { nombre: "carla", desde: "2026-12-10" }];
  assert.deepEqual(repartoYo(g(), tres).map(([n]) => n), ["ana", "beto"]);
  assert.deepEqual(repartoYo(g({ fecha: "2026-12-12", monto: 30000 }), tres), [["ana", 10000], ["beto", 10000], ["carla", 10000]]);
  // quien se fue el 5 no entra al del 8
  assert.deepEqual(repartoYo(g({ fecha: "2026-12-08" }), [{ nombre: "ana" }, { nombre: "beto", hasta: "2026-12-05" }]), [["ana", 90000]]);
});

test("repartoYo: por partes, por «entre» con la parte de cada miembro y el centavo para quien pagó", () => {
  assert.deepEqual(repartoYo(g({ monto: 30000, pago: "beto", partes: ["ana:2", "beto:1"] }), miembros), [["ana", 20000], ["beto", 10000]]);
  // 100.01 entre tres, paga beto: 3333 + 3335 + 3333
  assert.deepEqual(repartoYo(g({ monto: 10001, pago: "beto", entre: ["ana", "beto", "carla"] }), miembros), [["ana", 3333], ["beto", 3335], ["carla", 3333]]);
  // con partes en los miembros: ana 2 y beto 1
  assert.deepEqual(repartoYo(g({ monto: 30000, entre: ["ana", "beto"] }), [{ nombre: "ana", parte: 2 }, { nombre: "beto", parte: 1 }]), [["ana", 20000], ["beto", 10000]]);
});

test("repartoYo: un ticket con renglones reparte cada uno aparte y suma el total", () => {
  // Leche 45.50 solo de ana; Pan 10.00 entre todos: ana 4550 + 500, beto 500
  assert.deepEqual(repartoYo(g({ monto: 5550, renglones: ["Leche:45.50:ana", "Pan:10.00:todos"] }), miembros), [["ana", 5050], ["beto", 500]]);
  // si los renglones no suman el total, se ignoran
  assert.deepEqual(repartoYo(g({ monto: 5000, renglones: ["Leche:45.50:ana"] }), miembros), [["ana", 2500], ["beto", 2500]]);
});

test("nombres: los de «yo» se vuelven personas del área por nombre, usuario, nombre para mostrar o el mapa dicho", () => {
  const personas = [{ id: "u1", nombre: "Ana López", usuario: "ana" }, { id: "u2", nombre: "Beto", usuario: "beto_k" }];
  const nombres = nombresDeYo([g({ a: "mamá" }), g({ pago: "papá", tipo: "pago", a: "ana" })], [], [{ nombre: "ana", mostrar: "Ana López" }]);
  assert.deepEqual(nombres.sort(), ["ana", "mamá", "papá"]);
  const r = resolverNombres(["ana", "mamá", "papá"], personas, { papá: "Beto" }, [{ nombre: "ana", mostrar: "Ana López" }]);
  assert.deepEqual([...r.ids], [["ana", "u1"], ["papá", "u2"]]);
  assert.deepEqual(r.sin, ["mamá"]);
});

test("planDeGastos: un pago entre personas es una liquidación; lo que no se puede pasar se dice", () => {
  const ids = new Map([["ana", "u1"], ["beto", "u2"]]);
  const plan = planDeGastos([g(), g({ id: "p", tipo: "pago", pago: "beto", a: "ana", monto: 10000 }), g({ id: "m", monto: 0 }), g({ id: "d", moneda: "CHF" }), g({ id: "s", tipo: "pago", pago: "beto", a: null })], miembros, ids, "2026-12-14");
  assert.deepEqual(plan.gastos.map((x) => [x.id, x.pago, x.partes.map((p) => p.monto), x.moneda]), [["g", "u1", [45000, 45000], "MXN"]]);
  assert.deepEqual(plan.liquidaciones.map((l) => [l.gasto, l.de, l.a, l.monto]), [["p", "u2", "u1", 10000]]);
  assert.deepEqual(plan.omitidos.map((o) => [o.gasto, o.motivo]), [["m", "monto"], ["d", "moneda"], ["s", "pago_sin_destino"]]);
});

test("quehacerDeYo: cada «cada» días desde la última vez, sigue quien va después de quien lo hizo", () => {
  const ids = new Map([["ana", "u1"], ["beto", "u2"]]);
  assert.deepEqual(quehacerDeYo({ id: "q", version: 1, tarea: "Trastes", cada: 2, ultima: "2026-12-13", hecho_por: "ana", personas: ["ana", "beto"] }, ids, "2026-12-14"), {
    cada_dias: 2, rotacion: ["u1", "u2"], responsable_id: "u2", ultima_vez: "2026-12-13", ultimo_por: "u1", proxima: "2026-12-15", pausada: false,
  });
  // nunca se ha hecho: vence hoy y empieza el primero
  const nuevo = quehacerDeYo({ id: "q", version: 1, tarea: "Trastes", cada: 7, personas: ["beto", "ana"] }, ids, "2026-12-14")!;
  assert.deepEqual([nuevo.proxima, nuevo.responsable_id], ["2026-12-14", "u2"]);
  assert.equal(quehacerDeYo({ id: "q", version: 1, tarea: "Nada" }, ids, "2026-12-14"), null);
});
