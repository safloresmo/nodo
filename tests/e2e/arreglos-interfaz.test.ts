import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { sembrarTodo, type Sembrado } from "./datos-ricos.ts";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Arreglos de la auditoría de interfaz en un teléfono, con datos de muestra.

let entorno: Entorno;
let sembrado: Sembrado;
let page: Page;

before(async () => {
  entorno = await levantar();
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("arr"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  sembrado = await sembrarTodo(page);
});
after(() => entorno?.parar());

const tablero = (modulo: string, nombre: string) => `/a/${sembrado.areas[modulo]}/${sembrado.tableros[modulo]!.find((t) => t.nombre === nombre)!.tablero}`;
const alto = (selector: string) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().height);

test("Tus cuentas dice la clase con su nombre y no la clave interna", async () => {
  await page.goto(tablero("finanzas", "Inversiones"));
  await page.getByText("Tus cuentas: toca una").waitFor();
  const texto = await page.locator("main").innerText();
  assert.doesNotMatch(texto, /\b(prestamo|credito|ahorro|retiro|inversion|corriente|efectivo)\s*MXN/);
  assert.match(texto, /Préstamo/);
  assert.match(texto, /Tarjeta/);
});

test("Lo que vence ordena todo por fecha, con los pagos de tarjeta en su lugar", async () => {
  await page.goto(`/a/${sembrado.areas.finanzas}/vence`);
  await page.locator(".vc-hoja").filter({ hasText: "pago estimado" }).first().waitFor();
  const fechas = await page.locator(".vc-hoja time").evaluateAll((ts) => ts.map((t) => (t as HTMLTimeElement).dateTime));
  assert.ok(fechas.length >= 2);
  assert.deepEqual(fechas, [...fechas].sort());
});

test("las zonas táctiles de la cuenta y del inicio miden 44 px", async () => {
  await page.goto("/");
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  assert.ok((await alto(".vistazo > header h2 a")) >= 44);
  await page.goto("/yo/datos");
  assert.ok((await alto("a:has-text('aviso de privacidad')")) >= 44);
  await page.goto("/yo/seguridad");
  assert.ok((await alto(".casilla-linea input")) >= 44);
});

test("Perfil muestra una sola vez el nombre que es igual al usuario", async () => {
  await page.goto("/yo");
  await page.getByRole("heading", { name: "Tu cuenta" }).waitFor();
  assert.equal(await page.locator(".fila", { hasText: /^Usuario/ }).count(), 0);
  assert.equal(await page.locator(".hoja strong").count(), 1);
});

test("los mapas de calor dicen la unidad de lo más fuerte", async () => {
  await page.goto(tablero("salud", "Entrenamiento"));
  await page.getByText(/El más fuerte: [\d.,]+ min/).first().waitFor();
  await page.goto(tablero("proyectos", "Mis proyectos"));
  await page.getByText(/El más fuerte: [\d.,]+ h/).first().waitFor();
});
