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
  ["Santander Débito", "corriente", "4000.00", ["0001"]],
  ["Banorte", "corriente", "500.00", null],
  ["Ahorro Meta", "ahorro", "20000.00", null],
  ["HSBC · Rendimientos Diarios", "ahorro", "25000.00", null],
  ["Efectivo", "efectivo", "10000.00", null],
  ["Banorte crédito", "credito", "-8000.00", ["0002"]],
  ["HSBC crédito", "credito", "-9000.00", ["0003"]],
  ["Scotiabank Platinum Plus", "credito", null, null],
  ["Inbursa", "corriente", null, null],
  ["Banorte Préstamo Personal", "prestamo", null, null],
  ["Santander (tarjeta nueva)", "credito", null, null],
  ["Klar", "corriente", null, null],
  ["Hey Banco", "corriente", null, null],
] as const;

test("una tarjeta por banco con su total, sin salirse; al tocarla se ve cada cuenta y de ahí se abre su ficha", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1840, height: 900 }, colorScheme: "dark" });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("tarj"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  for (const [nombre, clase, saldo, terminaciones] of CUENTAS) {
    await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre, clase, moneda: "MXN", ...(/^(Banorte |Ahorro Meta)/.test(nombre) ? { banco: "Banorte" } : {}), ...(terminaciones ? { terminaciones } : {}) }, motivo: "cuenta" });
    if (saldo) await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: nombre, saldo, motivo: "arranque" });
  }
  await accion(page, "finanzas.definir_retiro", { area: f.area, cuenta: "Profuturo", crear: true, tipo: "afore", institucion: "Profuturo", motivo: "mi Afore" });
  const { tableros } = await accion(page, "nucleo.listar_tableros", { area: f.area });
  await page.goto(`/a/${f.area}/${tableros.find((t: any) => t.nombre === "Inversiones").tablero}`);

  const todas = page.getByRole("region", { name: /Tus cuentas: toca una/ });
  const abre = todas.getByRole("button", { name: /Tus cuentas|Ver/ });
  if ((await todas.locator(".tarjeta-cuenta").count()) === 0 && (await abre.count())) await abre.first().click();
  await todas.locator(".tarjeta-cuenta").first().waitFor();
  // 14 cuentas en 9 tarjetas
  assert.equal(await todas.locator(".tarjeta-cuenta").count(), 9);
  const texto = (nombre: string) => todas.locator(".tarjeta-cuenta", { has: page.getByRole("button", { name: nombre, exact: true }) }).innerText();
  assert.match(await texto("Banorte"), /Tienes\s+\$20,500\.00\s+Debes\s+\$8,000\.00\s+4 cuentas/);
  assert.match(await texto("HSBC"), /Tienes\s+\$25,000\.00\s+Debes\s+\$9,000\.00\s+2 cuentas/);
  assert.match(await texto("Scotiabank Platinum Plus"), /Sin deuda\s+\$0\.00/);
  // la de retiro, sola en su bloque
  const retiro = page.getByRole("region", { name: /Toca una cuenta para aportar/ });
  await retiro.locator(".tarjeta-cuenta").waitFor();
  assert.equal(await retiro.locator(".tarjeta-cuenta").count(), 1);

  const carpeta = process.env.CAPTURAS;
  if (carpeta) mkdirSync(carpeta, { recursive: true });
  const cortadas = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".tarjeta-cuenta")].filter((t) => t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1).map((t) => t.innerText));
  for (const [ancho, alto, tema] of [[1840, 900, "dark"], [1280, 800, "light"], [390, 844, "dark"]] as const) {
    await page.emulateMedia({ colorScheme: tema });
    await page.setViewportSize({ width: ancho, height: alto });
    await page.waitForTimeout(400);
    assert.deepEqual(await cortadas(), [], `a ${ancho} px nada se corta`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `a ${ancho} px la página no se sale`);
    if (carpeta) await todas.screenshot({ path: `${carpeta}/cuentas-${ancho}.png` });
    if (carpeta && ancho === 1840) await retiro.screenshot({ path: `${carpeta}/retiro-${ancho}.png` });
  }

  // en el teléfono todas caben casi en una pantalla
  assert.ok((await todas.locator(".tarjetas-cuentas").boundingBox())!.height < 660);
  await todas.getByRole("button", { name: "Banorte", exact: true }).click();
  const banco = page.getByRole("dialog", { name: "Tus cuentas en Banorte" });
  await banco.waitFor();
  assert.deepEqual(await banco.locator(".tarjeta-detalle strong").allInnerTexts(), ["Ahorro Meta", "Banorte crédito", "Banorte", "Banorte Préstamo Personal"]);
  if (carpeta) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${carpeta}/banco-390.png` });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${carpeta}/banco-1280.png` });
  }
  await banco.getByRole("button", { name: /Banorte crédito/ }).click();
  const ficha = page.getByRole("dialog", { name: /registro/i });
  assert.equal(await ficha.getByRole("textbox", { name: /Nombre/ }).inputValue(), "Banorte crédito");
  await contexto.close();
});
