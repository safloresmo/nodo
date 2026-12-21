import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("en el teléfono las pestañas, las casillas y las flechas del calendario miden 44 px y la prioridad alta no pierde su separador", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("toq"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const trabajo = await accion(page, "nucleo.crear_area_desde_plantilla", { espacio, plantilla: "trabajo", nombre: "Trabajo", ejemplos: true, motivo: "prueba" });
  await page.goto(`/a/${trabajo.area}`);
  await page.locator(".pestanas a").first().waitFor();
  for (const a of await page.locator(".pestanas a").all()) assert.ok((await a.boundingBox())!.height >= 44, "pestaña baja");
  const casa = await accion(page, "nucleo.crear_area_desde_plantilla", { espacio, plantilla: "casa", nombre: "Casa", ejemplos: true, motivo: "prueba" });
  await page.goto(`/a/${casa.area}`);
  const casilla = page.locator(".casilla-fila").first();
  await casilla.waitFor();
  const caja = (await casilla.boundingBox())!;
  assert.ok(caja.width >= 44 && caja.height >= 44, `casilla de ${caja.width}x${caja.height}`);
  // «Alta» sigue separada del proyecto por « · »
  const alta = page.locator(".ficha-linea .alta").first();
  if (await alta.count()) assert.equal(await alta.evaluate((e) => getComputedStyle(e, "::before").content), '" · "');
  await page.goto(`/a/${trabajo.area}`);
  await page.getByRole("link", { name: "Semana" }).click();
  const flecha = page.getByRole("button", { name: "Semana siguiente" });
  await flecha.waitFor();
  assert.ok((await flecha.boundingBox())!.width >= 44);
  await contexto.close();
});
