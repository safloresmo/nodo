import assert from "node:assert/strict";
import { test } from "node:test";
import { agruparPorCuarto, hayVariosCuartos } from "../src/cuartos.ts";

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
