import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

// El Inventario de Casa a 390 y 1280 px, en claro y oscuro: la casa dibujada, las cosas de un cuarto, la ficha de una cosa, la búsqueda,
// lo que la maqueta no dibujó (vacío, un solo cuarto, nueve cuartos, cuarto sin cosas) y que las fotos no salen a quien no debe.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;
const FOTO = fotoDePrueba([70, 100, 120], [210, 190, 150], 640, 480);

const dia = (meses: number, extra = 0) => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + meses);
  d.setUTCDate(d.getUTCDate() + extra);
  return d.toLocaleDateString("en-CA");
};
/** (nombre, cuarto, pesos, meses desde la compra, meses de garantía) */
const COSAS: [string, string, string | undefined, number, number | undefined][] = [
  ["Refrigerador", "Cocina", "16000", -21, 24],
  ["Estufa", "Cocina", "8000", -48, undefined],
  ["Cafetera", "Cocina", "3000", -6, 12],
  ["Licuadora", "Cocina", "1000", -11, 12],
  ["Televisión", "Sala", "12000", -5, 12],
  ["Sillón", "Sala", "9000", -30, undefined],
  ["Mesa de centro", "Sala", "2000", -20, undefined],
  ["Lámpara", "Sala", "1500", -40, undefined],
  ["Tapete", "Sala", "5500", -14, undefined],
  ["Mesa de comer", "Comedor", "15000", -50, undefined],
  ["Sillas", "Comedor", "6000", -50, undefined],
  ["Vitrina", "Comedor", "3000", -33, undefined],
  ["Candil", "Comedor", "1000", -22, undefined],
  ["Cama", "Recámara", "12000", -44, 24],
  ["Buró", "Recámara", "3000", -44, undefined],
  ["Ropero", "Recámara", "5000", -44, undefined],
  ["Lavadora", "Lavandería", "9000", -26, 24],
  ["Canasto", "Lavandería", "3000", -26, undefined],
];

