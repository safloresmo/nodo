import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, TEMAS, VISTAS, captura, contextoYPagina, crearArea, fotoDelAuto, idDelAuto, revisarPantalla, sembrarTres } from "./auto-datos.ts";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

async function preparar() {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("aspecto"));
  await page.waitForURL("**/");
  const area = await crearArea(page);
  await sembrarTres(page, area);
  const id = await idDelAuto(page, area, "Monteal Cumbre");
  const sesion = await contexto.storageState();
  await contexto.close();
  return { area, id, sesion };
}
const abrir = (sesion: Awaited<ReturnType<typeof preparar>>["sesion"], opciones: object) => contextoYPagina((o) => entorno.contexto({ ...o, storageState: sesion }), opciones);
const estadoDeFoto = (page: Page, id: string) => page.evaluate(async (x) => (await fetch(`/api/ticket/${x}/estado`, { credentials: "same-origin" })).json() as Promise<{ hay: boolean }>, id);

test("aspecto y placa: tipo, color y placa con vista previa en vivo, y se guarda", async () => {
  const { area, id, sesion } = await preparar();
  for (const vista of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      await page.goto(`/a/${area}/auto/${id}`);
      await page.getByRole("button", { name: "Aspecto y placa" }).click();
      const hoja = page.getByRole("dialog", { name: "Aspecto y placa" });
      await hoja.waitFor();
      // seis tipos, entre ellos la van y la moto; nueve colores con nombre; la elegida lleva su marca
      const tipos = hoja.getByRole("group", { name: "Tipo" });
      assert.equal(await tipos.getByRole("button").count(), 6);
      for (const t of ["Sedán", "SUV", "Hatchback", "Pickup", "Moto", "Van"]) await tipos.getByRole("button", { name: t }).waitFor();
      assert.equal(await tipos.getByRole("button", { name: "SUV" }).getAttribute("aria-pressed"), "true");
      assert.equal(await hoja.getByRole("group", { name: "Color del auto" }).getByRole("button").count(), 9);
      assert.equal(await hoja.getByRole("group", { name: "Fondo de la placa" }).getByRole("button").count(), 5);
      assert.equal(await hoja.getByRole("group", { name: "Franja", exact: true }).getByRole("button").count(), 5);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await page.waitForTimeout(250);
      await captura(page, `auto-placa-${vista.nombre}-${tema}`, { fullPage: false });
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  await page.goto(`/a/${area}/auto/${id}`);
  await page.getByRole("button", { name: "Aspecto y placa" }).click();
  const hoja = page.getByRole("dialog", { name: "Aspecto y placa" });
  const pintura = () => hoja.locator(".auto-escena-editor svg.auto-dibujo").evaluate((e) => (e as SVGElement).style.getPropertyValue("--pintura"));
  const antes = await pintura();
  await hoja.getByRole("group", { name: "Tipo" }).getByRole("button", { name: "Pickup" }).click();
  await hoja.getByRole("group", { name: "Color del auto" }).getByRole("button", { name: "Rojo" }).click();
  assert.notEqual(await pintura(), antes, "el dibujo cambia de color al elegirlo");
  await hoja.getByLabel("Número de placa").fill("ABC-123");
  await hoja.getByLabel("Texto de la franja").fill("COSTA");
  await hoja.getByRole("group", { name: "Fondo de la placa" }).getByRole("button", { name: "Amarillo" }).click();
  await hoja.getByRole("group", { name: "Franja", exact: true }).getByRole("button", { name: "Negro" }).click();
  await hoja.getByRole("button", { name: "Abajo" }).click();
  // la placa de la vista previa dice lo que se escribe, al momento
  await hoja.getByRole("img", { name: "Placa ABC-123" }).waitFor();
  assert.equal(await hoja.locator(".placa").first().evaluate((e) => e.classList.contains("abajo")), true);
  await captura(page, "auto-placa-escrita-1280-claro", { fullPage: false });
  await hoja.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Cambios guardados").waitFor();
  const f = await accion<{ auto: { tipo: string; color: string; placa: { numero: string; franja: string; fondo: string; color_franja: string; posicion: string } } }>(page, "auto.ficha_auto", { area, auto: id });
  assert.deepEqual([f.auto.tipo, f.auto.color], ["Pickup", "Rojo"]);
  assert.deepEqual(f.auto.placa, { auto: id, numero: "ABC-123", franja: "COSTA", fondo: "Amarillo", color_franja: "Negro", posicion: "Abajo" });
  await page.getByRole("img", { name: "Placa ABC-123" }).first().waitFor();
  // sin número no hay placa
  await page.getByRole("button", { name: "Aspecto y placa" }).click();
  await hoja.getByLabel("Número de placa").fill("");
  await hoja.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Cambios guardados").waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".auto-hero .placa").length === 0);
  assert.equal((await accion<{ auto: { placa: unknown } }>(page, "auto.ficha_auto", { area, auto: id })).auto.placa, null);
  await contexto.close();
});

test("mi foto: se elige, se encuadra, se guarda, se ve en la tarjeta y la ficha, y se puede quitar", async () => {
  const { area, id, sesion } = await preparar();
  for (const vista of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      await page.goto(`/a/${area}/auto/${id}`);
      await page.getByRole("button", { name: "Aspecto y placa" }).click();
      const hoja = page.getByRole("dialog", { name: "Aspecto y placa" });
      await hoja.getByRole("button", { name: "Mi foto" }).click();
      assert.equal(await hoja.getByRole("button", { name: "Mover o recortar" }).count(), 0, "sin foto no hay qué encuadrar");
      await hoja.locator('input[type="file"]').setInputFiles(fotoDelAuto());
      // el encuadre: se arrastra o se mueve con las flechas, y se acerca con un control
      const marco = hoja.getByRole("group", { name: /Encuadre de la foto/ });
      await marco.waitFor();
      await hoja.getByLabel("Acercar").fill("1.5");
      await marco.focus();
      await page.keyboard.press("ArrowRight");
      await marco.locator("img").waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await page.waitForTimeout(250);
      await captura(page, `auto-foto-recorte-${vista.nombre}-${tema}`, { fullPage: false });
      await hoja.getByRole("button", { name: "Listo" }).click();
      await hoja.locator(".auto-escena-editor img[alt^='Foto de']").waitFor();
      for (const b of ["Cambiar foto", "Mover o recortar", "Quitar"]) await hoja.getByRole("button", { name: b }).waitFor();
      await page.waitForTimeout(250);
      await captura(page, `auto-foto-${vista.nombre}-${tema}`, { fullPage: false });
      // sin guardar, no queda nada
      await hoja.getByRole("button", { name: "Cancelar" }).click();
      assert.equal((await estadoDeFoto(page, id)).hay, false);
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
  const { contexto, page, errores } = await abrir(sesion, VISTAS[1].opciones);
  await page.goto(`/a/${area}/auto/${id}`);
  await page.getByRole("button", { name: "Aspecto y placa" }).click();
  const hoja = page.getByRole("dialog", { name: "Aspecto y placa" });
  await hoja.getByRole("button", { name: "Mi foto" }).click();
  await hoja.locator('input[type="file"]').setInputFiles(fotoDelAuto());
  await hoja.getByRole("button", { name: "Listo" }).click();
  await hoja.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Cambios guardados").waitFor();
  await page.locator(".auto-hero img[alt='Foto de Monteal Cumbre']").waitFor();
  assert.equal((await estadoDeFoto(page, id)).hay, true);
  const forma = await page.locator(".auto-hero img").evaluate((i) => (i as HTMLImageElement).naturalWidth / (i as HTMLImageElement).naturalHeight);
  assert.ok(Math.abs(forma - 5 / 3) < 0.02, `la foto guardada tiene la forma del encuadre (${forma})`);
  await page.goto(`/a/${area}`);
  await page.locator("article.auto-tarjeta img[alt='Foto de Monteal Cumbre']").waitFor();
  // volver a encuadrar la que ya está, y quitarla
  await page.goto(`/a/${area}/auto/${id}`);
  await page.getByRole("button", { name: "Aspecto y placa" }).click();
  await hoja.getByRole("button", { name: "Mover o recortar" }).click();
  await hoja.getByRole("group", { name: /Encuadre de la foto/ }).waitFor();
  await hoja.getByRole("button", { name: "Cancelar" }).first().click();
  await hoja.getByRole("button", { name: "Quitar" }).click();
  await hoja.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Cambios guardados").waitFor();
  await page.locator(".auto-hero svg.auto-dibujo").waitFor();
  assert.equal((await estadoDeFoto(page, id)).hay, false);
  assert.deepEqual(errores, []);
  await contexto.close();
});

test("quien no es de la foto no la ve ni la cambia: otra persona sin acceso recibe un 404", async () => {
  const { area, id, sesion } = await preparar();
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  await page.goto("/");
  assert.equal(await page.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { method: "DELETE", credentials: "same-origin" })).status, id), 404, "no había foto que quitar");
  await contexto.close();
  const otro = await entorno.contexto();
  const p = await otro.newPage();
  await registrarse(p, usuarioNuevo("ajeno"));
  await p.waitForURL("**/");
  assert.equal(await p.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { credentials: "same-origin" })).status, id), 404);
  const subir = await p.evaluate(async (x) => (await fetch(`/api/ticket/${x}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png" }, body: new Uint8Array([1, 2, 3]) })).status, id);
  assert.ok([400, 404].includes(subir));
  void area;
  await otro.close();
});
