import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BrowserContextOptions, Page } from "playwright-core";
import { ANCHO, ESCRITORIO, TELEFONO, TEMAS, captura, contextoYPagina, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

type Estado = Awaited<ReturnType<import("playwright-core").BrowserContext["storageState"]>>;
const esquema = (tema: string): BrowserContextOptions["colorScheme"] => (tema === "oscuro" ? "dark" : "light");
const d = (n: number) => new Date(Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date())}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const motivo = "preparo la prueba";
const VISTAS = [
  { nombre: "390", opciones: TELEFONO },
  { nombre: "1280", opciones: ESCRITORIO },
  { nombre: "1840", opciones: ANCHO },
] as const;

async function crear(page: Page, nombre = "Viajes"): Promise<string> {
  return (await accion<{ area: string }>(page, "viajes.crear_viajes", { espacio: await espacioPersonal(page), nombre, motivo })).area;
}

async function sembrar(page: Page, area: string) {
  const v = (x: object) => accion<{ viaje: string }>(page, "viajes.definir_viaje", { area, moneda: "MXN", motivo, ...x });
  await v({ destino: "Lisboa", pais: "Portugal", salida: d(12), regreso: d(17), tipo_destino: "Pueblo", presupuesto: "12000.00" });
  await v({ destino: "Cancún", pais: "México", salida: d(-60), regreso: d(-55), tipo_destino: "Playa", estado: "Hecho", presupuesto: "9000.00" });
  await v({ destino: "Islandia", tipo_destino: "Nieve" });
  await v({ destino: "Bacalar", salida: d(40), regreso: d(44), tipo_destino: "Playa", estado: "Reservado" });
  const p = (x: object) => accion(page, "viajes.anotar_itinerario", { area, viaje: "Lisboa", motivo, ...x });
  await p({ dia: d(12), hora: "09:30", que: "Vuelo a Lisboa", tipo: "vuelo", clave: "ABC123", lugar: "Aeropuerto" });
  await p({ dia: d(12), hora: "15:00", que: "Hotel del Valle", tipo: "hospedaje", lugar: "Centro" });
  await p({ dia: d(13), hora: "09:00", que: "Hierve el Agua", tipo: "actividad", enlace: "https://example.com/hierve" });
  await p({ dia: d(14), que: "Mercado y mezcal", tipo: "comida" });
  await accion(page, "viajes.anadir_equipaje", { area, viaje: "Lisboa", sugerida: true, motivo });
  await accion(page, "viajes.marcar_equipaje", { area, viaje: "Lisboa", cosas: ["Camisetas", "Calcetines", "Ropa interior", "Cargador del teléfono", "Pasaporte o identificación"], motivo });
  const g = (x: object) => accion(page, "viajes.anotar_gasto", { area, viaje: "Lisboa", motivo, ...x });
  await g({ concepto: "Hotel, 3 noches", categoria: "Hospedaje", monto: "4500.00", fecha: d(-2) });
  await g({ concepto: "Cena de bienvenida", categoria: "Comida", monto: "800.00", fecha: d(-1) });
  await g({ concepto: "Artesanías", categoria: "Compras", monto: "20.00", moneda: "USD", fecha: d(-1) });
  await accion(page, "nucleo.guardar_documento", { tipo: "pasaporte", vence: d(100) });
}

async function cuenta(con: (page: Page, area: string) => Promise<void>) {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("viajes"));
  await page.waitForURL("**/");
  const area = await crear(page);
  await con(page, area);
  const sesion = await contexto.storageState();
  await contexto.close();
  return { area, sesion };
}
const abrir = (sesion: Estado, o: BrowserContextOptions) => contextoYPagina((x) => entorno.contexto({ ...x, storageState: sesion }), o);

test("la portada: el pase del viaje que sigue, lo que falta y las estampillas, en teléfono, escritorio y ancho, claro y oscuro", async () => {
  const { area, sesion } = await cuenta(sembrar);
  for (const vista of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: esquema(tema) });
      await page.goto(`/a/${area}`);
      const pase = page.locator("article.vj-pase");
      await pase.waitFor();
      assert.match((await pase.textContent())!, /Lisboa/);
      assert.match((await pase.textContent())!, /12\s*días/, "el talón dice los días que faltan");
      // la tira tiene una marca por día del viaje (6) y ninguna llena: aún no sales
      assert.equal(await pase.locator(".vj-tira i").count(), 6);
      assert.equal(await pase.locator(".vj-tira i.ya").count(), 0);
      await page.getByRole("heading", { name: "Lo que falta para salir" }).waitFor();
      const falta = (await page.locator(".vj-falta").textContent())!;
      assert.match(falta, /pasaporte/i);
      assert.match(falta, /Faltan por empacar/);
      assert.match(falta, /clave de reserva de «Hotel del Valle»/);
      // los demás viajes, cada uno con su paisaje; los ya hechos aparte
      assert.equal(await page.locator("a.vj-estampilla").count(), 3);
      await page.getByRole("heading", { name: "Ya fueron" }).waitFor();
      assert.match((await page.locator("a.vj-estampilla.sonado").textContent())!, /Islandia.*Sin fechas/);
      assert.equal(await page.locator(".vj-pase svg[aria-hidden=true], a.vj-estampilla svg[aria-hidden=true]").count(), 4);
      // debajo queda el calendario del itinerario, que la portada no repite
      await page.getByRole("heading", { name: "Itinerario del mes" }).waitFor();
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      assert.deepEqual(errores, []);
      await page.waitForTimeout(350);
      await captura(page, `viajes-portada-${vista.nombre}-${tema}`);
      await contexto.close();
    }
  }
});

