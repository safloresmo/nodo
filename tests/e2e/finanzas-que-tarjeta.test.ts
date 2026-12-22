import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CUENTAS = [
  ["Lago Débito", "corriente", "20000.00", { terminaciones: ["1010"] }],
  ["Lago Azul", "credito", "-2000.00", { terminaciones: ["2040"], dia_corte: 1, dia_pago: 20, limite: "10000.00" }],
  ["Cumbre Oro", "credito", "-4000.00", { terminaciones: ["4060"], dia_corte: 15, dia_pago: 5, limite: "5000.00" }],
  ["Sauce Clásica", "credito", null, { terminaciones: ["3050"], dia_corte: 10 }],
] as const;

test("qué tarjeta usar hoy: la mejor, las que no, débito y hoy no alcanza; anotar abre la hoja sin guardar", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("tarjeta"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  for (const [nombre, clase, saldo, extra] of CUENTAS) {
    await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre, clase, moneda: "MXN", ...extra }, unidad: "pesos", motivo: "cuenta" });
    if (saldo) await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: nombre, saldo, motivo: "arranque" });
  }
  const carpeta = process.env.CAPTURAS;
  if (carpeta) mkdirSync(carpeta, { recursive: true });
  const foto = async (nombre: string) => {
    if (!carpeta) return;
    for (const [ancho, alto, tema] of [[1280, 900, "light"], [1280, 900, "dark"], [390, 844, "light"], [390, 844, "dark"]] as const) {
      await page.evaluate((t) => (document.documentElement.dataset.tema = t), tema === "dark" ? "oscuro" : "claro");
      await page.setViewportSize({ width: ancho, height: alto });
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${carpeta}/${nombre}-${ancho}-${tema}.png`, fullPage: true });
    }
    await page.evaluate(() => (document.documentElement.dataset.tema = "claro"));
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  // la lectura de solo mirar no escribe nada
  const lectura = await accion(page, "finanzas.que_tarjeta", { area: f.area, monto: "1500" });
  assert.equal(lectura.veredicto, "credito");
  assert.equal(lectura.tarjetas.find((t: any) => t.nombre === "Lago Azul").debe, "2000.00");

  await page.goto(`/a/${f.area}/tarjeta`);
  await page.getByRole("heading", { name: "Qué tarjeta usar hoy" }).waitFor();
  await page.getByLabel("¿Cuánto vas a gastar?").fill("1500");
  await page.getByText("Hoy conviene Lago Azul").waitFor();
  const hoja = page.locator(".hoy-tarjeta");
  assert.match(await hoja.innerText(), /Pagas hasta el \d+ de \w+: \d+ días? sin intereses, si ese día pagas todo\./);
  assert.match(await hoja.innerText(), /Debes \$2,000 ahí\. Con esta compra serían \$3,500 de un límite de \$10,000\./);
  assert.match(await hoja.innerText(), /•••• 2040/);
  const tarjetas = page.locator(".mis-tarjetas article");
  assert.match(await tarjetas.filter({ hasText: "Cumbre Oro" }).innerText(), /Hoy no[\s\S]*Primero bájala/);
  assert.match(await tarjetas.filter({ hasText: "Sauce Clásica" }).innerText(), /Faltan datos[\s\S]*el día de pago y el límite/);
  assert.equal(await tarjetas.filter({ hasText: "Sauce Clásica" }).getByRole("link", { name: "Completar datos" }).count(), 1);
  assert.match(await tarjetas.filter({ hasText: "Lago Débito" }).innerText(), /Siempre es buena opción/);
  assert.match(await page.locator(".linea-pagos").innerText(), /Pagar después no lo hace más barato/);
  await foto("tarjeta-credito");

  // anotar abre la hoja con cuenta y monto, sin guardar
  await page.getByRole("button", { name: "Anotar el gasto" }).click();
  const gasto = page.getByRole("dialog", { name: "Gasto" });
  await gasto.waitFor();
  assert.equal(await gasto.getByLabel(/^Monto/).inputValue(), "1500.00");
  assert.equal(await gasto.getByLabel("Cuenta").evaluate((s: HTMLSelectElement) => s.selectedOptions[0]!.textContent), "Lago Azul");
  await page.keyboard.press("Escape");
  assert.equal((await accion(page, "finanzas.resumen", { area: f.area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Lago Azul").saldo, "-2000.00");

  // una compra que pasaría del 80 % del límite: débito
  await page.getByLabel("¿Cuánto vas a gastar?").fill("$7,000");
  await page.getByText(/Hoy mejor con débito/).waitFor();
  assert.match(await page.locator(".mis-tarjetas article", { hasText: "Lago Azul" }).innerText(), /Hoy no[\s\S]*Primero bájala/);
  await page.getByRole("button", { name: "Anotar con débito" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Recordarme el 31" }).count(), 0);
  await foto("tarjeta-debito");

  // más de lo que hay libre: hoy no alcanza, sin recomendar crédito
  await page.getByLabel("¿Cuánto vas a gastar?").fill("25000");
  await page.getByText("Hoy no alcanza").waitFor();
  assert.equal(await page.getByRole("button", { name: /^Anotar/ }).count(), 0);
  assert.equal(await page.locator(".mis-tarjetas .veredicto.si").count(), 0);
  await foto("tarjeta-no-alcanza");

  // a 390 px: sin desbordes y con 44 px de toque
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("¿Cuánto vas a gastar?").fill("1500");
  await page.getByText("Hoy conviene Lago Azul").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  for (const b of await page.locator(".hoy-tarjeta .boton, .cuanto-campo input").all()) assert.ok((await b.boundingBox())!.height >= 44);
  // en escritorio, sin huecos: las hojas de arriba miden lo mismo
  await page.setViewportSize({ width: 1280, height: 900 });
  const [a, b] = await page.locator(".tarjeta-de-hoy .doce > .hoja").evaluateAll((l) => l.slice(0, 2).map((e) => Math.round(e.getBoundingClientRect().height)));
  assert.equal(a, b);

  // el enlace desde las pestañas
  await page.goto(`/a/${f.area}/finanzas/deudas`);
  await page.getByRole("link", { name: "Qué tarjeta usar" }).click();
  await page.getByRole("heading", { name: "Qué tarjeta usar hoy" }).waitFor();
  await contexto.close();
});

test("sin tarjetas de crédito la página lo explica", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("sintarj"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await page.goto(`/a/${f.area}/tarjeta`);
  await page.getByText("No tienes tarjetas de crédito en esta área").waitFor();
  await contexto.close();
});
