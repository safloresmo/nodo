import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BrowserContextOptions, Page } from "playwright-core";
import { AHORA, ANCHO, TEMAS, VISTAS, captura, contextoYPagina, crearArea, revisarPantalla, sembrarTres } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

type Estado = Awaited<ReturnType<import("playwright-core").BrowserContext["storageState"]>>;
const esquema = (tema: string): BrowserContextOptions["colorScheme"] => (tema === "oscuro" ? "dark" : "light");

/** Una cuenta nueva con sus datos sembrados; devuelve su sesión para abrir las vistas que se quieran. */
async function cuenta(sembrar: (page: Page, area: string) => Promise<void>) {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("auto"));
  await page.waitForURL("**/");
  const area = await crearArea(page);
  await sembrar(page, area);
  const sesion = await contexto.storageState();
  await contexto.close();
  return { area, sesion };
}
const abrir = (sesion: Estado, opciones: BrowserContextOptions) => contextoYPagina((o) => entorno.contexto({ ...o, storageState: sesion }), opciones);

test("la portada de tres autos se ve bien en teléfono y escritorio, en claro y en oscuro", async () => {
  const { area, sesion } = await cuenta(sembrarTres);
  for (const vista of [...VISTAS, { nombre: "1840", opciones: ANCHO }]) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: esquema(tema) });
      await page.goto(`/a/${area}`);
      await page.getByRole("heading", { name: "Diciembre en tus autos" }).waitFor();
      const tarjetas = page.locator("article.auto-tarjeta");
      assert.equal(await tarjetas.count(), 3);
      for (const nombre of ["Norvia Alba", "Monteal Cumbre", "Lumea Brisa"]) await page.getByRole("link", { name: nombre }).waitFor();
      // lo que dice cada tarjeta según su motor: rinde, con batería y gasta
      const dice = (n: number) => tarjetas.nth(n).textContent();
      assert.match((await dice(0))!, /Rinde.*15\s*km\/L/);
      assert.match((await dice(1))!, /Con batería/);
      assert.match((await dice(2))!, /Gasta/);
      await page.getByRole("heading", { name: "Lo que sigue" }).waitFor();
      assert.ok((await page.getByRole("img", { name: "Placa NDO-20-21" }).count()) === 1, "la placa se ve en la portada");
      // el dibujo de cada auto está y no hay ninguna foto que no se subió
      assert.equal(await page.locator("article.auto-tarjeta img[alt^='Foto de']").count(), 0);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      assert.deepEqual(errores, []);
      await page.waitForTimeout(250);
      await captura(page, `auto-portada-${vista.nombre}-${tema}`);
      await contexto.close();
    }
  }
});

test("de uno a siete autos, las tarjetas llenan cada fila sin dejar huecos, también en 900 y 1840 px", async () => {
  const contexto = await entorno.contexto({ ...ESC });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("huecos"));
  await page.waitForURL("**/");
  const nombres = ["Norvia Alba", "Monteal Cumbre", "Lumea Brisa", "Cobre Roja", "Faro Blanca", "Rayo Negra", "Ciruela Gris"];
  const tipos = ["Sedán", "SUV", "Hatchback", "Pickup", "Van", "Moto", "Sedán"];
  const area = await crearArea(page, "Autos para medir");
  const medir = () =>
    page.evaluate(() => {
      const caja = document.querySelector(".auto-tarjetas")!.getBoundingClientRect();
      const cartas = [...document.querySelectorAll("article.auto-tarjeta")].map((c) => c.getBoundingClientRect());
      const porFila = new Map<number, DOMRect[]>();
      for (const c of cartas) porFila.set(Math.round(c.top), [...(porFila.get(Math.round(c.top)) ?? []), c]);
      const escenas = [...document.querySelectorAll(".auto-tarjeta .auto-escena")].map((e) => e.getBoundingClientRect().height);
      return { ancho: caja.width, escenaMax: Math.max(...escenas), filas: [...porFila.values()].map((f) => ({ suma: f.reduce((a, c) => a + c.width, 0) + (f.length - 1) * 12, altos: [...new Set(f.map((c) => Math.round(c.height)))] })) };
    });
  for (let n = 1; n <= 7; n++) {
    // el primero lleva una marca conocida: sin logotipo en el servidor de pruebas, el óvalo queda con las iniciales de su nombre
    await accion(page, "auto.definir_auto", { area, nombre: nombres[n - 1], ...(n === 1 ? { marca: "Toyota" } : {}), motor: "Gasolina", moneda: "MXN", tipo: tipos[n - 1], motivo: "prueba" });
    for (const ancho of n === 2 || n === 4 ? [1280, 1840] : n === 3 ? [1280, 900] : [1280]) {
      await page.setViewportSize({ width: ancho, height: 900 });
      await page.goto(`/a/${area}`);
      await page.locator("article.auto-tarjeta").nth(n - 1).waitFor();
      const m = await medir();
      for (const f of m.filas) {
        assert.ok(Math.abs(f.suma - m.ancho) < 1.5, `${n} autos a ${ancho}: una fila mide ${f.suma} de ${m.ancho}`);
        assert.equal(f.altos.length, 1, `${n} autos a ${ancho}: las tarjetas de una fila miden lo mismo (${f.altos})`);
      }
      assert.ok(m.escenaMax <= 480, `${n} autos a ${ancho}: ninguna escena es enorme (${m.escenaMax})`);
      await captura(page, `auto-portada-${n}-autos-${ancho}-claro`);
    }
  }
  assert.equal((await page.locator("article.auto-tarjeta").first().locator(".emblema").textContent())?.trim(), "NA", "sin logotipo, las iniciales");
  await contexto.close();
});