async function casa(page: Page, prefijo: string, cosas = COSAS) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const c = await accion<{ area: string; colecciones: Record<string, string> }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "mi casa" });
  const ids: Record<string, string> = {};
  for (const [nombre, cuarto, costo, meses, garantia] of cosas) {
    const compra = dia(meses);
    const r = await accion<{ cosa: string }>(page, "casa.anadir_cosa", { area: c.area, nombre, cuarto, ...(costo ? { costo } : {}), compra_el: compra, ...(garantia ? { garantia_meses: garantia } : {}), motivo: "prueba" });
    ids[nombre] = r.cosa;
  }
  return { ...c, ids };
}
const ponerFoto = (page: Page, id: string) => page.evaluate(async ([x, bytes]) => (await fetch(`/api/ticket/${x}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png" }, body: new Uint8Array(bytes as number[]) })).status, [id, [...FOTO]] as const);
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const casaDibujada = (page: Page) => page.getByRole("group", { name: "Los cuartos de tu casa" });

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Inventario a ${pantalla} px (${tema}): la casa por cuartos, la ficha de una cosa y la búsqueda`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area, ids } = await casa(page, `inv${pantalla === "390" ? "m" : "e"}${tema}`);
      assert.equal(await ponerFoto(page, ids.Refrigerador!), 204);

      // desde la Casa se llega al inventario
      await page.goto(`/a/${area}`);
      await page.getByRole("link", { name: "Abrir el inventario" }).click();
      await page.waitForURL(`**/a/${area}/casa/inventario`);
      await page.getByRole("heading", { name: "Inventario", level: 1 }).waitFor();

      // la casa dibujada: un botón por cuarto, con nombre, número de cosas y total
      const cuartos = casaDibujada(page).getByRole("button");
      assert.equal(await cuartos.count(), 5);
      await casaDibujada(page).getByRole("button", { name: "Cocina, 4 cosas, $28,000" }).waitFor();
      await casaDibujada(page).getByRole("button", { name: "Sala, 5 cosas, $30,000" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Cocina, 4 cosas, $28,000" }).first().getAttribute("aria-pressed"), "true", "arranca en el cuarto que más costó o el primero");
      await page.getByText("$115,000", { exact: true }).waitFor();
      await page.getByText("18 cosas, a lo que costaron").waitFor();
      await page.getByText(/no lo que vale hoy/).waitFor();
      // tocar un cuarto cambia lo que se ve
      await casaDibujada(page).getByRole("button", { name: /^Sala, 5 cosas/ }).click();
      await page.getByRole("heading", { name: /^Sala/, level: 2 }).waitFor();
      assert.equal(await page.locator(".medicina").count(), 5);
      await casaDibujada(page).getByRole("button", { name: /^Cocina, 4 cosas/ }).click();
      assert.equal(await page.locator(".medicina").count(), 4);
      await page.locator(".medicina img").first().waitFor();
      await page.getByRole("heading", { name: "Garantías por terminar" }).waitFor();
      await page.getByRole("heading", { name: "Por completar" }).waitFor();
      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0, "sin desborde horizontal");
      if (pantalla === "390") {
        for (const b of await page.locator(".inventario-pagina button:visible, .inventario-pagina a.boton:visible, .inventario-pagina input:visible").all()) {
          const caja = (await b.boundingBox())!;
          if (!(await b.evaluate((e) => e.classList.contains("cuarto")))) assert.ok(caja.height >= 43.5, `un control mide ${caja.height} px: ${await b.innerText().catch(() => "")}`);
        }
      }
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-portada-${pantalla}-${esquema}.png`, fullPage: true });

      // la ficha de una cosa: foto, datos, garantía, papeles y lo que costó
      await page.locator(".medicina", { hasText: "Refrigerador" }).click();
      await page.waitForURL(`**/casa/inventario/${ids.Refrigerador}`);
      await page.getByRole("heading", { name: "Refrigerador", level: 1 }).waitFor();
      await page.getByText("Lo usas desde hace").waitFor();
      await page.getByText("1 año y 9 meses").waitFor();
      await page.getByRole("heading", { name: /^Garantía/ }).waitFor();
      await page.getByRole("img", { name: /^Han pasado \d+ de \d+ días de garantía$/ }).waitFor();
      await page.getByRole("button", { name: "Usar la garantía" }).waitFor();
      await page.getByRole("heading", { name: "Papeles" }).waitFor();
      await page.getByRole("button", { name: "Añadir el recibo o el manual" }).waitFor();
      await page.getByRole("heading", { name: "Lo que le has hecho" }).waitFor();
      await page.getByRole("heading", { name: "Lo que te ha costado" }).waitFor();
      await page.getByText("$16,000", { exact: true }).first().waitFor();
      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-cosa-${pantalla}-${esquema}.png`, fullPage: true });

      // la búsqueda: por cosa y por lo que dice un recibo
      await accion(page, "casa.anadir_papel", { area, cosa: ids.Cafetera, tipo: "Recibo", texto: "Cafetera de filtro, Casa Hogar", motivo: "prueba" });
      await page.goto(`/a/${area}/casa/inventario`);
      await page.getByRole("searchbox", { name: "Buscar en el inventario" }).fill("CAFÉ");
      await page.getByRole("heading", { name: /Una cosa y un papel/ }).waitFor();
      await page.locator("mark").first().waitFor();
      await page.getByText("Recibo de Cafetera").waitFor();
      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-busqueda-${pantalla}-${esquema}.png`, fullPage: true });
      await page.getByRole("searchbox", { name: "Buscar en el inventario" }).fill("zzzz");
      await page.getByRole("heading", { name: "No hay nada con «zzzz»" }).waitFor();
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("Inventario: vacío, añadir rápido con foto, un PDF no se intenta, un solo cuarto, cuarto sin cosas, ocultar datos y salir de la lista", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, colorScheme: "light", acceptDownloads: true });
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  const { area } = await casa(page, "invvacio", []);
  await page.goto(`/a/${area}/casa/inventario`);
  await page.getByRole("heading", { name: "Aquí vive lo que hay en tu casa" }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-vacio-1280-claro.png`, fullPage: true });

  // añadir rápido: nombre, cuarto y foto
  await page.getByRole("button", { name: "Añadir la primera cosa" }).click();
  const dialogo = page.getByRole("dialog", { name: "Añadir una cosa" });
  await dialogo.getByLabel("Qué es").fill("Lavadora");
  await dialogo.getByRole("button", { name: "Añadir", exact: true }).click();
  await dialogo.getByText("Elige en qué cuarto está.").waitFor();
  await dialogo.getByLabel("Cuarto").selectOption("Lavandería");
  await dialogo.locator('input[type="file"]').setInputFiles({ name: "lavadora.png", mimeType: "image/png", buffer: FOTO });
  await dialogo.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.waitForURL(/casa\/inventario\/[0-9a-f-]{36}$/);
  await page.getByRole("heading", { name: "Lavadora", level: 1 }).waitFor();
  await page.locator(".cosa-hero .viaje-foto img").waitFor();
  const id = page.url().split("/").pop()!;

  // un PDF no se intenta: la pantalla lo dice y no queda un papel vacío
  await page.getByRole("button", { name: "Añadir el recibo o el manual" }).click();
  const papel = page.getByRole("dialog", { name: "Añadir un papel" });
  await papel.locator('input[type="file"]').setInputFiles({ name: "recibo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await papel.getByRole("button", { name: "Añadir", exact: true }).click();
  await papel.getByText(/Por ahora solo se guardan fotos, no PDF/).first().waitFor();
  assert.equal((await accion<{ papeles: unknown[] }>(page, "casa.ver_cosa", { area, cosa: id })).papeles.length, 0);
  await papel.locator('input[type="file"]').setInputFiles({ name: "recibo.png", mimeType: "image/png", buffer: FOTO });
  await papel.getByLabel("Lo que dice (para encontrarlo al buscar)").fill("Lavadora de carga frontal, 12 de mayo");
  await papel.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.getByRole("button", { name: "Recibo: abrir" }).waitFor();
  await page.locator(".papeles img.papel-foto").waitFor();
  // la foto del papel es solo de quien ve la Casa: ni sin sesión, ni con otra cuenta, ni con una llave
  const papelId = (await accion<{ papeles: { papel: string }[] }>(page, "casa.ver_cosa", { area, cosa: id })).papeles[0]!.papel;
  const otra = await (await entorno.contexto({ ...ESCRITORIO })).newPage();
  await registrarse(otra, usuarioNuevo("invajeno"));
  await otra.getByRole("heading", { name: "Inicio" }).waitFor();
  assert.equal(await otra.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { credentials: "same-origin" })).status, papelId), 404, "otra cuenta no ve el papel");
  assert.equal(await otra.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { credentials: "omit" })).status, papelId), 401, "sin sesión tampoco");
  assert.equal(await page.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { credentials: "same-origin", headers: { authorization: "Bearer nodo_llave_falsa" } })).status, papelId), 404, "con una llave tampoco");
  assert.equal(await page.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { credentials: "same-origin" })).status, papelId), 200);

  // con un solo cuarto la casa se ve bien
  await page.goto(`/a/${area}/casa/inventario`);
  await casaDibujada(page).getByRole("button", { name: /^Lavandería, 1 cosa/ }).waitFor();
  assert.equal(await casaDibujada(page).getByRole("button").count(), 1);
  assert.equal(await desborde(page), 0);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-un-cuarto-1280-claro.png`, fullPage: true });

  // un cuarto con quehaceres y sin cosas sale en la casa, con su estado vacío
  await accion(page, "casa.definir_quehacer", { area, tarea: "Regar las plantas", cada_dias: 3, cuarto: "Patio", motivo: "prueba" });
  await page.reload();
  await casaDibujada(page).getByRole("button", { name: "Patio, sin cosas" }).click();
  await page.getByRole("heading", { name: "Patio todavía no tiene cosas" }).waitFor();
  await page.getByRole("button", { name: "Añadir una cosa en Patio" }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-cuarto-vacio-1280-claro.png`, fullPage: true });

  // una garantía que ya estaba como vencimiento se propone y se liga sin duplicarse
  await accion(page, "casa.registrar_vencimiento", { area, concepto: "Garantía lavadora", compra_el: "2026-06-01", garantia_meses: 24, motivo: "prueba" });
  await page.goto(`/a/${area}/casa/inventario`);
  await page.getByRole("heading", { name: "Garantías que ya tenías anotadas" }).waitFor();
  await page.getByRole("button", { name: "Sí, ligarla" }).click();
  await page.getByRole("heading", { name: "Garantías que ya tenías anotadas" }).waitFor({ state: "hidden" });
  assert.equal((await accion<{ garantias_por_terminar: unknown[] }>(page, "casa.resumen_inventario", { area })).garantias_por_terminar.length, 1);
  await page.goto(`/a/${area}/casa/inventario/${id}`);
  await page.getByRole("button", { name: "Usar la garantía" }).click();
  const usar = page.getByRole("dialog", { name: "Usar la garantía" });
  await usar.getByText("Nodo no contacta a nadie").waitFor();
  await usar.getByRole("button", { name: "Ver el recibo" }).waitFor();
  await usar.getByRole("button", { name: "Listo" }).click();

  // ocultar datos tapa montos, series y papeles
  await accion(page, "casa.cambiar_cosa", { area, cosa: id, version: (await accion<{ cosa: { version: number } }>(page, "casa.ver_cosa", { area, cosa: id })).cosa.version, costo: "9000", serie: "SERIE-77123", motivo: "prueba" });
  await page.goto(`/a/${area}/casa/inventario/${id}`);
  await page.getByText("$9,000", { exact: true }).first().waitFor();
  await page.getByText("7123", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Ocultar datos sensibles/ }).first().click();
  await page.waitForTimeout(200);
  assert.equal(await page.getByText("$9,000").count(), 0, "el monto no queda en la página");
  assert.equal(await page.getByText("7123", { exact: true }).count(), 0, "ni la serie");
  assert.equal(await page.locator(".papeles img.papel-foto").count(), 0, "ni la foto del papel");
  await page.getByRole("button", { name: /Mostrar datos sensibles/ }).first().click();

  // darla o venderla: sale del total y queda guardada
  await page.getByRole("button", { name: "Ya no la tengo" }).click();
  const salida = page.getByRole("dialog", { name: "Ya no la tengo" });
  await salida.getByLabel("Qué pasó").selectOption("vendida");
  await salida.getByLabel("En cuánto la vendiste (en pesos)").fill("4000");
  await salida.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("heading", { name: /^La vendiste/ }).waitFor();
  await page.goto(`/a/${area}/casa/inventario`);
  await page.getByText("Lo que salió").waitFor();
  assert.equal((await accion<{ cosas: number }>(page, "casa.resumen_inventario", { area })).cosas, 0);

  // una cosa anotada por error se quita con sus papeles; el dibujo se elige por la palabra del nombre
  const error = await accion<{ cosa: string }>(page, "casa.anadir_cosa", { area, nombre: "Cama de visitas", cuarto: "Recámara", motivo: "prueba" });
  await page.goto(`/a/${area}/casa/inventario/${error.cosa}`);
  await page.getByRole("img", { name: "Dibujo: Cama de visitas" }).waitFor();
  await page.getByRole("button", { name: "Ya no la tengo" }).click();
  const quitar = page.getByRole("dialog", { name: "Ya no la tengo" });
  await quitar.getByLabel("Qué pasó").selectOption("error");
  await quitar.getByRole("button", { name: "Quitarla" }).click();
  await page.waitForURL(`**/a/${area}/casa/inventario`);
  assert.equal((await accion<{ lista: { nombre: string }[] }>(page, "casa.resumen_inventario", { area })).lista.some((c) => c.nombre === "Cama de visitas"), false);

  // descargar la lista: un CSV con BOM y sin fórmulas
  await accion(page, "casa.anadir_cosa", { area, nombre: "=1+1", cuarto: "Sala", costo: "10", motivo: "prueba" });
  await page.reload();
  const descarga = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar lista" }).click();
  const archivo = await descarga;
  assert.match(archivo.suggestedFilename(), /^inventario-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await archivo.path())!, "utf8");
  assert.ok(csv.startsWith("﻿Cosa,Cuarto"));
  assert.ok(csv.includes("'=1+1"), "una fórmula lleva comilla");
  assert.deepEqual(errores, []);
  await contexto.close();
});

test("Inventario: nueve cuartos se ven bien, en el teléfono y en la computadora", async () => {
  const cuartos = ["Cocina", "Baño", "Recámara", "Sala", "Comedor", "Lavandería", "Patio", "Toda la casa", "Otro"];
  for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
    const contexto = await entorno.contexto({ ...opciones, colorScheme: "light" });
    const page = await contexto.newPage();
    const { area } = await casa(page, `inv9${pantalla}`, cuartos.map((c, i) => [`Cosa de ${c}`, c, String((i + 1) * 100), -3, undefined] as [string, string, string, number, undefined]));
    await page.goto(`/a/${area}/casa/inventario`);
    await casaDibujada(page).waitFor();
    assert.equal(await casaDibujada(page).getByRole("button").count(), 9);
    await page.waitForTimeout(300);
    assert.equal(await desborde(page), 0);
    for (const b of await casaDibujada(page).getByRole("button").all()) {
      const caja = (await b.boundingBox())!;
      assert.ok(caja.width >= 80 && caja.height >= 100, `un cuarto mide ${caja.width}x${caja.height}`);
    }
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inventario-nueve-cuartos-${pantalla}-claro.png`, fullPage: true });
    await contexto.close();
  }
});
