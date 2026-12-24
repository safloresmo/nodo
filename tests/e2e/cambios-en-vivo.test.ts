import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Lo que se escribe desde otro lado (una llave de agente) aparece en la página abierta sin recargar,
// y una hoja con texto a medias no pierde lo escrito cuando la pantalla se pone al día.
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("un cambio hecho con una llave aparece en la página abierta y no borra lo que se escribe en una hoja", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("vivo"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio, nombre: "Cocina", motivo: "prueba" });
  const { coleccion } = await accion<{ coleccion: string }>(page, "nucleo.crear_coleccion", { area, clave: "cosas", nombre: "Cosas", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "prueba" });
  await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa: "existente" }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Lista", definicion: { bloques: [{ id: "cosas", tipo: "lista", ancho: 12, opciones: { titulo: "Cosas", coleccion, campos: ["cosa"] } }] }, motivo: "prueba" });
  const { token } = await accion<{ token: string }>(page, "nucleo.crear_llave", { nombre: "agente", areas: [{ area, nivel: "datos" }] });

  const abiertos: string[] = [];
  page.on("request", (r) => r.url().endsWith("/api/v1/cambios") && abiertos.push(r.url()));
  await page.goto(`/a/${area}`);
  const cosas = page.getByRole("region", { name: "Cosas" });
  await cosas.getByRole("button", { name: "existente" }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(abiertos.length, 1, "la página abre el canal de cambios");

  // la hoja con algo escrito a medias
  await cosas.getByRole("button", { name: "Añadir" }).click();
  const campo = page.getByRole("dialog").getByLabel("Cosa");
  await campo.fill("a medias");

  // desde fuera, como un agente: con la llave, sin la sesión de esta página
  const res = await fetch(`${entorno.url}/api/v1/acciones/nucleo.crear_registro`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ coleccion, datos: { cosa: "de afuera" }, motivo: "prueba" }) });
  assert.equal(res.status, 200);

  await page.getByRole("button", { name: "de afuera" }).waitFor({ timeout: 8_000 });
  assert.equal(await campo.inputValue(), "a medias", "lo escrito en la hoja sigue ahí");
  assert.equal(await campo.evaluate((el) => el === document.activeElement), true, "y el foco no se movió");
  assert.equal(abiertos.length, 1, "sin recargar ni abrir otro canal");
  await ctx.close();
});
