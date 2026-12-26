import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(async () => {
  await entorno?.parar();
});

test("Proyectos vacío va en su tarjeta, y «Desde un archivo» cabe en un renglón al crear un área", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("vacios"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "proyectos.crear_proyectos", { espacio: await espacioPersonal(page), nombre: "Proyectos", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  const vacio = page.locator(".hoja.proy-vacio");
  await vacio.getByRole("heading", { name: "Todavía no hay proyectos" }).waitFor();
  const boton = vacio.getByRole("button", { name: "Nuevo proyecto" });
  const [b, h] = [(await boton.boundingBox())!, (await vacio.boundingBox())!];
  assert.ok(b.width < h.width / 2, "el botón no se estira a todo lo ancho");
  await page.goto("/");
  await page.getByRole("button", { name: "Nueva área", exact: true }).click();
  const opcion = page.getByRole("dialog", { name: "Nueva área" }).locator("label", { hasText: "Desde un archivo" });
  await opcion.waitFor();
  const alto = await opcion.evaluate((e) => e.getBoundingClientRect().height);
  const otro = await page.getByRole("dialog", { name: "Nueva área" }).locator("label", { hasText: "Casa" }).first().evaluate((e) => e.getBoundingClientRect().height);
  assert.equal(Math.round(alto), Math.round(otro), `mide ${alto} y las demás ${otro}`);
  await contexto.close();
});
