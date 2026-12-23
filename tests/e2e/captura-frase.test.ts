import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1440, height: 900 } } as const;
const CAPTURAS = process.env.CAPTURAS;

/** Un área con Nu (1,000.00), dos «Súper» ya clasificados como Comida y tres movimientos de Oxxo con categorías distintas. */
async function preparar(page: Page) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, motivo: "prueba" });
  await crear(f.colecciones.cuentas, { nombre: "Nu", clase: "corriente", moneda: "MXN" });
  await crear(f.colecciones.cuentas, { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" });
  await crear(f.colecciones.categorias, { nombre: "Comida", tipo: "gasto" });
  await crear(f.colecciones.categorias, { nombre: "Antojos", tipo: "gasto" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nu", saldo: "1000.00", motivo: "arranque" });
  const hoy: string = (await accion(page, "finanzas.resumen", { area })).hoy;
  const dia = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const gasto = (concepto: string, monto: string, fecha: number, categoria?: string) =>
    accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nu", monto, concepto, fecha: dia(fecha), ...(categoria ? { categoria } : {}), motivo: "prueba" });
  await gasto("Súper", "100.00", -9, "Comida");
  await gasto("Súper", "110.00", -8, "Comida");
  const primero = await gasto("Oxxo", "20.00", -6, "Comida");
  await gasto("OXXO #12", "40.00", -5);
  await gasto("Oxxo", "50.00", -4, "Antojos");
  const saldo = async () => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Nu").saldo;
  const categorias = async () => {
    const r = await accion(page, "finanzas.resumen", { area, campos: ["categorias_disponibles"] });
    return Object.fromEntries(r.categorias_disponibles.map((c: any) => [c.nombre, c.categoria]));
  };
  const oxxo = async () => {
    const r = await accion(page, "nucleo.leer_registros", { coleccion: f.colecciones.movimientos, campos: ["concepto", "categoria"] });
    return r.registros.filter((x: any) => /^oxxo/i.test(x.datos.concepto)).map((x: any) => x.datos.categoria ?? null);
  };
  return { area, colecciones: f.colecciones as Record<string, string>, primero: primero.movimiento as string, saldo, categorias, oxxo };
}

for (const [nombre, contexto] of [["390", TELEFONO], ["1440", ESCRITORIO]] as const) {
  test(`${nombre}: una frase llena la hoja, se confirma y el saldo cuadra`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`frase${nombre}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { saldo, categorias } = await preparar(page);
    const comida = (await categorias()).Comida;

    await page.goto("/");
    if (nombre === "390") {
      await page.getByRole("button", { name: "Captura rápida" }).click();
      await page.getByRole("button", { name: "Gasto", exact: true }).click();
    } else {
      // en escritorio no hay «+»: la hoja se abre desde el buscador
      await page.getByRole("button", { name: /Buscar o hacer algo/ }).click();
      await page.getByRole("combobox", { name: "Buscar o hacer algo" }).fill("pan 20 nu");
      await page.getByRole("option", { name: /^Anotar gasto/ }).click();
    }
    const hoja = page.getByRole("dialog");
    await hoja.getByLabel("Escribe el gasto, como: súper 350 nu").fill("súper 350 nu");
    // la hoja de siempre, llena; nada se guardó todavía
    assert.equal(await hoja.getByLabel(/^Monto/).inputValue(), "350.00");
    assert.equal(await hoja.getByLabel("¿En qué fue?").inputValue(), "súper");
    assert.equal(await hoja.getByLabel("Cuenta").inputValue().then((v) => v !== ""), true);
    assert.equal(await hoja.getByLabel("Categoría").inputValue(), comida);
    assert.equal(await saldo(), "680.00");
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/hoja-${nombre}.png` });
    // lo que no se entendió queda vacío y se avisa
    await hoja.getByLabel("Escribe el gasto, como: súper 350 nu").fill("café 45 y pan 30");
    assert.equal(await hoja.getByLabel(/^Monto/).inputValue(), "");
    await hoja.getByText(/más de un monto/).waitFor();
    await hoja.getByLabel("Escribe el gasto, como: súper 350 nu").fill("súper 350 nu");
    await hoja.getByRole("button", { name: "Registrar" }).click();
    await page.locator(".aviso.ver").getByText(/Gasto registrado. Saldo de Nu: \$330\.00/).waitFor();
    assert.equal(await saldo(), "330.00");
  });

  test(`${nombre}: «Buscar o hacer algo» ofrece anotar la frase y abre la hoja llena`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`buscar${nombre}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { saldo } = await preparar(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    await page.keyboard.press("Control+K");
    await page.getByRole("combobox", { name: "Buscar o hacer algo" }).fill("uber 85.50 nu");
    const primera = page.getByRole("option").first();
    await primera.getByText("Anotar gasto: uber, $85.50, Nu").waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/buscador-${nombre}.png` });
    await page.keyboard.press("Enter");
    const hoja = page.getByRole("dialog", { name: "Gasto" });
    assert.equal(await hoja.getByLabel(/^Monto/).inputValue(), "85.50");
    assert.equal(await hoja.getByLabel("¿En qué fue?").inputValue(), "uber");
    assert.equal(await saldo(), "680.00");
    // con dos montos no hay opción de anotar
    await hoja.getByRole("button", { name: "Cancelar" }).click();
    await page.keyboard.press("Control+K");
    await page.getByRole("combobox", { name: "Buscar o hacer algo" }).fill("café 45 y pan 30");
    assert.equal(await page.getByRole("option", { name: /^Anotar/ }).count(), 0);
  });

  test(`${nombre}: al corregir un comercio se ofrece cambiar los otros, y se deshace`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`otros${nombre}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, colecciones, primero, categorias, oxxo } = await preparar(page);
    const { Comida } = await categorias();
    await page.goto(`/a/${area}?registro=${primero}&coleccion=${colecciones.movimientos}`);
    const ficha = page.getByRole("dialog");
    const boton = ficha.getByRole("button", { name: "Cambiar también los otros 2 de Oxxo" });
    await boton.waitFor();
    // enseña cuántos son y no hace nada solo
    assert.equal((await oxxo()).filter((c: unknown) => c === Comida).length, 1);
    await boton.click();
    const aviso = page.locator(".aviso.ver");
    await aviso.getByText(/Listo: 2 de Oxxo/).waitFor();
    assert.equal((await oxxo()).filter((c: unknown) => c === Comida).length, 3);
    await aviso.getByRole("button", { name: "Deshacer" }).click();
    await aviso.getByText("Cambio deshecho").waitFor();
    assert.equal((await oxxo()).filter((c: unknown) => c === Comida).length, 1);
  });
}