const ESC = { viewport: { width: 1280, height: 860 } } as const;

test("sin autos la portada invita a añadir el primero, y el auto añadido sale como tarjeta", async () => {
  for (const vista of VISTAS) {
    const { contexto, page, errores } = await contextoYPagina(entorno.contexto, vista.opciones);
    await registrarse(page, usuarioNuevo("vacio"));
    await page.waitForURL("**/");
    const area = await crearArea(page);
    await page.goto(`/a/${area}`);
    await page.getByRole("heading", { name: "Añade tu primer auto" }).waitFor();
    assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
    await captura(page, `auto-portada-vacia-${vista.nombre}-claro`);
    // no hay a quién anotarle una carga
    assert.equal(await page.getByRole("button", { name: "Anotar una carga" }).count(), 0);
    await page.getByRole("button", { name: "Añadir auto" }).first().click();
    const hoja = page.getByRole("dialog", { name: "Añadir auto" });
    await hoja.getByLabel("Nombre o apodo").fill("Norvia Alba");
    await hoja.getByLabel("Marca").fill("Norvia");
    await hoja.getByLabel("Motor").selectOption("Eléctrico");
    // un eléctrico no tiene tanque; sí batería y tarifa de luz
    assert.equal(await hoja.getByLabel("Tanque (litros)").count(), 0);
    await hoja.getByLabel("Batería (kWh)").fill("60");
    await captura(page, `auto-hoja-nuevo-${vista.nombre}-claro`, { fullPage: false });
    await hoja.getByRole("button", { name: "Añadir auto" }).click();
    await page.locator("article.auto-tarjeta").waitFor();
    assert.match((await page.locator("article.auto-tarjeta").textContent())!, /Norvia Alba/);
    assert.match((await page.locator("article.auto-tarjeta").textContent())!, /Gasta/);
    assert.deepEqual(errores, []);
    await contexto.close();
  }
});

test("«ocultar datos» tapa la placa y deja de tenerla en el árbol; en Inicio la placa nunca sale", async () => {
  const { area, sesion } = await cuenta(sembrarTres);
  const { contexto, page } = await abrir(sesion, ESC);
  await page.goto("/");
  const tarjeta = page.getByRole("region", { name: "Auto, de un vistazo" });
  await tarjeta.waitFor();
  await tarjeta.getByText(/Norvia Alba y 2 más/).waitFor();
  assert.equal((await page.content()).includes("NDO"), false, "Inicio no lleva ninguna placa");
  // el dibujo del auto sí sale, pequeño, y nunca con placa
  await tarjeta.locator("svg.auto-dibujo").waitFor();
  await captura(page, "auto-inicio-1280-claro");
  await page.goto(`/a/${area}`);
  await page.getByRole("img", { name: "Placa NDO-20-21" }).waitFor();
  assert.ok((await page.content()).includes("NDO·20·21"));
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  await page.getByRole("img", { name: "Placa, oculta" }).first().waitFor();
  const html = await page.content();
  assert.equal(html.includes("NDO-20-21") || html.includes("NDO·20·21") || html.includes("NDO·30·24"), false, "con los datos ocultos la placa no está en la página");
  await captura(page, "auto-portada-ocultos-1280-claro");
  await contexto.close();
});
