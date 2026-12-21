import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Una cuenta con el área «Casa», la colección «súper» con un registro y su tablero. */
async function prepararCuenta(page: Page): Promise<string> {
  await registrarse(page, usuarioNuevo("pau"));
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Casa");
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  const area = page.url().split("/a/")[1]!;
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "super",
    nombre: "súper",
    campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } },
    motivo: "prueba de la paleta",
  });
  await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa: "mermelada de higo" }, motivo: "prueba de la paleta" });
  await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Casa",
    definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion, campos: ["cosa"], limite: 20 } }] },
    motivo: "prueba de la paleta",
  });
  return area;
}

test("la paleta: Ctrl+K, ir a un área, buscar un registro, añadir y cerrar con Esc", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  const area = await prepararCuenta(page);
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });
  const campo = paleta.getByRole("combobox");
  const aviso = page.locator(".aviso.ver");
  // el atajo ya existe cuando el botón de buscar se ve: basta una pulsación
  const abrirPaleta = async () => {
    await page.getByRole("button", { name: /Buscar o hacer algo/ }).waitFor();
    await page.keyboard.press("Control+k");
    await campo.waitFor();
  };

  // sin escribir, los comandos; escribir el nombre de un área y Enter navega a ella
  await page.goto("/yo");
  await abrirPaleta();
  await paleta.getByRole("option", { name: /Mis espacios/ }).waitFor();
  await paleta.getByRole("option", { name: /Cerrar sesión/ }).waitFor();
  await campo.fill("casa");
  // los tableros llegan después de abrir: sin esperarlos, el área sería la única coincidencia y ArrowDown daría la vuelta al mismo lugar
  await paleta.getByRole("option", { name: /Casa · Casa/ }).waitFor();
  assert.equal(await paleta.getByRole("option").first().getAttribute("aria-selected"), "true");
  await page.keyboard.press("ArrowDown");
  assert.match((await campo.getAttribute("aria-activedescendant")) ?? "", /-1$/);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await page.waitForURL(`**/a/${area}`);
  await campo.waitFor({ state: "hidden" });

  // una palabra de un registro, sin acentos ni mayúsculas, lo encuentra y lleva a su área
  await page.goto("/yo");
  await abrirPaleta();
  await campo.fill("HIGO");
  await paleta.getByRole("option", { name: /mermelada de higo/ }).waitFor();
  await page.keyboard.press("Enter");
  await page.waitForURL(`**/a/${area}`);

  // «Añadir a …» crea un registro que luego se ve en su lista
  await abrirPaleta();
  await campo.fill("añadir a su");
  await page.keyboard.press("Enter");
  const captura = page.getByRole("dialog", { name: "Añadir a súper" });
  await captura.getByLabel("Cosa").fill("galletas");
  await captura.getByRole("button", { name: "Añadir", exact: true }).click();
  await aviso.getByText("Añadido a súper").waitFor();
  await page.getByRole("region", { name: "Súper" }).getByText("galletas").waitFor();
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await aviso.getByText("Cambio deshecho").waitFor();
  assert.equal(await page.getByRole("region", { name: "Súper" }).getByText("galletas").count(), 0);

  // Esc cierra y el foco vuelve a donde estaba
  const buscador = page.getByRole("button", { name: /Buscar o hacer algo/ });
  await buscador.focus();
  await page.keyboard.press("Enter");
  await campo.waitFor();
  await page.keyboard.press("Escape");
  await campo.waitFor({ state: "hidden" });
  assert.equal(await buscador.evaluate((e) => e === document.activeElement), true);
  await contexto.close();
});

test("en el teléfono, el «+» abre la captura y guarda", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await contexto.newPage();
  const area = await prepararCuenta(page);
  await page.goto(`/a/${area}`);
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("dialog", { name: "Añadir a…" }).getByRole("button", { name: "súper" }).click();
  const captura = page.getByRole("dialog", { name: "Añadir a súper" });
  await captura.getByLabel("Cosa").fill("pan de caja");
  await captura.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Añadido a súper").waitFor();
  await page.getByRole("region", { name: "Súper" }).getByText("pan de caja").waitFor();

  // «Buscar» abre la paleta a pantalla completa
  await page.getByRole("navigation", { name: "Principal" }).getByRole("button", { name: "Buscar" }).click();
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });
  await paleta.getByRole("combobox").waitFor();
  const caja = await paleta.boundingBox();
  assert.deepEqual([caja?.width, caja?.height], [390, 844]);
  await contexto.close();
});
