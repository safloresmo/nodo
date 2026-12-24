import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El panel «Energía» de Casa: vacío, con un recibo y con dos años de recibos de luz, agua y gas, en teléfono y escritorio, claro y oscuro.

const CAPTURAS = process.env.CAPTURAS ?? "";
let entorno: Entorno;
let page: Page;
let espacio = "";
const errores: string[] = [];
const M = { motivo: "prueba" };

before(async () => {
  entorno = await levantar();
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await contexto.newPage();
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("ener"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  espacio = await espacioPersonal(page);
});
after(() => entorno?.parar());

const panel = () => page.getByRole("region", { name: "Energía" });
const casa = async (nombre: string) => (await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre, ...M })).area;
const pago = (area: string, vencimiento: string, fecha: string, monto: string, consumo?: number) => accion(page, "casa.cumplir_vencimiento", { area, vencimiento, fecha, monto, ...(consumo !== undefined ? { consumo } : {}), ...M });

/** Las cuatro vistas: teléfono y escritorio, claro y oscuro; sin desbordar a los lados. */
async function ver(area: string, nombre: string) {
  for (const [ancho, alto, vista] of [[390, 844, "390"], [1280, 900, "1280"]] as const) {
    for (const tema of ["light", "dark"] as const) {
      await page.setViewportSize({ width: ancho, height: alto });
      await page.emulateMedia({ colorScheme: tema });
      await page.goto(`/a/${area}`);
      await panel().waitFor();
      await panel().scrollIntoViewIfNeeded();
      const desborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(desborde <= 1, `${nombre} ${vista} ${tema}: se sale ${desborde}px`);
      if (CAPTURAS) await panel().screenshot({ path: `${CAPTURAS}/casa-energia-${nombre}-${vista}-${tema === "dark" ? "oscuro" : "claro"}.png` });
    }
  }
}

test("sin recibos el panel dice qué hacer y trae su medidor", async () => {
  const area = await casa("Casa vacía");
  await page.goto(`/a/${area}`);
  await panel().getByText("Aquí verás cuánto gastas de luz, agua y gas.").waitFor();
  assert.equal(await panel().locator("svg.casa-medidor").count(), 1);
  await ver(area, "vacio");
});

test("con un recibo pagado desde la pantalla dice lo pagado y la gráfica tiene su barra", async () => {
  const area = await casa("Casa de uno");
  const luz = await accion<{ vencimiento: string }>(page, "casa.registrar_vencimiento", { area, concepto: "Luz CFE", fecha: "2026-12-30", pago: true, cada_meses: 2, servicio: "Luz", ...M });
  await page.goto(`/a/${area}`);
  await page.getByRole("button", { name: "Pagado: Luz CFE" }).click();
  await page.getByLabel("Cuánto fue de Luz CFE").fill("460");
  await page.getByLabel(/Cuánto consumiste \(kWh\)/).fill("230");
  await page.getByRole("button", { name: "Guardar pago" }).click();
  await panel().getByText(/pagaste \$460\.00 de luz\./).waitFor();
  await panel().getByText("Cada kWh").waitFor();
  assert.ok(luz.vencimiento);
  await ver(area, "uno");
});

test("con dos años de recibos compara con el mismo bimestre del año pasado y cambia de servicio", async () => {
  const area = await casa("Casa de dos años");
  const luz = await accion<{ vencimiento: string }>(page, "casa.registrar_vencimiento", { area, concepto: "Luz CFE", fecha: "2027-01-10", pago: true, cada_meses: 2, servicio: "Luz", ...M });
  const agua = await accion<{ vencimiento: string }>(page, "casa.registrar_vencimiento", { area, concepto: "Agua", fecha: "2027-01-10", pago: true, cada_meses: 2, servicio: "Agua", ...M });
  const gas = await accion<{ vencimiento: string }>(page, "casa.registrar_vencimiento", { area, concepto: "Gas", fecha: "2027-01-10", pago: true, cada_meses: 1, servicio: "Gas", unidad: "litros", ...M });
  const meses = ["2025-02-10", "2025-04-10", "2025-06-10", "2025-08-10", "2025-10-10", "2025-12-10", "2026-02-10", "2026-04-10", "2026-06-10", "2026-08-10", "2026-10-10", "2026-12-10"];
  for (const [i, f] of meses.entries()) {
    await pago(area, luz.vencimiento, f, String(380 + i * 12 + (i % 3) * 20), 190 + i * 5);
    await pago(area, agua.vencimiento, f, String(150 + (i % 4) * 15), 9 + (i % 4));
  }
  for (const f of ["2026-10-05", "2026-11-05", "2026-12-05"]) await pago(area, gas.vencimiento, f, "310", 62);
  await page.goto(`/a/${area}`);
  await panel().getByText(/pagaste \$\d[\d,.]+ de luz, \d+ % (más|menos) que el mismo bimestre del año pasado\./).waitFor();
  await panel().getByRole("button", { name: "Agua" }).click();
  await panel().getByText(/de agua, .* que el mismo bimestre del año pasado/).waitFor();
  await panel().getByRole("button", { name: "Gas" }).click();
  await panel().getByText(/de gas, igual que el mes anterior|de gas, \d+ % (más|menos) que el mes anterior/).waitFor();
  await panel().getByRole("button", { name: "Luz" }).click();
  await ver(area, "dos-anios");
  assert.deepEqual(errores, []);
});
