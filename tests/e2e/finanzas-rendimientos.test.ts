import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion } from "./entorno.ts";
import { levantar, prepararRendimientos, reloj } from "./rendimientos-area.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: reloj });
});
after(() => entorno?.parar());

test("en un teléfono: la página de Rendimientos muestra el interés por mes, la proyección y dónde conviene el dinero", async () => {
  const { page, area } = await prepararRendimientos(entorno, { width: 390, height: 844 });
  const r = await accion(page, "finanzas.rendimientos", { area });
  assert.deepEqual(r.analisis.donde_conviene.sugerencias.map((s: any) => [s.de_nombre, s.a_nombre, s.monto]).slice(0, 1), [["Efectivo", "Ahorro Plus", "5000.00"]]);

  await page.goto(`/a/${area}/finanzas/rendimientos`);
  await page.getByRole("heading", { name: "Interés por mes" }).waitFor();
  assert.ok(await page.getByRole("group", { name: /Interés por mes: 6 barras/ }).isVisible());
  await page.getByText("* El mes en curso es lo que se estima").waitFor();
  await page.getByRole("heading", { name: "Si no mueves nada (estimado)" }).waitFor();
  await page.getByText(/Si pasas \$5,000 de Efectivo a Ahorro Plus, ganarías unos \$54 al mes/).waitFor();
  await page.getByText("Lo que vence en 30 días se queda: $3,000.00").waitFor();
  // la cuenta elegida cambia la gráfica
  await page.getByLabel("Cuenta").selectOption({ label: "Ahorro Plus" });
  await page.getByRole("group", { name: /Interés por mes: 6 barras/ }).waitFor();
  // nada se desborda a los lados en 390 px
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
});
