import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Un área con una colección cuyo primer texto queda vacío y que apunta a otro registro por id. */
async function sembrar(page: Page) {
  await registrarse(page, usuarioNuevo("busca"));
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Finanzas", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "cargos",
    nombre: "Cargos fijos",
    campos: { nombre: { tipo: "texto", etiqueta: "Nombre" }, concepto: { tipo: "texto", etiqueta: "Concepto" }, base: { tipo: "relacion", coleccion: "cargos", etiqueta: "Base" } },
    motivo: "prueba",
  });
  const { registro } = await accion(page, "nucleo.crear_registro", { coleccion, datos: { nombre: "Plan base", concepto: "Plan" }, motivo: "prueba" });
  await accion(page, "nucleo.crear_registro", { coleccion, datos: { concepto: "Suscripción musical", base: registro }, motivo: "prueba" });
  return area;
}

test("a 390 px la búsqueda da títulos legibles, abre el registro y recuerda lo abierto", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await contexto.newPage();
  await sembrar(page);
  await page.goto("/");
  const abrir = () => page.getByRole("navigation", { name: "Principal" }).getByRole("button", { name: "Buscar" }).click();
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });

  await abrir();
  await paleta.getByRole("combobox").fill("suscripcion");
  const opcion = paleta.getByRole("option", { name: /Suscripción musical/ });
  await opcion.waitFor();
  assert.doesNotMatch(await opcion.innerText(), UUID);
  assert.match(await opcion.innerText(), /Cargos fijos · Finanzas/);
  await opcion.click();
  await page.getByRole("dialog", { name: /Cambiar registro|Registro/ }).getByLabel("Concepto").waitFor();
  assert.equal(await page.getByRole("dialog", { name: /Cambiar registro|Registro/ }).getByLabel("Concepto").inputValue(), "Suscripción musical");
  assert.ok(!page.url().includes("registro="), "la dirección queda limpia");
  await page.keyboard.press("Escape");

  await abrir();
  await paleta.getByText("Recientes", { exact: true }).waitFor();
  await paleta.getByRole("option", { name: /Suscripción musical/ }).waitFor();
  assert.doesNotMatch(await paleta.innerText(), UUID);
  await contexto.close();
});
