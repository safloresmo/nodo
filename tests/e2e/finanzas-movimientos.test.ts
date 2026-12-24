import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, abrirMenuDelArea, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1440, height: 900 } } as const;
const pad = (n: number) => String(n).padStart(2, "0");

/** Una persona con Finanzas y lo anotado de siempre: 3 gastos este mes, un traspaso, y el mes pasado una renta y el saldo de arranque. */
async function persona(page: Page, prefijo: string) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  await crear(f.colecciones.cuentas!, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await crear(f.colecciones.cuentas!, { nombre: "Ahorro", clase: "ahorro", moneda: "MXN" });
  await crear(f.colecciones.categorias!, { nombre: "Comida" });
  await crear(f.colecciones.categorias!, { nombre: "Salud" });
  const hoy = (await accion<{ hoy: string }>(page, "finanzas.resumen", { area: f.area })).hoy;
  const [anio, mes] = [Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7))];
  const primero = `${anio}-${pad(mes)}-01`;
  const pasado = mes === 1 ? `${anio - 1}-12-15` : `${anio}-${pad(mes - 1)}-15`;
  const gasto = (concepto: string, monto: string, categoria: string | null, fecha: string, extra: object = {}) =>
    accion(page, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, ...(categoria ? { categoria } : {}), fecha, motivo: "prueba", ...extra });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "20000.00", fecha: pasado, motivo: "arranque" });
  await gasto("Renta", "3000.00", null, pasado);
  await gasto("Súper", "1500.00", "Comida", primero);
  await gasto("Café", "500.00", "Comida", primero);
  await gasto("Farmacia", "2500.00", "Salud", primero);
  await accion(page, "finanzas.registrar_traspaso", { area: f.area, de: "Nómina", a: "Ahorro", monto: "1000.00", fecha: primero, motivo: "prueba" });
  return { f, hoy, primero, gasto };
}

const resumen = (page: Page, texto: string) => page.locator(".mov-resumen", { hasText: texto }).waitFor();
const textoDe = (page: Page) => page.locator(".mov-resumen").innerText();
const ancho = (page: Page) => page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth] as const);

