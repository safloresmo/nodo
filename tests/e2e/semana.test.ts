import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El reloj de las acciones va fijo (lunes 21 de diciembre, 10:00 en México): la semana es del 15 al 21.
let entorno: Entorno;
before(async () => { entorno = await levantar({ ahora: () => new Date("2026-12-21T16:00:00Z") }); });
after(() => entorno?.parar());

test("Tu semana: sin nada lo dice, con datos junta las áreas, compara con la semana anterior, tapa los importes y cabe en teléfono", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("semana"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();

  await page.goto("/semana");
  await page.getByRole("heading", { name: "Tu semana" }).waitFor();
  await page.getByText("15 al 21 de diciembre").waitFor();
  await page.getByText("Aún no hay nada de esta semana.").waitFor();

  const espacio = await espacioPersonal(page);
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "10000.00", fecha: "2026-12-01", motivo: "saldo" });
  for (const [concepto, monto, fecha] of [["Súper", "1200.00", "2026-12-17"], ["Súper anterior", "1500.00", "2026-12-10"]]) await accion(page, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, fecha, motivo: "prueba" });
  const s = await accion<{ area: string }>(page, "salud.crear_salud", { espacio, motivo: "mi salud" });
  await accion(page, "salud.registrar_entreno", { area: s.area, fecha: "2026-12-18", actividad: "Pierna", minutos: 50, motivo: "entreno" });

  // desde Inicio hay un enlace discreto
  await page.goto("/");
  await page.getByRole("link", { name: "Tu semana" }).click();
  await page.getByRole("heading", { name: "Tu semana" }).waitFor();
  const finanzas = page.locator("section.semana-area").filter({ hasText: "Finanzas" });
  await finanzas.getByText("$1,200.00", { exact: true }).waitFor();
  await finanzas.getByText("$300.00 menos que la semana anterior", { exact: true }).waitFor();
  // la tira de siete días y las barras de esta semana contra la anterior
  assert.equal(await page.locator(".semana-tira li").count(), 7);
  assert.ok((await finanzas.locator(".semana-barras").count()) >= 1);
  await page.locator("section.semana-area").filter({ hasText: "Salud" }).getByText("Entrenos").waitFor();
  assert.equal(await page.getByText("Aún no hay nada de esta semana.").count(), 0);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/semana-1440.png` });

  // un renglón lleva a su área
  assert.equal(await finanzas.getByRole("link", { name: /Gastado/ }).getAttribute("href"), `/a/${f.area}`);

  // en teléfono cabe sin desbordar
  await page.setViewportSize({ width: 390, height: 844 });
  const ancho = await page.evaluate(() => ({ contenido: document.documentElement.scrollWidth, ventana: innerWidth }));
  assert.ok(ancho.contenido <= ancho.ventana, `desbordamiento horizontal: ${ancho.contenido} > ${ancho.ventana}`);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/semana-390.png`, fullPage: true });

  // con los importes ocultos, la cifra no queda escrita
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.getByRole("heading", { name: "Tu semana" }).waitFor();
  await page.locator("section.semana-area").filter({ hasText: "Finanzas" }).getByText("Gastado").waitFor();
  assert.equal(await page.getByText(/1,200|300\.00/).count(), 0);
});
