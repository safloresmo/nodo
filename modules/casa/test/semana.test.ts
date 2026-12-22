import assert from "node:assert/strict";
import { test } from "node:test";
import { semanaDeCasa } from "../src/semana.ts";

const HOY = "2026-12-21"; // la semana es del 15 al 21; la anterior, del 8 al 14
const hecho = (fecha: string, persona = "ana") => ({ id: "h", version: 1, d: { quehacer: "q", persona, fecha, para: null } }) as never;
const compra = (cosa: string, comprado_el: string | null, precio: number | null) => ({ id: cosa, version: 1, d: { cosa, comprado: !!comprado_el, comprado_el, precio } }) as never;

test("quehaceres hechos de cualquiera y compras del súper, contra la semana anterior", () => {
  const r = semanaDeCasa(
    {
      hechos: [hecho("2026-12-15"), hecho("2026-12-20", "beto"), hecho("2026-12-12")],
      super: [compra("Leche", "2026-12-19", 3_000), compra("Pan", "2026-12-21", null), compra("Sal", null, 500)],
      superArchivados: [{ id: "a", version: 1, cosa: "Arroz", precio: 2_000, comprado_el: "2026-12-16", imagen: null, foto_buscada: false }, { id: "b", version: 1, cosa: "Atún", precio: 100, comprado_el: "2026-12-09", imagen: null, foto_buscada: false }],
    },
    HOY,
  );
  assert.deepEqual(r, [
    { texto: "Quehaceres hechos", valor: "2", nota: "1 más que la semana anterior" },
    { texto: "Compras del súper", valor: "3 productos", dinero: 5_000, nota: "2 más que la semana anterior" },
  ]);
});

test("sin nada esta semana no hay renglones", () => {
  assert.deepEqual(semanaDeCasa({ hechos: [hecho("2026-12-01")], super: [], superArchivados: [] }, HOY), []);
});
