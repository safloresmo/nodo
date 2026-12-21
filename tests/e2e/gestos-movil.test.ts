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
