import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const seccion = (page: import("playwright-core").Page, titulo: string) => page.locator("section.hoja").filter({ has: page.getByRole("heading", { name: titulo, exact: true }) });

test("quien usa Nodo solo no ve lo de compartir ni las conexiones que no existen; al invitar a alguien vuelve", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("solo"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area: salud } = await accion(page, "salud.crear_salud", { espacio, motivo: "mi salud" });
  const { area: casa } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" });

  await page.goto("/yo");
  await page.getByRole("link", { name: "Compartir con alguien" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Espacios", exact: true }).count(), 0);

  await page.goto(`/a/${salud}/salud/conexiones`);
  await page.getByRole("heading", { name: "Hevy", exact: true }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Withings", exact: true }).count(), 0);
  assert.equal(await page.getByText("Todavía no disponible en este servidor").count(), 0);

  await page.goto(`/a/${casa}`);
  await page.getByRole("heading", { level: 1, name: "Casa" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Casa compartida" }).count(), 0);

  // la oferta del Recetario se descarta y no vuelve
  await page.goto("/");
  await page.getByRole("button", { name: "Ahora no" }).click();
  await page.reload();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Activar Recetario" }).count(), 0);

  // al invitar a alguien por la interfaz, lo de compartir vuelve
  await page.goto(`/a/${casa}`);
  await delMenu(page, "Compartir");
  const d = page.getByRole("dialog", { name: /Compartir/ });
  await d.getByLabel("Nombre de usuario").fill("nadie_mas");
  await d.getByRole("button", { name: "Invitar", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Invitación enviada a @nadie_mas").waitFor();
  await page.goto("/yo");
  await seccion(page, "Espacios").getByRole("link", { name: "Mis espacios" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Compartir con alguien" }).count(), 0);
});
