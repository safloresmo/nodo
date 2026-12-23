import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("la búsqueda encuentra las páginas por lo que hacen, no solo por su nombre", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("busca"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  for (const [id, nombre] of [["finanzas.crear_finanzas", "Finanzas"], ["salud.crear_salud", "Salud"]]) await accion(page, id!, { espacio, nombre, motivo: "prueba" });
  await page.goto("/");
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });
  for (const [texto, opcion] of [["dividir", /Cuentas entre amigos/], ["celular", /Pagos (con el celular|del teléfono)/], ["invitar", /Invitar a alguien/], ["widgets", /Widgets/], ["botiquin", /Mi botiquín/]] as const) {
    await page.getByRole("navigation", { name: "Principal" }).getByRole("button", { name: "Buscar" }).click();
    await paleta.getByRole("combobox").fill(texto);
    await paleta.getByRole("option", { name: opcion }).first().waitFor();
    await page.keyboard.press("Escape");
  }
  await page.getByRole("navigation", { name: "Principal" }).getByRole("button", { name: "Buscar" }).click();
  await paleta.getByRole("combobox").fill("invitar");
  await paleta.getByRole("option", { name: /Invitar a alguien/ }).click();
  await page.waitForURL("**/espacios");
  assert.ok(page.url().endsWith("/espacios"));
  await contexto.close();
});
