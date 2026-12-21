import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Ana abre sesión, crea un espacio con dos áreas y deja abierta la página del espacio. */
async function espacioDeAna(page: Page) {
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const { espacio } = await accion(page, "nucleo.crear_espacio", { nombre: "Casa compartida" });
  const cocina = await accion(page, "nucleo.crear_area", { espacio, nombre: "Cocina", motivo: "prueba" });
  const jardin = await accion(page, "nucleo.crear_area", { espacio, nombre: "Jardín", motivo: "prueba" });
  await page.goto(`/espacios/${espacio}`);
  return { espacio, cocina: cocina.area as string, jardin: jardin.area as string };
}

const seccion = (page: Page, titulo: string) => page.locator("section.hoja").filter({ has: page.getByRole("heading", { name: titulo, exact: true }) });

/** Por la interfaz: elige el nivel de una área y crea el enlace. */
async function invitar(page: Page, area: string) {
  const invitar = seccion(page, "Invitar");
  await invitar.getByLabel(area).selectOption("datos");
  await invitar.getByRole("button", { name: "Crear enlace de invitación" }).click();
  return invitar.getByLabel("Enlace de invitación");
}

test("Beto entra por el enlace y ve solo el área a la que lo invitaron", async () => {
  const ctxAna = await entorno.contexto();
  const ana = await ctxAna.newPage();
  const { cocina, jardin } = await espacioDeAna(ana);
  const enlace = await invitar(ana, "Cocina");
  const url = await enlace.inputValue();
  assert.match(url, /\/invitacion\/./);

  // otro navegador, otra sesión
  const ctxBeto = await entorno.contexto();
  const beto = await ctxBeto.newPage();
  await beto.goto(url);
  await beto.getByRole("link", { name: "Crear cuenta" }).click();
  const usuario = usuarioNuevo("beto");
  await beto.getByLabel("Nombre", { exact: true }).fill(usuario);
  await beto.getByLabel("Nombre de usuario").fill(usuario);
  await beto.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await beto.getByLabel("Contraseña").fill("una-clave-larga-de-prueba");
  await beto.getByRole("button", { name: "Crear cuenta" }).click();

  // entra directo al área invitada, no al inicio
  await beto.waitForURL(`**/a/${cocina}`);
  const barra = beto.getByRole("navigation", { name: "Áreas" });
  await barra.getByRole("link", { name: "Cocina" }).waitFor();
  assert.equal(await barra.getByRole("link", { name: "Jardín" }).count(), 0);

  // por dirección directa, la otra área no existe para él
  await beto.goto(`/a/${jardin}`);
  await beto.getByText("Esta área no existe o no tienes acceso a ella.").waitFor();
  const { areas } = await accion<{ areas: { area: string }[] }>(beto, "nucleo.listar_areas", {});
  assert.deepEqual(areas.map((a) => a.area), [cocina]);
  await Promise.all([ctxAna.close(), ctxBeto.close()]);
});

test("al revocar una invitación, su enlace recién creado sale de la pantalla", async () => {
  const ctx = await entorno.contexto();
  const ana = await ctx.newPage();
  await espacioDeAna(ana);
  const enlace = await invitar(ana, "Jardín");
  await enlace.waitFor();
  await seccion(ana, "Invitaciones pendientes").getByRole("button", { name: "Revocar" }).click();
  await ana.getByText("Invitación revocada").waitFor();
  await enlace.waitFor({ state: "detached" });
  await ctx.close();
});
