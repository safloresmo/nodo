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

for (const [nombre, usuario, contexto] of [["390", "movil", TELEFONO], ["1440", "escritorio", ESCRITORIO]] as const) {
  test(`${nombre}: «Anotar otra vez» llena la hoja con el gasto y la fecha de hoy, no guarda hasta registrar, y no sale en un traspaso`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page: Page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`otravez${usuario}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
    const area: string = f.area;
    const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, motivo: "prueba" });
    await crear(f.colecciones.cuentas, { nombre: "Nu", clase: "corriente", moneda: "MXN" });
    await crear(f.colecciones.cuentas, { nombre: "Ahorro", clase: "corriente", moneda: "MXN" });
    await crear(f.colecciones.categorias, { nombre: "Súper", tipo: "gasto" });
    await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nu", saldo: "1000.00", motivo: "arranque" });
    const gasto = await accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nu", monto: "350.00", concepto: "Súper del barrio", categoria: "Súper", fecha: "2026-11-10", nota: "con cupón", motivo: "prueba" });
    const traspaso = await accion(page, "finanzas.registrar_traspaso", { area, de: "Nu", a: "Ahorro", monto: "100.00", fecha: "2026-11-11", motivo: "prueba" });
    const hoy = new Date().toLocaleDateString("sv");
    const movimientos = async () => (await accion(page, "nucleo.leer_registros", { coleccion: f.colecciones.movimientos, campos: ["concepto", "importe", "fecha", "categoria", "nota", "clase"] })).registros.filter((x: any) => x.datos.concepto === "Súper del barrio");
    const saldo = async () => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Nu").saldo;
    assert.equal(await saldo(), "550.00");

    // un traspaso no ofrece «Anotar otra vez»
    await page.goto(`/a/${area}?registro=${traspaso.movimientos[0].movimiento}&coleccion=${f.colecciones.movimientos}`);
    await page.getByRole("dialog").first().getByRole("button", { name: "Deshacer operación" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Anotar otra vez" }).count(), 0);

    await page.goto(`/a/${area}?registro=${gasto.movimiento}&coleccion=${f.colecciones.movimientos}`);
    const ficha = page.getByRole("dialog").first();
    const grupo = ficha.locator(".acciones-grupo");
    await grupo.getByRole("button", { name: "Anotar otra vez", exact: true }).waitFor();
    // los botones comparten un mismo grupo, uno al lado del otro cuando caben
    assert.equal(await grupo.getByRole("button", { name: "Dividir", exact: true }).count(), 1);
    await grupo.getByRole("button", { name: "Anotar otra vez", exact: true }).click();

    // la hoja llega llena: monto, en qué fue, cuenta, categoría y la fecha de hoy; nada de la nota
    const hoja = page.getByRole("dialog", { name: "Gasto" });
    await hoja.waitFor();
    await hasta(() => hoja.getByLabel(/^Monto/).inputValue(), (v) => v === "350.00");
    assert.equal(await hoja.getByLabel("¿En qué fue?").inputValue(), "Súper del barrio");
    assert.equal((await hoja.getByLabel("Cuenta").locator("option:checked").textContent())?.trim(), "Nu");
    assert.equal((await hoja.getByLabel("Categoría").locator("option:checked").textContent())?.trim(), "Súper");
    assert.equal(await hoja.getByLabel("Fecha").inputValue(), hoy);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/finanzas-otra-vez-${nombre}.png` });
    // abrirla no escribe nada
    assert.equal((await movimientos()).length, 1);
    assert.equal(await saldo(), "550.00");

    await hoja.getByRole("button", { name: "Registrar" }).click();
    await page.locator(".aviso.ver").getByText(/Gasto registrado. Saldo de Nu: \$200\.00/).waitFor();
    const dos = await hasta(movimientos, (v) => v.length === 2);
    assert.deepEqual(dos.map((x: any) => x.datos.importe), [-35000, -35000]);
    assert.deepEqual(dos.map((x: any) => x.datos.fecha).sort(), ["2026-11-10", hoy]);
    // la nota no se copió
    assert.equal(dos.filter((x: any) => x.datos.nota).length, 1);
    assert.equal(await hasta(saldo, (v) => v === "200.00"), "200.00");
  });
}
