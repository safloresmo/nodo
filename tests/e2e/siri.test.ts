import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// La página «Siri» de Yo › Conectar, a 390 de ancho: solo se arma desde un iPhone.
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("en un iPhone se crea la llave y se copian los pasos de cada atajo; en otro aparato dice dónde abrirla", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE });
  await contexto.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("siri"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  for (const [id, entrada] of [["finanzas.crear_finanzas", {}], ["casa.crear_casa", {}], ["proyectos.crear_proyectos", {}]] as const) await accion(page, id, { espacio, motivo: "prueba", ...entrada });

  await page.goto("/yo");
  await page.getByRole("link", { name: /Siri/ }).click();
  await page.getByRole("heading", { name: "Siri", level: 1 }).waitFor();
  // sin enlace de iCloud todavía: solo los pasos a mano
  assert.equal(await page.getByRole("link", { name: "Agregar el atajo" }).count(), 0);
  assert.ok(await page.getByText("Dictar texto").first().isVisible());
  assert.ok(await page.getByText("Obtener valor del diccionario").first().isVisible());

  await page.getByRole("button", { name: "Crear la llave" }).click();
  await page.getByText("Cópiala ahora").waitFor();
  const llave = (await page.locator("pre").first().textContent())!.trim();
  assert.match(llave, /^nodo_/);
  assert.ok((await page.locator("pre").allTextContents()).some((t) => t.includes(`Bearer ${llave}`)));

  // el interruptor solo cambia el cuerpo de «Mi día en Nodo»
  const cuerpoDia = () => page.locator("pre").filter({ hasText: '"detalle"' }).textContent();
  assert.match((await cuerpoDia())!, /"detalle": false/);
  await page.getByRole("switch", { name: /Decir montos y salud en voz alta/ }).check();
  assert.match((await cuerpoDia())!, /"detalle": true/);
  assert.match((await page.locator("pre").filter({ hasText: '"frase"' }).textContent())!, /"frase": "TEXTO_DICTADO"/);

  // la llave funciona y la frase dictada llega a «Por confirmar»
  const r = await page.request.post("/api/v1/acciones/nucleo.dictar", { headers: { authorization: `Bearer ${llave}` }, data: { frase: "Gasté ochenta pesos en tacos." } });
  assert.equal((await r.json()).hecho, true);

  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, "no se sale de la pantalla");

  const otro = await (await entorno.contexto({ viewport: { width: 1280, height: 800 } })).newPage();
  await registrarse(otro, usuarioNuevo("siri2"));
  await otro.getByRole("heading", { name: "Inicio" }).waitFor();
  await otro.goto("/siri");
  await otro.getByText("Siri se conecta desde el iPhone").waitFor();
  assert.equal(await otro.getByRole("button", { name: "Crear la llave" }).count(), 0);
});
