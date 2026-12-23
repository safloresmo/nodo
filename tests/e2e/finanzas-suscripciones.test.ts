import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El reloj fijo: miércoles 23 de diciembre de 2026.
let entorno: Entorno;
before(async () => { entorno = await levantar({ ahora: () => new Date("2026-12-23T16:00:00Z") }); });
after(() => entorno?.parar());

test("Suscripciones: sin cargos invita a anotar uno; con cargos suma al mes y al año, separa lo de la casa, deja cambiar el monto y terminar, y tapa los importes", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("susc"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const cuenta = (await accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, unidad: "pesos", motivo: "cuenta" })).registro;

  await page.goto(`/a/${f.area}/finanzas/suscripciones`);
  await page.getByRole("heading", { name: "Suscripciones", level: 1 }).waitFor();
  await page.getByText("Todavía no hay cargos fijos.").waitFor();
  assert.equal(await page.locator(".sus-vacio svg rect").count(), 12);

  const cargo = (nombre: string, monto: string, frecuencia: string, siguiente: string) =>
    accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.recurrentes, datos: { nombre, monto, moneda: "MXN", frecuencia, siguiente_fecha: siguiente, cuenta, estado: "activo" }, unidad: "pesos", motivo: "prueba" });
  await cargo("Netflix", "200.00", "mensual", "2026-12-28");
  await cargo("Dominio", "240.00", "anual", "2027-03-10");
  await cargo("Renta", "7000.00", "mensual", "2027-01-01");
  await page.reload();
  // 200 x 12 + 240 = 2,640 al año; 220 al mes. La renta va aparte
  await page.locator(".sus-cifra").getByText("$220.00").waitFor();
  await page.getByText("$2,640.00", { exact: true }).waitFor();
  assert.equal(await page.locator(".sus-grafica .sus-dibujo rect").count(), 12 + 1);
  await page.getByRole("heading", { name: "Cargos de la casa" }).waitFor();
  const netflix = page.locator(".sus-fila").filter({ hasText: "Netflix" });
  await netflix.getByText(/cada mes · próximo cobro 28 dic/).waitFor();
  const dominio = page.locator(".sus-fila").filter({ hasText: "Dominio" });
  await dominio.getByText("$20.00 al mes").waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/suscripciones-1280.png`, fullPage: true });

  // cambiar el monto
  await netflix.getByRole("button", { name: "Cambiar monto" }).click();
  await page.getByLabel("Lo que se cobra cada vez").fill("300.00");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.locator(".sus-cifra").getByText("$320.00").waitFor();
  // terminar en una fecha
  await page.locator(".sus-fila").filter({ hasText: "Netflix" }).getByRole("button", { name: "Terminar en una fecha" }).click();
  await page.getByLabel("Último día en que puede cobrarse").fill("2027-02-28");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.locator(".sus-fila").filter({ hasText: "Netflix" }).getByText(/termina el 28 feb/).waitFor();
  // lo de los próximos 12 meses es la suma real de los cobros: 3 de Netflix a 300 y el dominio, no 12 meses de Netflix
  await page.getByText("$1,140.00", { exact: true }).waitFor();
  await page.getByText(/porque Netflix termina antes/).waitFor();
  await page.locator(".sus-cifra").getByText("$320.00").waitFor();
  await page.getByText(/La próxima en cobrarse es Netflix, el 28 dic/).waitFor();

  // teléfono: nada se sale
  await page.setViewportSize({ width: 390, height: 844 });
  const ancho = await page.evaluate(() => ({ contenido: document.documentElement.scrollWidth, ventana: innerWidth }));
  assert.ok(ancho.contenido <= ancho.ventana, `desbordamiento horizontal: ${ancho.contenido} > ${ancho.ventana}`);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/suscripciones-390.png`, fullPage: true });

  // con los importes ocultos no queda ninguna cifra y las columnas se igualan
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.locator(".sus-fila").first().waitFor();
  assert.equal(await page.getByText(/\$\d/).count(), 0);
  const alturas = await page.locator(".sus-grafica .sus-dibujo rect").evaluateAll((r) => [...new Set(r.map((x) => x.getAttribute("height")))]);
  assert.equal(alturas.length, 1);
});