for (const [pantalla, opciones] of [["390", MOVIL], ["1440", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Movimientos a ${pantalla} px (${tema}): buscar, periodo, filtros en la dirección, vacío y la ficha`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const { f } = await persona(page, `mov${pantalla === "390" ? "movil" : "escr"}${tema}`);

      // el enlace sale de Finanzas y lleva a la página
      await page.goto(`/a/${f.area}`);
      await abrirMenuDelArea(page);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-enlace-${pantalla}-${esquema}.png` });
      await page.getByRole("link", { name: "Movimientos", exact: true }).click();
      await page.waitForURL(`**/a/${f.area}/movimientos`);
      await resumen(page, "5 movimientos · gastaste $4,500.00 · recibiste $0.00");
      assert.equal(await page.locator(".mov-fila").count(), 5);
      assert.equal(await page.getByRole("button", { name: "Este mes" }).getAttribute("aria-pressed"), "true");
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-${pantalla}-${esquema}.png`, fullPage: true });

      // buscar sin acentos ni mayúsculas; la dirección se reemplaza al teclear
      const historial = await page.evaluate(() => history.length);
      await page.getByRole("searchbox", { name: "Buscar" }).fill("CAFE");
      await resumen(page, "1 movimiento · gastaste $500.00 · recibiste $0.00");
      assert.match(page.url(), /[?&]q=CAFE/);
      assert.equal(await page.evaluate(() => history.length), historial, "teclear no llena el historial");
      await page.locator(".mov-fila", { hasText: "Café" }).waitFor();

      // sin resultados: dice qué quitar
      await page.getByRole("searchbox", { name: "Buscar" }).fill("zzz");
      await page.getByText("No hay movimientos con estos filtros.").waitFor();
      await page.getByText(/Prueba quitando la búsqueda «zzz» o el periodo/).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-vacio-${pantalla}-${esquema}.png`, fullPage: true });
      await page.getByRole("searchbox", { name: "Buscar" }).fill("");
      await resumen(page, "5 movimientos");

      // el periodo es un paso en el historial: volver atrás lo deshace
      await page.getByRole("button", { name: "Mes pasado" }).click();
      await resumen(page, "2 movimientos · gastaste $3,000.00 · recibiste $0.00");
      assert.match(page.url(), /periodo=pasado/);
      await page.goBack();
      await resumen(page, "5 movimientos · gastaste $4,500.00");
      await page.getByRole("button", { name: "Todo" }).click();
      await resumen(page, "7 movimientos · gastaste $7,500.00 · recibiste $0.00");

      // filtros: categoría, clase y monto, combinados
      await page.getByText("Filtros", { exact: false }).first().click();
      await page.getByRole("combobox", { name: "Categoría" }).selectOption({ label: "Comida" });
      await resumen(page, "2 movimientos · gastaste $2,000.00 · recibiste $0.00");
      await page.getByLabel("Monto desde").fill("1000");
      await resumen(page, "1 movimiento · gastaste $1,500.00 · recibiste $0.00");
      await page.getByLabel("Monto desde").fill("");
      await page.getByRole("combobox", { name: "Categoría" }).selectOption({ label: "Todas" });
      await page.getByRole("combobox", { name: "Clase" }).selectOption({ label: "Traspasos y pagos" });
      await resumen(page, "2 movimientos · gastaste $0.00 · recibiste $0.00");
      await page.getByRole("combobox", { name: "Clase" }).selectOption({ label: "Todas" });
      await page.getByRole("combobox", { name: "Cuenta" }).selectOption({ label: "Ahorro" });
      await resumen(page, "1 movimiento · gastaste $0.00 · recibiste $0.00");
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-filtros-${pantalla}-${esquema}.png`, fullPage: true });

      // el enlace con los filtros se abre igual en otra pestaña
      const otra = await contexto.newPage();
      await otra.goto(page.url());
      await resumen(otra, "1 movimiento · gastaste $0.00 · recibiste $0.00");
      await otra.close();

      // tocar un movimiento abre su ficha con lo de siempre
      await page.getByRole("combobox", { name: "Cuenta" }).selectOption({ label: "Todas" });
      await page.getByRole("searchbox", { name: "Buscar" }).fill("farmacia");
      await resumen(page, "1 movimiento · gastaste $2,500.00");
      await page.locator(".mov-fila", { hasText: "Farmacia" }).click();
      const ficha = page.getByRole("dialog");
      await ficha.getByRole("button", { name: "Dividir" }).waitFor();
      await ficha.getByRole("button", { name: "Anotar otra vez" }).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-ficha-${pantalla}-${esquema}.png` });
      await page.keyboard.press("Escape");
      await ficha.waitFor({ state: "hidden" });

      // sin desbordes y táctil de 44 px en el teléfono
      const [a, b] = await ancho(page);
      assert.ok(a <= b, `la página no se sale de la pantalla (${a} > ${b})`);
      if (pantalla === "390") {
        const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".mov .boton, .mov-cabecera .boton, .mov-fila, .mov-filtros summary")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
        assert.deepEqual(chicos, [], "controles de 44 px");
      }
      await contexto.close();
    });
  }
}

test("Movimientos: «Ver más» sigue donde iba, y el CSV baja todo lo filtrado con las fórmulas neutralizadas", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, acceptDownloads: true });
  const page = await contexto.newPage();
  const { f, gasto, primero } = await persona(page, "movcsv");
  await gasto("=SUMA(1,2)", "10.00", null, primero);
  await gasto('Tacos, "al pastor"', "20.00", null, primero);
  await gasto("-Propina", "30.00", null, primero);
  for (let i = 1; i <= 50; i++) await gasto(`Compra ${i}`, "10.00", null, primero, { huella: `m-${i}` });
  await page.goto(`/a/${f.area}/movimientos?periodo=todo`);
  await resumen(page, "60 movimientos · gastaste $8,060.00 · recibiste $0.00");
  assert.equal(await page.locator(".mov-fila").count(), 50);
  await page.getByText("Mostrando 50 de 60").waitFor();
  await page.getByRole("button", { name: "Ver más" }).click();
  await page.locator(".mov-fila").nth(59).waitFor();
  const conceptos = await page.locator(".mov-concepto").allInnerTexts();
  assert.equal(conceptos.length, 60);
  assert.equal(new Set(conceptos).size, 60);
  assert.equal(await page.getByRole("button", { name: "Ver más" }).count(), 0);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-ver-mas-1440.png`, fullPage: true });

  const bajada = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar CSV" }).click();
  const archivo = await (await bajada).path();
  const csv = await readFile(archivo, "utf8");
  assert.ok(csv.startsWith("﻿Fecha,Concepto,Importe,Moneda,Cuenta,Categoría,Clase\r\n"), "con BOM y encabezado");
  const lineas = csv.trimEnd().split("\r\n");
  assert.equal(lineas.length, 61);
  assert.ok(lineas.includes(`${primero},"'=SUMA(1,2)",-10.00,MXN,Nómina,,gasto`), "la fórmula lleva comilla y el importe no");
  assert.ok(lineas.includes(`${primero},"Tacos, ""al pastor""",-20.00,MXN,Nómina,,gasto`), "comas y comillas");
  assert.ok(lineas.includes(`${primero},'-Propina,-30.00,MXN,Nómina,,gasto`), "un guion inicial en un texto");
  assert.ok(lineas.some((l) => /,Renta,-3000\.00,/.test(l)));
  await contexto.close();
});

