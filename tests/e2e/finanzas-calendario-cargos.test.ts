import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El reloj fijo: miércoles 23 de diciembre de 2026, también en el navegador.
const HOY = new Date("2026-12-23T16:00:00Z");
const CAPTURAS = process.env.CAPTURAS_CALENDARIO;
let entorno: Entorno;
before(async () => { entorno = await levantar({ ahora: () => HOY }); });
after(() => entorno?.parar());

// las pestañas de Finanzas ya miden 36 px y corren en el borde: no son de este calendario
const propias = async (page: Page) => (await revisarPantalla(page, { telefono: true })).filter((f) => f.startsWith("desborda") || !/«(?!Mes)|^fuera A$/.test(f));

// pausa la hoja a mitad del curl y la fotografía
async function congelar(page: Page, tema: string) {
  await page.evaluate(() => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = 120; }));
  await page.locator(".cc").screenshot({ path: `${CAPTURAS}/nodo-${tema}-curl.png` });
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
}

async function abrir(reducido: boolean, mismoDia = false): Promise<Page> {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, reducedMotion: reducido ? "reduce" : "no-preference" });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(HOY);
  await registrarse(page, usuarioNuevo(reducido ? "calr" : "cal"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const cuenta = (await accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, unidad: "pesos", motivo: "cuenta" })).registro;
  const cargo = (nombre: string, monto: string, frecuencia: string, siguiente: string) =>
    accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.recurrentes, datos: { nombre, monto, moneda: "MXN", frecuencia, siguiente_fecha: siguiente, cuenta, estado: "activo" }, unidad: "pesos", motivo: "prueba" });
  await cargo("Netflix", "200.00", "mensual", "2026-12-28");
  await cargo("Spotify", "150.00", "mensual", "2026-12-31");
  await cargo("Dominio", "240.00", "anual", "2027-03-10");
  if (mismoDia) await cargo("Gimnasio", "500.00", "mensual", "2026-12-28");
  await page.goto(`/a/${f.area}/finanzas/suscripciones`);
  await page.getByRole("heading", { name: "Calendario de cargos" }).waitFor();
  return page;
}

test("Calendario de cargos: cada logotipo en su día, pasar de mes cambia la cifra y la lista, y volver regresa", async () => {
  const page = await abrir(false);
  const vivo = page.locator(".cc-total [aria-live]");
  await vivo.getByText("Te falta pagar este mes: $350.00").waitFor();
  assert.equal(await page.locator(".cm-dia .cc-marca").count(), 2);
  await page.getByRole("cell", { name: /28 de diciembre: Netflix \$200\.00/ }).waitFor({ state: "attached" });
  assert.equal(await page.locator(".cm-dia.hoy").count(), 1);
  assert.equal(await page.getByRole("button", { name: "Mes anterior" }).isDisabled(), true);
  assert.deepEqual(await propias(page), []);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/nodo-claro-diciembre.png`, fullPage: true });
  assert.equal(await page.locator(".cm-tabla tbody tr").count(), 5);

  await page.getByRole("button", { name: "Mes siguiente" }).click();
  // mientras dura, la hoja vieja está encima, doblándose
  await page.locator(".cm-pagina.capa").waitFor({ state: "attached" });
  if (CAPTURAS) await congelar(page, "claro");
  await page.locator(".cm-pagina.capa").waitFor({ state: "detached" });
  await vivo.getByText("Vence en enero: $350.00").waitFor();
  await page.locator(".cc-fila").filter({ hasText: "Netflix" }).getByText(/28 ene/).waitFor();
  assert.equal(await page.locator(".cc-fila").count(), 2);
  assert.equal(await page.locator(".cm-dia.hoy").count(), 0);
  assert.deepEqual(await propias(page), []);

  await page.getByRole("button", { name: "Mes siguiente" }).click();
  await vivo.getByText("Vence en febrero: $350.00").waitFor();
  await page.locator(".cm-pagina.capa").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Mes anterior" }).click();
  await vivo.getByText("Vence en enero: $350.00").waitFor();
  await page.locator(".cm-pagina.capa").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Mes anterior" }).click();
  await vivo.getByText("Te falta pagar este mes: $350.00").waitFor();
  await page.locator(".cc-fila").filter({ hasText: "Spotify" }).getByText("$150.00").waitFor();
  if (CAPTURAS) {
    await page.locator(".cm-pagina.capa").waitFor({ state: "detached" });
    await page.evaluate(() => { document.documentElement.dataset.tema = "oscuro"; });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${CAPTURAS}/nodo-oscuro-diciembre.png`, fullPage: true });
    await page.getByRole("button", { name: "Mes siguiente" }).click();
    await page.locator(".cm-pagina.capa").waitFor({ state: "attached" });
    await congelar(page, "oscuro");
  }
  await page.context().close();
});

test("Calendario de cargos con movimiento reducido: el mes cambia sin hoja que se doble", async () => {
  const page = await abrir(true);
  await page.getByRole("button", { name: "Mes siguiente" }).click();
  await page.locator(".cc-total [aria-live]").getByText("Vence en enero: $350.00").waitFor();
  assert.equal(await page.locator(".cm-pagina.capa").count(), 0);
  await page.getByRole("button", { name: "Mes anterior" }).click();
  await page.locator(".cc-total [aria-live]").getByText("Te falta pagar este mes: $350.00").waitFor();
  assert.deepEqual(await propias(page), []);
  await page.context().close();
});

test("dos cobros el mismo día se ven los dos, sin que uno tape al otro", async () => {
  const page = await abrir(false, true);
  const marcas = page.locator(".cm-dia .cc-marca.junta");
  await page.getByRole("cell", { name: /28 de diciembre: .*Netflix.*Gimnasio|28 de diciembre: .*Gimnasio.*Netflix/ }).waitFor({ state: "attached" });
  assert.equal(await marcas.count(), 2);
  const [a, b] = [(await marcas.nth(0).boundingBox())!, (await marcas.nth(1).boundingBox())!];
  if (process.env.CAPTURAS) await page.locator(".cm-hoja").screenshot({ path: `${process.env.CAPTURAS}/mismo-dia.png` });
  assert.ok(Math.abs(b.x - a.x) >= 20, `los logos se separan ${Math.round(Math.abs(b.x - a.x))} px`);
  await page.close();
});
