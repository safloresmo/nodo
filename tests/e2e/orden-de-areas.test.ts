import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BrowserContext, Locator, Page } from "playwright-core";
import { CLAVE, type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const correo = (usuario: string) => `${usuario}@ejemplo.test`;
async function entrar(page: Page, usuario: string) {
  await page.goto("/entrar");
  await page.getByLabel("Correo").fill(correo(usuario));
  await page.getByLabel("Contraseña").fill(CLAVE);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/");
}

async function persona(prefijo: string, viewport = { width: 1440, height: 900 }, movil = false) {
  const contexto = await entorno.contexto({ viewport, ...(movil ? { isMobile: true, hasTouch: true } : {}) });
  const page = await contexto.newPage();
  const usuario = usuarioNuevo(prefijo);
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  return { contexto, page, usuario };
}

async function crear(page: Page, nombres: string[]) {
  const espacio = await espacioPersonal(page);
  const ids: Record<string, string> = {};
  for (const nombre of nombres) ids[nombre] = (await accion(page, "nucleo.crear_area", { espacio, nombre, motivo: "prueba" })).area;
  return ids;
}

const enBarra = (page: Page) => page.getByRole("navigation", { name: "Áreas" }).locator(".areas-visibles a").evaluateAll((as) => as.map((a) => a.textContent?.trim() ?? ""));
const enHoja = (page: Page) => page.locator(".lista-areas li").evaluateAll((ls) => ls.map((l) => (l.querySelector(".nombre-orden")?.childNodes[0] ?? l.querySelector("a")?.childNodes[0])?.textContent?.trim() ?? ""));
const guardado = async (page: Page) => (await accion<{ areas: { nombre: string }[] }>(page, "nucleo.listar_areas", {})).areas.map((a) => a.nombre);

async function esperar<T>(leer: () => Promise<T>, esperado: T, que: string) {
  let ultimo: T | undefined;
  for (let i = 0; i < 40; i++) {
    ultimo = await leer();
    if (JSON.stringify(ultimo) === JSON.stringify(esperado)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.deepEqual(ultimo, esperado, que);
}

async function arrastrarConRaton(page: Page, pieza: Locator, destino: Locator, antes = true) {
  const a = (await pieza.boundingBox())!;
  const b = (await destino.boundingBox())!;
  const y = a.y + a.height / 2;
  await page.mouse.move(a.x + a.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + (antes ? -12 : 12), y, { steps: 3 });
  await page.mouse.move(antes ? b.x + 4 : b.x + b.width - 4, y, { steps: 12 });
  await page.mouse.up();
}

/** Un dedo de verdad (eventos de puntero táctiles) con el protocolo del navegador. */
async function arrastrarConDedo(contexto: BrowserContext, page: Page, asa: Locator, haciaY: number) {
  const cdp = await contexto.newCDPSession(page);
  const a = (await asa.boundingBox())!;
  const x = a.x + a.width / 2;
  const y0 = a.y + a.height / 2;
  const toque = (type: "touchStart" | "touchMove" | "touchEnd", y: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await toque("touchStart", y0);
  for (let i = 1; i <= 12; i++) await toque("touchMove", y0 + ((haciaY - y0) * i) / 12);
  await toque("touchEnd", haciaY);
  await cdp.detach();
}

test("computadora: el logotipo es el inicio, no hay botón «Inicio» y un área con ese nombre no se confunde", async () => {
  const { contexto, page } = await persona("logo");
  const ids = await crear(page, ["Inicio", "Taller"]);
  await page.reload();
  const logo = page.getByRole("banner").getByRole("link", { name: "nodo, inicio" });
  await esperar(() => logo.getAttribute("aria-current"), "page", "el logotipo marca que estás en el inicio");
  // el único enlace de la barra al inicio es el logotipo; el área «Inicio» lleva a su propio espacio
  await page.getByRole("navigation", { name: "Áreas" }).waitFor();
  assert.equal(await page.getByRole("banner").locator("a[href='/']").count(), 1);
  const area = page.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Inicio", exact: true });
  assert.equal(await area.getAttribute("href"), `/a/${ids["Inicio"]}`);
  await area.click();
  await page.waitForURL(`**/a/${ids["Inicio"]}`);
  await esperar(() => logo.getAttribute("aria-current"), null, "dentro de un área ya no");
  await logo.click();
  await page.waitForURL((u) => u.pathname === "/");
  await esperar(() => logo.getAttribute("aria-current"), "page", "de vuelta en el inicio");

  // en la paleta, la página de inicio y el área con ese nombre salen aparte, cada una con su marca
  await page.getByRole("button", { name: /Buscar o hacer algo/ }).click();
  const paleta = page.getByRole("dialog", { name: "Buscar o hacer algo" });
  await paleta.getByRole("combobox").fill("inicio");
  const opciones = await paleta.getByRole("option").allInnerTexts();
  assert.ok(opciones.some((t) => /Inicio/.test(t) && /Página/.test(t)), opciones.join("|"));
  assert.ok(opciones.some((t) => /Inicio/.test(t) && /Área/.test(t)), opciones.join("|"));
  await contexto.close();
});

test("computadora: arrastrar y mover con teclado; el orden persiste, vale en otro navegador y es de cada cuenta", async () => {
  const ana = await persona("orden");
  await crear(ana.page, ["Taller", "Finanzas", "Casa", "Libros"]);
  await ana.page.reload();
  await esperar(() => enBarra(ana.page), ["Taller", "Finanzas", "Casa", "Libros"], "orden de creación");

  // lo que pidió su dueño: Finanzas al principio (arrastrando) y Casa en segundo lugar (con teclado)
  const barra = ana.page.getByRole("navigation", { name: "Áreas" });
  await arrastrarConRaton(ana.page, barra.getByRole("link", { name: "Finanzas" }), barra.getByRole("link", { name: "Taller" }));
  await esperar(() => enBarra(ana.page), ["Finanzas", "Taller", "Casa", "Libros"], "tras arrastrar");
  assert.equal(new URL(ana.page.url()).pathname, "/", "arrastrar no abre el enlace");
  await barra.getByRole("link", { name: "Casa" }).focus();
  await ana.page.keyboard.press("Alt+Shift+ArrowLeft");
  await esperar(() => enBarra(ana.page), ["Finanzas", "Casa", "Taller", "Libros"], "tras el teclado");
  await ana.page.getByRole("status").filter({ hasText: "Casa, posición 2 de 4" }).waitFor({ state: "attached" });
  assert.equal(await ana.page.evaluate(() => document.activeElement?.textContent?.trim()), "Casa", "el foco sigue en la pieza");
  await esperar(() => guardado(ana.page), ["Finanzas", "Casa", "Taller", "Libros"], "guardado en el servidor");

  await ana.page.reload();
  await esperar(() => enBarra(ana.page), ["Finanzas", "Casa", "Taller", "Libros"], "tras recargar");

  // otro navegador de la misma cuenta
  const otro = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const pagina = await otro.newPage();
  await entrar(pagina, ana.usuario);
  await esperar(() => enBarra(pagina), ["Finanzas", "Casa", "Taller", "Libros"], "otro dispositivo");
  // y el inicio y la paleta siguen el mismo orden
  await pagina.locator(".vistazo h2").first().waitFor();
  assert.deepEqual((await pagina.locator(".vistazo h2").allInnerTexts()).slice(0, 2), ["Finanzas", "Casa"]);

  // otra cuenta, con los mismos nombres, no hereda nada
  const beto = await persona("otro");
  await crear(beto.page, ["Taller", "Finanzas", "Casa", "Libros"]);
  await beto.page.reload();
  await esperar(() => enBarra(beto.page), ["Taller", "Finanzas", "Casa", "Libros"], "la otra cuenta conserva el suyo");
  await Promise.all([ana.contexto.close(), otro.close(), beto.contexto.close()]);
});

test("computadora: lo que no cabe va a «Más» en el mismo orden y se puede subir a la barra", async () => {
  const { contexto, page } = await persona("mas", { width: 1180, height: 700 });
  const nombres = ["Cocina grande", "Taller de madera", "Finanzas personales", "Viajes largos", "Lectura pendiente", "Casa de la playa"];
  await crear(page, nombres);
  await page.reload();
  const barra = page.getByRole("navigation", { name: "Áreas" });
  const mas = barra.locator("summary");
  await mas.waitFor();
  const visibles = await enBarra(page);
  assert.ok(visibles.length > 0 && visibles.length < nombres.length, visibles.join("|"));
  assert.deepEqual(visibles, nombres.slice(0, visibles.length));
  await mas.click();
  const enMenu = await barra.locator(".menu-mas a").allInnerTexts();
  assert.deepEqual(enMenu, nombres.slice(visibles.length));
  const ultima = nombres.at(-1)!;
  await page.getByRole("button", { name: `Poner ${ultima} en la barra` }).click();
  await esperar(() => enBarra(page).then((v) => v.includes(ultima)), true, "la última pasó a la barra");
  await esperar(() => guardado(page).then((l) => l.indexOf(ultima)), visibles.length - 1, "guardado en el servidor");
  await contexto.close();
});

test("teléfono: «Inicio» sigue abajo; la hoja «Áreas» ordena con el dedo y con Subir y Bajar, y persiste", async () => {
  const ana = await persona("dedo", { width: 390, height: 844 }, true);
  await crear(ana.page, ["Taller", "Finanzas", "Casa", "Inicio"]);
  await ana.page.reload();
  const abajo = ana.page.getByRole("navigation", { name: "Principal" });
  await abajo.getByRole("link", { name: "Inicio" }).waitFor();
  assert.equal(await ana.page.getByRole("navigation", { name: "Áreas" }).isVisible(), false, "la barra de arriba no sale en el teléfono");
  await abajo.getByRole("button", { name: "Áreas" }).click();
  const hoja = ana.page.getByRole("dialog", { name: "Áreas" });
  await esperar(() => enHoja(ana.page), ["Taller", "Finanzas", "Casa", "Inicio"], "orden inicial");
  assert.ok((await hoja.getByRole("link", { name: /^Inicio/ }).innerText()).includes("Área"), "un área con ese nombre lleva la marca «Área»");
  await hoja.getByRole("button", { name: "Ordenar" }).click();

  // las asas y los botones miden 44 px
  const asa = hoja.getByRole("button", { name: "Mover Finanzas" });
  const caja = (await asa.boundingBox())!;
  assert.ok(caja.width >= 44 && caja.height >= 44, JSON.stringify(caja));
  assert.ok((await hoja.getByRole("button", { name: "Subir Casa" }).boundingBox())!.height >= 44);

  // con el dedo: Finanzas arriba del todo
  const primera = (await hoja.getByRole("button", { name: "Mover Taller" }).boundingBox())!;
  await arrastrarConDedo(ana.contexto, ana.page, asa, primera.y + 4);
  await esperar(() => enHoja(ana.page), ["Finanzas", "Taller", "Casa", "Inicio"], "tras arrastrar con el dedo");
  // y Casa al segundo lugar con «Subir»
  await hoja.getByRole("button", { name: "Subir Casa" }).click();
  await esperar(() => enHoja(ana.page), ["Finanzas", "Casa", "Taller", "Inicio"], "tras Subir");
  await hoja.getByRole("status").filter({ hasText: "Casa, posición 2 de 4" }).waitFor({ state: "attached" });
  await esperar(() => guardado(ana.page), ["Finanzas", "Casa", "Taller", "Inicio"], "guardado en el servidor");

  await ana.page.reload();
  await abajo.getByRole("button", { name: "Áreas" }).click();
  await esperar(() => enHoja(ana.page), ["Finanzas", "Casa", "Taller", "Inicio"], "tras recargar");
  assert.equal(await ana.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nada más ancho que la pantalla");

  const otro = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pagina = await otro.newPage();
  await entrar(pagina, ana.usuario);
  await pagina.getByRole("navigation", { name: "Principal" }).getByRole("button", { name: "Áreas" }).click();
  await esperar(() => enHoja(pagina), ["Finanzas", "Casa", "Taller", "Inicio"], "otro dispositivo");
  await Promise.all([ana.contexto.close(), otro.close()]);
});