test("la página del viaje: el camino, la maleta que se llena, la cartera que se vacía y los importes ocultos", async () => {
  const { area, sesion } = await cuenta(sembrar);
  for (const vista of VISTAS.slice(0, 2)) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: esquema(tema) });
      await page.goto(`/a/${area}`);
      await page.locator("article.vj-pase").waitFor();
      await page.locator("article.vj-pase").getByRole("link", { name: "Lisboa" }).click();
      await page.getByRole("heading", { name: "Día por día" }).waitFor();
      assert.equal(await page.locator(".vj-dia").count(), 3);
      assert.equal(await page.locator(".vj-parada").count(), 4);
      // la maleta: un cuadro por cosa, llenos los empacados
      const cosas = await page.locator(".vj-cosas input[type=checkbox]").count();
      const marcadas = await page.locator(".vj-cosas input:checked").count();
      assert.equal(marcadas, 5);
      assert.equal(await page.locator(".vj-maleta rect.p-1").count(), 5);
      assert.equal(await page.locator(".vj-maleta rect.p-hueco").count(), cosas - 5);
      // la cartera: 12,000 de presupuesto, 5,300 gastados; los dólares van aparte
      const hoja = page.locator(".vj-cartera-hoja");
      assert.match((await hoja.textContent())!, /\$6,700/);
      assert.match((await hoja.textContent())!, /Aparte, sin sumar.*\$20\.00 USD/);
      assert.match((await hoja.textContent())!, /Hospedaje.*\$4,500/);
      // con los importes ocultos no queda ninguna cifra ni la cartera delata cuánto queda
      await page.evaluate(() => document.documentElement.setAttribute("data-oculto", "si"));
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      assert.deepEqual(errores, []);
      await page.waitForTimeout(250);
      await captura(page, `viajes-viaje-${vista.nombre}-${tema}`);
      await contexto.close();
    }
  }
});

test("las hojas añaden viaje, parada, cosa y gasto con lo mínimo, y el servidor dice lo que no cuadra", async () => {
  const { area, sesion } = await cuenta(async () => {});
  const { contexto, page, errores } = await abrir(sesion, { ...ESCRITORIO });
  await page.goto(`/a/${area}`);
  // sin datos: un dibujo que invita y un botón
  await page.getByRole("heading", { name: "Añade tu primer viaje" }).waitFor();
  await captura(page, "viajes-vacio-1280-claro");
  await page.getByRole("button", { name: "Añadir viaje" }).first().click();
  await page.getByLabel("Destino", { exact: true }).fill("Valparaíso");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Sin fechas").first().waitFor();
  assert.match((await page.locator(".vj-sin-proximo, .vj-estampillas").first().textContent())!, /Valparaíso|Ningún viaje/);
  await page.getByRole("link", { name: /Valparaíso/ }).click();
  await page.getByRole("heading", { name: "Día por día" }).waitFor();
  // una parada, una cosa y un gasto
  await page.getByRole("button", { name: "Añadir la primera parada" }).click();
  await page.getByLabel("Día", { exact: true }).fill(d(5));
  await page.getByLabel("Qué haces").fill("Funicular");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Funicular").waitFor();
  await page.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.getByRole("button", { name: "Poner la lista sugerida" }).click();
  await page.getByText(/Se añadieron \d+ cosas/).waitFor();
  await page.locator(".vj-cosas input").first().click();
  await page.locator(".vj-cosas input:checked").waitFor();
  await page.getByRole("button", { name: "Anotar gasto" }).click();
  await page.getByLabel("En qué fue").fill("Taxi");
  await page.getByLabel("Monto", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Anotar", exact: true }).click();
  await page.getByRole("alert").waitFor();
  await page.getByLabel("Monto", { exact: true }).fill("150.50");
  await page.getByRole("button", { name: "Anotar", exact: true }).click();
  await page.getByText("Taxi").waitFor();
  assert.deepEqual(errores.filter((e) => !/^400 /.test(e)), []);
  await captura(page, "viajes-viaje-nuevo-1280-claro");
  await contexto.close();
});

test("un área de Viajes de la plantilla de antes sigue con sus tableros y la del módulo sale en Inicio con su pase", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("viajes"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  // la de antes: se creó con la plantilla genérica (colecciones sin dueño de módulo)
  const vieja = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio, nombre: "Viajes de antes", modulo: "viajes", motivo }).catch(() => null);
  const nueva = await crear(page, "Viajes nuevos");
  await sembrar(page, nueva);
  await page.goto("/");
  const tarjeta = page.getByRole("region", { name: "Viajes nuevos, de un vistazo" });
  await tarjeta.waitFor();
  assert.equal(await tarjeta.getAttribute("data-area"), "viajes");
  await tarjeta.locator("article.vj-pase").waitFor();
  assert.match((await tarjeta.textContent())!, /Lisboa/);
  // «Tu día»: la salida y el pasaporte que no alcanza, sin clave de reserva ni dinero
  const hoy = (await page.getByRole("heading", { name: "Hoy" }).locator("xpath=ancestor::section[1]").textContent())!;
  assert.match(hoy, /Viaje a Lisboa.*Sale en 12 días/);
  assert.match(hoy, /Pasaporte para Lisboa/);
  assert.equal(/ABC123|\$4,500/.test(hoy), false);
  await captura(page, "viajes-inicio-1280-claro");
  if (vieja) {
    await page.goto(`/a/${vieja.area}`);
    await page.getByRole("heading", { name: "Viajes de antes" }).first().waitFor();
    assert.equal(await page.locator("article.vj-pase").count(), 0);
  }
  await contexto.close();
});
