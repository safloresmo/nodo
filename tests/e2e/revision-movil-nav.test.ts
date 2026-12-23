import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Las maneras de moverse en Finanzas desde un teléfono no dejan funciones sin entrada.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Finanzas: «Más de Finanzas» del menú lleva a «Más de tu dinero» y Semanas cotizadas está en la barra de las páginas", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("nav"));
  await page.waitForURL("**/");
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), nombre: "Finanzas", motivo: "prueba" });
  await page.goto(`/a/${f.area}`);
  await page.locator("summary[aria-label='Más opciones del área']").click();
  await page.getByRole("link", { name: "Más de Finanzas" }).click();
  const hub = page.getByRole("heading", { name: "Más de tu dinero" });
  await hub.waitFor();
  await page.waitForTimeout(1800);
  const arriba = await hub.evaluate((e) => e.getBoundingClientRect().top);
  assert.ok(arriba > 0 && arriba < 844, `«Más de tu dinero» quedó fuera de la pantalla (top ${arriba})`);

  await page.goto(`/a/${f.area}/finanzas/proyecciones`);
  await page.locator("nav[aria-label='Finanzas']").getByRole("link", { name: "Semanas cotizadas" }).waitFor({ timeout: 5000 });
  await ctx.close();
});
