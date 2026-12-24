import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Un deslizamiento con el dedo, con eventos táctiles reales del navegador. */
async function deslizar(page: Page, de: [number, number], a: [number, number]) {
  const cdp = await page.context().newCDPSession(page);
  const punto = (p: [number, number]) => [{ x: p[0], y: p[1] }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: punto(de) });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: punto([de[0] + ((a[0] - de[0]) * i) / 8, de[1] + ((a[1] - de[1]) * i) / 8]) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("en el teléfono se desliza entre tableros y desde el borde se vuelve atrás", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  // el atrás del borde es solo de la app instalada
  await contexto.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("gestos"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Gestos", motivo: "prueba" });
  const { tablero: uno } = await accion(page, "nucleo.crear_tablero", { area, nombre: "Uno", definicion: { bloques: [] }, motivo: "prueba" });
  const { tablero: dos } = await accion(page, "nucleo.crear_tablero", { area, nombre: "Dos", definicion: { bloques: [] }, motivo: "prueba" });
  await page.goto(`/a/${area}/${uno}`);
  await page.getByRole("link", { name: "Dos" }).waitFor();
  const ruta = () => new URL(page.url()).pathname;

  await deslizar(page, [300, 400], [80, 405]);
  await page.waitForURL(`**/a/${area}/${dos}`);
  // en el último tablero no hay otro a la izquierda
  await deslizar(page, [300, 400], [80, 405]);
  await page.waitForTimeout(300);
  assert.equal(ruta(), `/a/${area}/${dos}`);
  // un movimiento vertical no cambia de tablero
  await deslizar(page, [200, 600], [205, 300]);
  await page.waitForTimeout(300);
  assert.equal(ruta(), `/a/${area}/${dos}`);

  // cambiar de tablero reemplaza la entrada: el atrás sale del área en vez de volver al tablero anterior
  await deslizar(page, [10, 400], [300, 405]);
  await page.waitForURL((u) => !u.pathname.startsWith(`/a/${area}`));
  await contexto.close();
});

test("en el teléfono la hoja de Áreas se cierra al bajarla, el título de la barra queda centrado y los botones de la barra se tocan bien", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 375, height: 553 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("hojas"));
  await page.waitForURL("**/");
  await page.goto("/yo");
  await page.getByRole("heading", { name: "Yo" }).waitFor();
  await page.evaluate(() => { document.body.style.minHeight = "3000px"; scrollTo(0, 400); });
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".titulo-compacto")!).visibility === "visible");
  const t = (await page.locator(".titulo-compacto").evaluate((e) => {
    const r = document.createRange();
    r.selectNodeContents(e);
    const b = r.getBoundingClientRect();
    return { centro: b.left + b.width / 2, ancho: e.scrollWidth, caja: e.clientWidth };
  }));
  assert.ok(Math.abs(t.centro - 375 / 2) <= 2, `título descentrado: ${t.centro}`);
  assert.ok(t.ancho <= t.caja, "el título se corta");
  const ocultar = (await page.locator(".barra-superior .ocultar").boundingBox())!;
  const tema = (await page.locator(".barra-superior .tema").boundingBox())!;
  assert.ok(ocultar.width >= 44 && ocultar.height >= 44 && tema.width >= 44 && tema.height >= 44);
  assert.ok(tema.x - (ocultar.x + ocultar.width) >= 8, "los botones se tocan");
  assert.equal(await page.locator(".marca").evaluate((e) => getComputedStyle(e, "::after").content), "none");

  await page.locator("nav.abajo").getByRole("button", { name: "Áreas" }).click();
  const hoja = page.getByRole("dialog", { name: "Áreas" });
  await hoja.waitFor();
  await deslizar(page, [200, 300], [205, 520]);
  await hoja.waitFor({ state: "hidden" });
  await contexto.close();
});

test("en el teléfono «Crear tablero» se cierra al bajar la hoja y el borde izquierdo vuelve atrás aun sobre un carrusel", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await contexto.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("crear"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Hojas", motivo: "prueba" });
  const { tablero } = await accion(page, "nucleo.crear_tablero", { area, nombre: "Uno", definicion: { bloques: [] }, motivo: "prueba" });
  await page.goto("/yo");
  await page.goto(`/a/${area}/${tablero}`);
  await page.getByRole("navigation", { name: "Tableros" }).waitFor();
  assert.notEqual(await page.getByRole("navigation", { name: "Tableros" }).getAttribute("data-pestanas"), null);

  // un carrusel pegado al borde no se come el gesto de atrás
  await page.evaluate(() => {
    const c = document.createElement("div");
    c.style.cssText = "overflow-x:auto;width:100%;height:120px;display:flex";
    c.innerHTML = '<div style="flex:none;width:1200px;height:100px;background:#ccc"></div>';
    document.getElementById("contenido")!.prepend(c);
  });
  await deslizar(page, [10, 150], [300, 155]);
  await page.waitForURL((u) => !u.pathname.startsWith(`/a/${area}`));
  await page.goBack();
  await page.goto(`/a/${area}/${tablero}`);

  const { area: vacia } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Vacía", motivo: "prueba" });
  await page.goto(`/a/${vacia}`);
  await page.getByRole("button", { name: "Crear tablero en blanco" }).click();
  const hoja = page.getByRole("dialog", { name: "Crear tablero" });
  await hoja.waitFor();
  const caja = (await hoja.boundingBox())!;
  await deslizar(page, [caja.x + caja.width / 2, caja.y + 12], [caja.x + caja.width / 2 + 3, caja.y + caja.height + 80]);
  await hoja.waitFor({ state: "hidden" });
  await contexto.close();
});

test("en el teléfono se desliza entre las páginas de Salud, que dibuja sus propias pestañas", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("gsalud"));
  await page.getByRole("button", { name: /^Salud/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+\/salud\/hoy$/);
  const area = page.url().split("/a/")[1]!.split("/")[0]!;
  await page.getByRole("link", { name: "Peso", exact: true }).waitFor();
  await deslizar(page, [300, 500], [80, 505]);
  await page.waitForURL(`**/a/${area}/salud/peso`);
  await deslizar(page, [80, 500], [300, 505]);
  await page.waitForURL(`**/a/${area}/salud/hoy`);
  await contexto.close();
});
