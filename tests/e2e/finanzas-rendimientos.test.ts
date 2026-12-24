import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, registrarse, usuarioNuevo } from "./entorno.ts";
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

test("sin cuentas con tasa: el vacío dice lo mismo que Inversiones y su botón se lee en claro y en oscuro", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("rendvac"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await page.goto(`/a/${f.area}/finanzas/rendimientos`);
  await page.getByText("Todavía ninguna cuenta rinde con tasa.").waitFor();
  const luz = (c: string) => {
    const [r, g, b] = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  for (const tema of ["claro", "oscuro"]) {
    await page.evaluate((t) => (t === "oscuro" ? document.documentElement.setAttribute("data-tema", "oscuro") : document.documentElement.removeAttribute("data-tema")), tema);
    await page.waitForTimeout(900); // que termine el cambio de tema
    const [t, fondo] = await page.getByRole("link", { name: "Ir a mis cuentas" }).evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
    const [a, b] = [luz(t!), luz(fondo!)].sort((x, y) => y - x);
    assert.ok((a! + 0.05) / (b! + 0.05) >= 4.5, `${tema}: contraste bajo entre ${t} y ${fondo}`);
  }
});
