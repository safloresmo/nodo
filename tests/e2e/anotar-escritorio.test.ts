import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("1440: «Anotar gasto o ingreso» sale sin texto en la paleta y abre la hoja vacía con el foco en el monto", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("anotar"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.keyboard.press("Control+k");
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });
  await paleta.getByRole("combobox").waitFor();
  assert.equal(await paleta.getByRole("option", { name: /Anotar gasto o ingreso/ }).count(), 0, "sin Finanzas no se ofrece");
  await page.keyboard.press("Escape");

  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" }, motivo: "prueba" });
  await page.reload();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.keyboard.press("Control+k");
  await paleta.getByRole("combobox").waitFor();
  const opcion = paleta.getByRole("option", { name: /Anotar gasto o ingreso/ });
  await opcion.waitFor();
  await opcion.click();
  const hoja = page.getByRole("dialog");
  const frase = hoja.getByLabel(/Escribe el gasto/);
  await frase.waitFor();
  assert.equal(await frase.inputValue(), "", "la hoja abre vacía");
  assert.equal(await hoja.getByLabel(/^Monto/).evaluate((el) => el === document.activeElement), true, "el foco cae en el monto");
  await ctx.close();
});
