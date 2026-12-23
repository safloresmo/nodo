import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { xmlDeEjemplo } from "../../modules/trabajo/test/recibo-ejemplo.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const panel = (page: Page) => page.getByRole("region", { name: "Recibos de nómina" });

/** Los campos que abren el teclado y miden menos de 16 px, los controles de menos de 44 px y lo que se sale de la pantalla. */
const medidas = (page: Page) =>
  page.evaluate(() => {
    const visibles = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().width > 2 && e.closest("[inert]") === null);
    return {
      campos: visibles(".nomina input:not(.nomina-archivo), .nomina select").map((e) => ({ campo: e.id || e.tagName, px: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.px < 16),
      controles: visibles(".nomina .boton, .nomina input:not(.nomina-archivo), .nomina select, .nomina summary").map((e) => ({ boton: (e.textContent ?? "").trim().slice(0, 30) || e.tagName, alto: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...document.body.querySelectorAll<HTMLElement>(".nomina, .nomina *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.classList.contains("nomina-archivo")).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    };
  });

test("desde el teléfono: el tablero Nómina dice cómo empezar, se captura un recibo a mano, se sube un XML y los totales cuadran", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("nom"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", motivo: "prueba" });

  // sin recibos: el estado vacío dice cómo empezar y no hay ceros
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Nómina", exact: true }).click();
  await page.getByText(/Aún no hay recibos: captura uno, sube su XML/).first().waitFor();
  await panel(page).waitFor();
  assert.equal(await page.getByText("$0.00", { exact: true }).count(), 0, "no hay ceros sin recibos");

  // el ejercicio de un recibo es el año de su fecha de pago: se toma el año de «hoy» según el servidor, para que la prueba no dependa de la fecha
  const anio = Number((await accion<{ hoy: string }>(page, "trabajo.resumen_trabajo", { area, campos: ["totales"] })).hoy.slice(0, 4));
  // capturarlo a mano: el recibo semanal de ejemplo
  await panel(page).getByRole("button", { name: "Capturarlo a mano" }).click();
  const hace = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date(Date.now() - n * 86_400_000));
  await panel(page).getByLabel("Periodo: del").fill(hace(14));
  await panel(page).getByLabel("Periodo: al").fill(hace(8));
  await panel(page).getByLabel("Fecha de pago").fill(`${anio}-03-01`);
  const grupo = (nombre: string) => panel(page).getByRole("group", { name: nombre });
  await grupo("Percepción 1").getByLabel("Gravado").fill("2000.00");
  await panel(page).getByRole("button", { name: "Añadir una percepción" }).click();
  await grupo("Percepción 2").getByLabel("Tipo (clave)").fill("030");
  await grupo("Percepción 2").getByLabel("Concepto").fill("Bono de comedor");
  await grupo("Percepción 2").getByLabel("Gravado").fill("100.00");
  await grupo("Percepción 2").getByLabel("Exento").fill("400.00");
  await grupo("Descuento 1").getByLabel("Importe").fill("180.00");
  await grupo("Descuento 2").getByLabel("Importe").fill("60.00");
  await panel(page).getByRole("button", { name: "Añadir un descuento" }).click();
  await grupo("Descuento 3").getByLabel("Tipo (clave)").fill("004");
  await grupo("Descuento 3").getByLabel("Concepto").fill("Fondo de ahorro 10%");
  await grupo("Descuento 3").getByLabel("Importe").fill("200.00");
  await grupo("Descuento 3").getByLabel("Se suma como").selectOption("ahorro");
  await panel(page).getByText(/Bruto \$2,500\.00 · descuentos \$440\.00 · neto \$2,060\.00/).waitFor();
  const m = await medidas(page);
  assert.deepEqual(m.campos, [], "campos de menos de 16 px");
  assert.deepEqual(m.controles, [], "controles de menos de 44 px");
  assert.ok(m.ancho <= m.ventana, `más ancho que la pantalla (${m.ancho} > ${m.ventana}) por ${m.culpables.join(", ")}`);
  await panel(page).getByRole("button", { name: "Guardar el recibo" }).click();
  await page.locator(".aviso.ver").getByText("Recibo guardado: $2,060.00 netos").waitFor();

  // el recibo queda en la lista con su desglose, y el tablero lo cuenta
  await panel(page).getByText(/1 recibo · bruto \$2,500\.00 · ISR retenido \$180\.00 · neto \$2,060\.00/).waitFor();
  await panel(page).locator("summary").first().click();
  await panel(page).locator(".nomina-tabla").getByText("Bono de comedor").waitFor();
  await panel(page).getByText(/exento \$400\.00/).waitFor();
  await page.getByText("$2,060.00").first().waitFor();

  // otro recibo, de un XML: el archivo se lee en el navegador y la acción lo valida
  const xml = xmlDeEjemplo({ reemplazar: [['FechaPago="2026-12-18"', `FechaPago="${anio - 1}-06-13"`], ['FechaInicialPago="2026-12-07"', `FechaInicialPago="${anio - 1}-06-02"`], ['FechaFinalPago="2026-12-13"', `FechaFinalPago="${anio - 1}-06-08"`]] });
  await panel(page).locator('input[type="file"]').setInputFiles({ name: "recibo.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await page.locator(".aviso.ver").getByText("Recibo importado: $2,060.00 netos").waitFor();
  // el mismo XML otra vez no se duplica y lo dice
  await panel(page).locator('input[type="file"]').setInputFiles({ name: "recibo.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await page.locator(".aviso.ver").getByText(/ya está registrado/).waitFor();
  // y uno hostil se rechaza sin escribir nada
  await panel(page).locator('input[type="file"]').setInputFiles({ name: "malo.xml", mimeType: "text/xml", buffer: Buffer.from('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a v="&x;"/>') });
  await page.waitForTimeout(800);
  const dicho = await page.locator(".aviso.ver").innerText();
  assert.match(dicho, /no se pudo leer el XML/i, dicho);

  const n = (await accion<any>(page, "trabajo.nomina", { area, anio })).empleos[0];
  assert.ok(n.por_periodo.length >= 1);
  const viejo = (await accion<any>(page, "trabajo.nomina", { area, anio: anio - 1 })).empleos[0];
  assert.deepEqual([viejo.acumulado.recibos, viejo.acumulado.isr_retenido, viejo.acumulado.neto], [1, "180.00", "2060.00"]);
  const m2 = await medidas(page);
  assert.deepEqual(m2.controles, [], "controles de menos de 44 px");
  assert.deepEqual(m2.culpables, []);
  await ctx.close();
});

test("un área de Trabajo sin la parte de nómina ofrece activarla con un toque y el tablero aparece", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("nom"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Restaurante", moneda: "MXN", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await page.getByRole("button", { name: "Activar la nómina" }).click();
  await page.locator(".aviso.ver").getByText(/ya tienes el tablero «Nómina»/).waitFor();
  await page.getByRole("link", { name: "Nómina", exact: true }).waitFor();
  // la pestaña y el aviso llegan un pintado antes de que se vaya la oferta: se espera a que desaparezca
  await page.getByRole("button", { name: "Activar la nómina" }).waitFor({ state: "detached" });
  await ctx.close();
});
