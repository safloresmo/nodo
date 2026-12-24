import assert from "node:assert/strict";
import { test } from "node:test";
import { CUARTOS_DE_FABRICA, type CuartoActual, agruparPorCuarto, hayVariosCuartos, planear, sugerirTipo } from "../src/cuartos.ts";

const q = (tarea: string, cuarto: string | null, urgencia: number | null) => ({ tarea, cuarto, urgencia });

test("por cuarto: primero el cuarto con lo más urgente y dentro de cada uno lo más urgente", () => {
  const grupos = agruparPorCuarto([q("Trastes", "Cocina", 0.4), q("Baño", "Baño", 1.6), q("Refri", "Cocina", 1.1), q("Plantas", "Patio", 0.2), q("Basura", null, 5), q("Sábanas", "Recámara", 1.1)]);
  assert.deepEqual(grupos.map((g) => [g.cuarto, g.items.map((i) => i.tarea)]), [["Baño", ["Baño"]], ["Cocina", ["Refri", "Trastes"]], ["Recámara", ["Sábanas"]], ["Patio", ["Plantas"]], [null, ["Basura"]]]);
});

test("sin urgencia queda al final de su cuarto y un empate sigue el orden de la lista de cuartos", () => {
  const grupos = agruparPorCuarto([q("a", "Sala", null), q("b", "Sala", 0.5), q("c", "Cocina", null)]);
  assert.deepEqual(grupos.map((g) => [g.cuarto, g.items.map((i) => i.tarea)]), [["Sala", ["b", "a"]], ["Cocina", ["c"]]]);
});

test("el selector solo aparece con dos cuartos o más", () => {
  assert.equal(hayVariosCuartos([q("a", "Sala", 1), q("b", "Sala", 1), q("c", null, 1)]), false);
  assert.equal(hayVariosCuartos([q("a", "Sala", 1), q("b", "Baño", 1)]), true);
});

const deFabrica: CuartoActual[] = CUARTOS_DE_FABRICA.map((c, i) => ({ ...c, id: null, version: 0, orden: i }));
const ok = (r: ReturnType<typeof planear>) => {
  assert.ok(!("error" in r), "error" in r ? r.error : "");
  return r;
};

test("el dibujo se sugiere por el nombre, no por la lista fija", () => {
  assert.equal(sugerirTipo("Recámara 2"), "recamara");
  assert.equal(sugerirTipo("Cuarto de lavado"), "lavado");
  assert.equal(sugerirTipo("Sala-comedor"), "sala_comedor");
  assert.equal(sugerirTipo("BAÑO de visitas"), "bano");
  assert.equal(sugerirTipo("Estudio"), "estudio");
  assert.equal(sugerirTipo("Bodeguita"), "otro");
});

test("definir la lista de siempre por primera vez: renombrar arrastra lo guardado, lo quitado pasa a donde se dice y Toda la casa y Otro quedan", () => {
  const usos = new Map([["Comedor", 2], ["Recámara", 3]]);
  const plan = ok(planear(deFabrica, [{ nombre: "Recámara 1", antes: "Recámara" }, { nombre: "Recámara 2" }, { nombre: "Baño" }, { nombre: "Lavado", antes: "Lavandería" }, { nombre: "Cocina" }, { nombre: "Sala-comedor", antes: "Sala" }], { comedor: "sala-comedor", Patio: "Otro" }, usos));
  assert.deepEqual(plan.lista.map((c) => [c.nombre, c.tipo]), [["Recámara 1", "recamara"], ["Recámara 2", "recamara"], ["Baño", "bano"], ["Lavado", "lavado"], ["Cocina", "cocina"], ["Sala-comedor", "sala_comedor"], ["Toda la casa", "otro"], ["Otro", "otro"]]);
  assert.deepEqual([...plan.mover], [["Recámara", "Recámara 1"], ["Lavandería", "Lavado"], ["Sala", "Sala-comedor"], ["Comedor", "Sala-comedor"], ["Patio", "Otro"]]);
  assert.deepEqual(plan.quitados, ["Comedor", "Patio"]);
  assert.equal(plan.crear.length, 8);
});

test("quitar un cuarto con cosas sin decir a dónde pasan se rechaza y dice los que quedan; sin cosas se quita solo", () => {
  const r = planear(deFabrica, deFabrica.filter((c) => c.nombre !== "Patio").map((c) => ({ nombre: c.nombre })), {}, new Map([["Patio", 4]]));
  assert.ok("error" in r && /Patio.*4 cosas, quehaceres o plantas.*pasan_a/.test(r.error) && /Cocina/.test(r.error));
  ok(planear(deFabrica, deFabrica.filter((c) => c.nombre !== "Patio").map((c) => ({ nombre: c.nombre })), {}, new Map()));
});

test("sin repetidos aunque cambien mayúsculas o acentos, hasta 20 y nombres de hasta 40 letras", () => {
  const r = planear(deFabrica, [{ nombre: "Baño" }, { nombre: "BANO" }], {}, new Map());
  assert.ok("error" in r && /repetido/.test(r.error));
  const veinte = Array.from({ length: 19 }, (_, i) => ({ nombre: `Cuarto ${i + 1}` }));
  assert.ok(!("error" in planear(deFabrica, [...veinte.slice(0, 18), { nombre: "Toda la casa" }, { nombre: "Otro" }], {}, new Map())));
  const mas = planear(deFabrica, [...veinte, { nombre: "Otro" }], {}, new Map());
  assert.ok("error" in mas && /hasta 20/.test(mas.error));
  const largo = planear(deFabrica, [{ nombre: "x".repeat(41) }], {}, new Map());
  assert.ok("error" in largo && /40/.test(largo.error));
});

test("repetir la lista tal cual no cambia nada y renombrar un cuarto fijo se rechaza", () => {
  const ya: CuartoActual[] = deFabrica.map((c, i) => ({ ...c, id: `id${i}`, version: 1 }));
  const plan = ok(planear(ya, ya.map((c) => ({ nombre: c.nombre })), {}, new Map()));
  assert.deepEqual([plan.crear, plan.cambiar, plan.quitar, [...plan.mover]], [[], [], [], []]);
  const fijo = planear(ya, [{ nombre: "Casa entera", antes: "Toda la casa" }], {}, new Map());
  assert.ok("error" in fijo && /Toda la casa/.test(fijo.error));
  const falta = planear(ya, [{ nombre: "Nuevo", antes: "No existe" }], {}, new Map());
  assert.ok("error" in falta && /No existe/.test(falta.error));
});
