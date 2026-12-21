import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Yo: el nombre y la zona horaria se cambian ahí mismo", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("perfil"));
  await page.waitForURL("**/");
  await page.goto("/yo");
  await page.getByRole("button", { name: /^Nombre:/ }).click();
  await page.getByLabel("Nombre").fill("Lupita Prueba");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.getByRole("button", { name: "Nombre: Lupita Prueba. Tocar para cambiarlo" }).waitFor();
  await page.getByRole("button", { name: /America\/Mexico City|America Mexico City|Mexico City/ }).click();
  await page.getByLabel("Buscar zona").fill("lima");
  await page.locator(".zona-panel select").selectOption("America/Lima");
  await page.getByRole("button", { name: "America/Lima".replace(/_/g, " ") }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Nombre: Lupita Prueba. Tocar para cambiarlo" }).waitFor();
  await page.getByRole("button", { name: "America/Lima" }).waitFor();
  // «Acceso de soporte» vive dentro de Avanzado
  await page.locator("details", { hasText: "Acceso de soporte" }).waitFor();
  assert.equal(await page.locator("details", { hasText: "Acceso de soporte" }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "Dejar que soporte me ayude" }).isVisible(), false);
  await page.getByText("Acceso de soporte", { exact: true }).click();
  await contexto.close();
});

test("la tarjeta de Activar se pliega con «Ahora no», se recuerda y se reabre", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("plega"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area_desde_plantilla", { espacio, plantilla: "proyectos", nombre: "Mis proyectos", ejemplos: false, motivo: "prueba" });
  await page.goto(`/a/${area}`);
  const tarjeta = page.getByRole("region", { name: "Activar Proyectos" });
  await tarjeta.waitFor();
  await tarjeta.getByRole("button", { name: "Ahora no" }).click();
  await page.getByRole("button", { name: /activar cuando quieras/ }).waitFor();
  assert.equal(await tarjeta.count(), 0);
  await page.reload();
  await page.getByRole("button", { name: /activar cuando quieras/ }).click();
  await page.getByRole("region", { name: "Activar Proyectos" }).waitFor();
  await contexto.close();
});
