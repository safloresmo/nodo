import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// La página «Apple Salud» de Yo › Conectar, a 390 de ancho: solo se arma desde un iPhone.
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("en un iPhone se crea la llave de Salud y el atajo guarda lo de ayer; en otro aparato dice dónde abrirla", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: IPHONE });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("applesalud"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  await accion(page, "salud.crear_salud", { espacio, motivo: "prueba" });

  await page.goto("/yo");
  await page.getByRole("link", { name: /Apple Salud/ }).click();
  await page.getByRole("heading", { name: "Apple Salud", level: 1 }).waitFor();
  assert.ok(await page.getByText("Buscar muestras de salud").first().isVisible());
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/apple-salud-390.png`, fullPage: true });
  await page.getByRole("button", { name: "Crear la llave" }).click();
  await page.getByText("Cópiala ahora").waitFor();
  const llave = (await page.locator("pre").first().textContent())!.trim();
  assert.match(llave, /^nodo_/);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/apple-salud-llave-390.png`, fullPage: true });
  assert.ok((await page.locator("pre").allTextContents()).some((t) => t.includes(`Bearer ${llave}`)));

  const r = await page.request.post("/api/v1/acciones/salud.desde_apple_salud", { headers: { authorization: `Bearer ${llave}` }, data: { motivo: "Atajo de Apple Salud", pasos: "8,123", sueno_horas: "7.5", hrv: "" } });
  const cuerpo = await r.json();
  assert.match(cuerpo.frase ?? JSON.stringify(cuerpo), /^Guardé 8,123 pasos y 7 h 30 min de sueño del \d+ \w+$/);
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, "no se sale de la pantalla");

  const otro = await (await entorno.contexto({ viewport: { width: 1280, height: 800 } })).newPage();
  await registrarse(otro, usuarioNuevo("applesalud2"));
  await otro.getByRole("heading", { name: "Inicio" }).waitFor();
  await otro.goto("/apple-salud");
  await otro.getByText("El atajo se arma en el iPhone").waitFor();
  assert.equal(await otro.getByRole("button", { name: "Crear la llave" }).count(), 0);
});
