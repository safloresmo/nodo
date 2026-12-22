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

/** La web pinta primero la copia guardada: se espera el valor correcto en vez de leer de inmediato. */
async function hasta<T>(leer: () => Promise<T>, bueno: (v: T) => boolean): Promise<T> {
  let ultimo = await leer();
  for (let i = 0; i < 40 && !bueno(ultimo); i++) {
    await new Promise((r) => setTimeout(r, 250));
    ultimo = await leer();
  }
  return ultimo;
}

for (const [nombre, contexto] of [["390", TELEFONO], ["1440", ESCRITORIO]] as const) {
  test(`${nombre}: un ticket de $500 se divide en súper y farmacia, el saldo no cambia y se deshace`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page: Page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`dividir${nombre}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
    const area: string = f.area;
    const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, motivo: "prueba" });
    await crear(f.colecciones.cuentas, { nombre: "Nu", clase: "corriente", moneda: "MXN" });
    await crear(f.colecciones.categorias, { nombre: "Súper", tipo: "gasto" });
    await crear(f.colecciones.categorias, { nombre: "Farmacia", tipo: "gasto" });
    await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nu", saldo: "1000.00", motivo: "arranque" });
    const ticket = await accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nu", monto: "500.00", concepto: "Súper del barrio", categoria: "Súper", motivo: "prueba" });
    const saldo = async () => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Nu").saldo;
    const categorias = async () => {
      const r = await accion(page, "finanzas.resumen", { area, campos: ["categorias_disponibles"] });
      return Object.fromEntries(r.categorias_disponibles.map((c: any) => [c.nombre, c.categoria]));
    };
    const { Súper, Farmacia } = await categorias();
    const importes = async () => {
      const r = await accion(page, "nucleo.leer_registros", { coleccion: f.colecciones.movimientos, campos: ["concepto", "importe", "categoria", "clase"] });
      return r.registros.filter((x: any) => x.datos.clase === "gasto").map((x: any) => [x.datos.importe, x.datos.categoria]).sort();
    };
    assert.equal(await saldo(), "500.00");

    await page.goto(`/a/${area}?registro=${ticket.movimiento}&coleccion=${f.colecciones.movimientos}`);
    const ficha = page.getByRole("dialog").first();
    await ficha.getByRole("button", { name: "Dividir", exact: true }).click();
    const hoja = page.getByRole("dialog", { name: "Dividir en categorías" });
    await hoja.waitFor();
    const guardar = hoja.getByRole("button", { name: "Dividir", exact: true });
    await hoja.getByText("Falta repartir $500.00").waitFor();
    assert.equal(await guardar.isDisabled(), true);

    await hoja.getByLabel("Monto de la parte 1").fill("380");
    await hoja.getByLabel("Categoría de la parte 1").selectOption(Súper);
    await hoja.getByLabel("Categoría de la parte 2").selectOption(Farmacia);
    await hoja.getByText("Falta repartir $120.00").waitFor();
    // pasarse tampoco deja guardar
    await hoja.getByLabel("Monto de la parte 2").fill("130");
    await hoja.getByText("Te pasaste por $10.00").waitFor();
    assert.equal(await guardar.isDisabled(), true);
    await hoja.getByLabel("Monto de la parte 2").fill("");
    await hoja.getByRole("button", { name: /^Poner lo que falta/ }).click();
    assert.equal(await hoja.getByLabel("Monto de la parte 2").inputValue(), "120.00");
    await hoja.getByText("Cuadra: no falta nada por repartir").waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/finanzas-dividir-${nombre}.png` });
    assert.equal(await guardar.isDisabled(), false);
    assert.equal(await saldo(), "500.00");
    await guardar.click();

    const aviso = page.locator(".aviso.ver");
    await aviso.getByText("Listo: dividido en 2").waitFor();
    const dividido = await hasta(importes, (v) => v.length === 2);
    assert.deepEqual(dividido, [[-12000, Farmacia], [-38000, Súper]].sort());
    assert.equal(await saldo(), "500.00");

    await aviso.getByRole("button", { name: "Deshacer" }).click();
    await aviso.getByText("División deshecha").waitFor();
    assert.deepEqual(await hasta(importes, (v) => v.length === 1), [[-50000, Súper]]);
    assert.equal(await saldo(), "500.00");
  });
}
