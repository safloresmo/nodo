import assert from "node:assert/strict";
import { test } from "node:test";
import { cruzarConDespensa, fraseCaduca, nombresEnCasa, ordenarPorLoQueTengo } from "../src/recetario/despensa.ts";

const despensa = {
  falta: [{ registro: "d3" }],
  todos: [
    { registro: "d1", producto: "Leche", cantidad: 1 },
    { registro: "d2", producto: "Huevos", cantidad: 6 },
    { registro: "d3", producto: "Arroz", cantidad: 1 },
    { registro: "d4", producto: "Crema", cantidad: 1 },
    { registro: "d5", producto: "Sal", cantidad: 0 },
  ],
  caduca: [
    { registro: "d1", producto: "Leche", caduca: "2026-12-24", dias: 3, nivel: "pronto" },
    { registro: "d4", producto: "Crema", caduca: "2026-12-19", dias: -2, nivel: "caducado" },
  ],
};

test("despensa: no cuenta lo que falta, lo agotado ni lo caducado; ignora acentos y mayúsculas", () => {
  assert.deepEqual([...nombresEnCasa(despensa)].sort(), ["huevos", "leche"]);
});

test("cruce: cuenta lo que ya tienes y señala lo que caduca pronto", () => {
  const c = cruzarConDespensa(["LECHE", "Huevos", "Harina", "Crema"], despensa);
  assert.deepEqual(c, { tienes: 2, total: 4, caduca: { producto: "Leche", dias: 3, fecha: "2026-12-24" } });
  assert.equal(cruzarConDespensa(["Huevos"], despensa).caduca, null);
});

test("cruce: lo que caduca en más de 7 días no se señala", () => {
  const lejos = { ...despensa, caduca: [{ registro: "d1", producto: "Leche", caduca: "2027-01-10", dias: 20, nivel: "pronto" }] };
  assert.equal(cruzarConDespensa(["Leche"], lejos).caduca, null);
});

test("orden: primero las que usan algo por caducar, luego la mayor proporción; las que no usan nada de casa quedan al final", () => {
  const r = (receta: string, ings: string[]) => ({ receta, cruce: cruzarConDespensa(ings, despensa) });
  const orden = ordenarPorLoQueTengo([r("a", ["Huevos", "Harina", "Sal", "Pan"]), r("b", ["Leche", "Harina", "Sal", "Pan", "Miel"]), r("c", ["Huevos"]), r("d", ["Harina"])]);
  assert.deepEqual(orden.map((x) => x.receta), ["b", "c", "a", "d"]);
});

test("frase: hoy, mañana o el día de la semana", () => {
  assert.equal(fraseCaduca({ producto: "Leche", dias: 3, fecha: "2026-12-24" }), "Usa tu leche, caduca el jueves");
  assert.equal(fraseCaduca({ producto: "Leche", dias: 0, fecha: "2026-12-21" }), "Usa tu leche, caduca hoy");
  assert.equal(fraseCaduca({ producto: "Leche", dias: 1, fecha: "2026-12-22" }), "Usa tu leche, caduca mañana");
});

test("lo que está por acabarse cuenta para cocinar, pero no al comprar", () => {
  const d = { falta: [{ registro: "a" }], todos: [{ registro: "a", producto: "Leche", cantidad: 1 }], caduca: [] };
  assert.equal(nombresEnCasa(d).size, 0);
  assert.equal(cruzarConDespensa(["leche", "arroz"], d).tienes, 1);
});