test("Movimientos: con los importes ocultos no se escribe ninguna cifra", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const { f } = await persona(page, "movoculto");
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.goto(`/a/${f.area}/movimientos`);
  await page.locator(".mov-resumen", { hasText: "5 movimientos" }).waitFor();
  const texto = await page.locator(".mov").locator("xpath=..").innerText();
  assert.ok(!/\$\s?\d/.test(texto), `no hay cifras a la vista: ${texto.slice(0, 200)}`);
  assert.equal(await page.locator(".mov-resumen [aria-label='oculto']").count(), 2);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-oculto-390.png`, fullPage: true });
  await contexto.close();
});

test("Movimientos: sin señal muestra lo último visto", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const { f } = await persona(page, "movsinsenal");
  await page.goto(`/a/${f.area}/movimientos`);
  await resumen(page, "5 movimientos · gastaste $4,500.00 · recibiste $0.00");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => {
    for (let i = 0; i < 50 && !(await caches.keys()).some((k) => k.startsWith("nodo-cascaron-")); i++) await new Promise((r) => setTimeout(r, 100));
  });
  await contexto.setOffline(true);
  await page.reload();
  await resumen(page, "5 movimientos · gastaste $4,500.00 · recibiste $0.00");
  await page.locator(".mov-fila", { hasText: "Súper" }).waitFor();
  await contexto.setOffline(false);
  await contexto.close();
});

for (const [pantalla, opciones] of [["390", MOVIL], ["1440", ESCRITORIO]] as const) {
  test(`Movimientos a ${pantalla} px: una categoría del tablero abre sus movimientos del mes`, async () => {
    const contexto = await entorno.contexto(opciones);
    const page = await contexto.newPage();
    const { f } = await persona(page, `movcat${pantalla}`);
    await page.goto(`/a/${f.area}`);
    const enlace = page.getByRole("link", { name: "Salud", exact: true });
    await enlace.waitFor();
    await enlace.scrollIntoViewIfNeeded();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movimientos-composicion-${pantalla}.png` });
    if (pantalla === "390") assert.ok((await enlace.boundingBox())!.height >= 44 || (await enlace.locator("xpath=..").boundingBox())!.height >= 44, "táctil de 44 px");
    await enlace.click();
    await page.waitForURL(/\/movimientos\?.*categoria=/);
    assert.match(page.url(), /periodo=mes/);
    await resumen(page, "1 movimiento · gastaste $2,500.00 · recibiste $0.00");
    await page.locator(".mov-fila", { hasText: "Farmacia" }).waitFor();
    assert.equal(await page.locator(".mov-fila", { hasText: "Súper" }).count(), 0);
    await contexto.close();
  });
}

test("Movimientos en teléfono: con una búsqueda, la lista queda antes que el calendario", async () => {
  const contexto = await entorno.contexto({ ...MOVIL });
  const page = await contexto.newPage();
  const { f } = await persona(page, "movbusca");
  await page.goto(`/a/${f.area}/movimientos`);
  await resumen(page, "5 movimientos");
  const y = async (sel: string) => (await page.locator(sel).boundingBox())!.y;
  // sin búsqueda, el calendario va primero; al buscar, la lista sube
  assert.ok((await y(".movcal-hoja")) < (await y(".mov-hoja-lista")), "sin búsqueda el calendario debía ir primero");
  await page.getByPlaceholder("Concepto, nota, categoría o cuenta").fill("Súper");
  await resumen(page, "1 movimiento");
  assert.ok((await y(".mov-hoja-lista")) < (await y(".movcal-hoja")), "con búsqueda la lista debía subir");
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/movimientos-buscando-390.png` });
  await contexto.close();
});
