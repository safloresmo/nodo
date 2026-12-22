import assert from "node:assert/strict";
import { test } from "node:test";
import type { Mov } from "../src/calculos.ts";
import { semanaDeFinanzas } from "../src/semana.ts";

const HOY = "2026-12-21"; // la semana es del 15 al 21; la anterior, del 8 al 14
const m = (fecha: string, importe: number, clase: Mov["clase"] = "gasto", categoria: string | null = null, extra: Partial<Mov> = {}): Mov => ({ fecha, importe, clase, categoria, cuenta: "a", moneda: "MXN", ...extra });
const categorias = [{ id: "c1", nombre: "Comida" }, { id: "c2", nombre: "Transporte" }];

test("gastado e ingresado cuentan solo gastos e ingresos propios de los últimos 7 días, contra los 7 anteriores", () => {
  const r = semanaDeFinanzas(
    [
      m("2026-12-16", -100_000, "gasto", "c1"),
      m("2026-12-20", -20_000, "compra_meses", "c2"),
      m("2026-12-21", 5_000, "reembolso", "c1"),
      m("2026-12-18", -999_900, "traspaso"),
      m("2026-12-19", -888_800, "pago_tarjeta"),
      m("2026-12-10", -150_000, "gasto", "c2"),
      m("2026-12-17", 300_000, "ingreso"),
      m("2026-12-17", 50_000, "ingreso", null, { procedencia: "apoyo familiar" }),
      m("2026-12-09", 200_000, "ingreso"),
      m("2026-12-14", -777_700, "gasto", "c1", { moneda: "USD" }),
      m("2026-12-22", -1_000_000, "gasto"),
    ],
    categorias,
    HOY,
  );
  assert.deepEqual(r, [
    { texto: "Gastado", dinero: 115_000, antes: 150_000 },
    { texto: "Ingresado", dinero: 300_000, antes: 200_000 },
    { texto: "Donde más gastaste: Comida", dinero: 95_000 },
  ]);
});

test("sin movimientos no hay renglones y sin semana anterior no hay comparación", () => {
  assert.deepEqual(semanaDeFinanzas([], categorias, HOY), []);
  assert.deepEqual(semanaDeFinanzas([m("2026-12-01", -100_000)], categorias, HOY), []);
  assert.deepEqual(semanaDeFinanzas([m("2026-12-16", -50_000)], categorias, HOY), [{ texto: "Gastado", dinero: 50_000 }]);
});
