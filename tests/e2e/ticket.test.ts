import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const CAPTURAS = process.env.CAPTURAS;
const ESCRITORIO = { viewport: { width: 1440, height: 900 } } as const;

/** Un área de Finanzas con una cuenta y dos movimientos de Oxxo: uno con categoría y otro sin ella. */
async function preparar(page: Page) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, motivo: "prueba" });
  await crear(f.colecciones.cuentas, { nombre: "Nu", clase: "corriente", moneda: "MXN" });
  await crear(f.colecciones.categorias, { nombre: "Comida", tipo: "gasto" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nu", saldo: "1000.00", motivo: "arranque" });
  const con = await accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nu", monto: "20.00", concepto: "Oxxo", categoria: "Comida", motivo: "prueba" });
  const sin = await accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nu", monto: "30.00", concepto: "Tienda", motivo: "prueba" });
  return { area, movimientos: f.colecciones.movimientos as string, con: con.movimiento as string, sin: sin.movimiento as string };
}

const estado = (page: Page, registro: string) => page.evaluate(async (id) => (await fetch(`/api/ticket/${id}/estado`, { credentials: "same-origin" })).json(), registro);

for (const [nombre, contexto] of [["390", TELEFONO], ["1440", ESCRITORIO]] as const) {
  test(`${nombre}: la foto del ticket se agrega al anotar el gasto, se ve en grande, se cambia y se quita`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`tick${nombre}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, movimientos, con, sin } = await preparar(page);

    // al anotar: la foto se elige en la hoja y sube después de registrar, reducida a 2000 px
    await page.goto("/");
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    if (nombre === "390") {
      await page.getByRole("button", { name: "Captura rápida" }).click();
      await page.getByRole("button", { name: "Gasto", exact: true }).click();
    } else {
      // en escritorio no hay «+»: la hoja se abre desde el buscador
      await page.getByRole("button", { name: /Buscar o hacer algo/ }).click();
      await page.getByRole("combobox", { name: "Buscar o hacer algo" }).fill("pan 20 nu");
      await page.getByRole("option", { name: /^Anotar gasto/ }).click();
    }
    const hoja = page.getByRole("dialog", { name: "Gasto" });
    await hoja.getByLabel(/^Monto/).fill("100");
    await hoja.getByLabel("¿En qué fue?").fill("Café");
    await hoja.getByRole("button", { name: "Agregar foto del ticket" }).waitFor();
    await hoja.locator('input[type="file"]').setInputFiles({ name: "ticket-cafe.png", mimeType: "image/png", buffer: fotoDePrueba([200, 120, 60], [60, 120, 200], 2400, 1200) });
    await hoja.getByText("ticket-cafe.png").waitFor();
    await page.waitForFunction(() => (document.querySelector<HTMLImageElement>(".ticket-elegido img")?.naturalWidth ?? 0) > 0);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/ticket-hoja-${nombre}.png` });
    await hoja.getByRole("button", { name: "Registrar" }).click();
    await page.locator(".aviso.ver").getByText(/Gasto registrado.*Foto del ticket guardada/).waitFor();
    const cafe = (await accion(page, "nucleo.leer_registros", { coleccion: movimientos, campos: ["concepto"] })).registros.find((r: any) => r.datos.concepto === "Café").registro as string;
    const e = await estado(page, cafe);
    assert.deepEqual([e.hay, e.ancho, e.alto], [true, 2000, 1000], "se redujo en el navegador");

    // en la ficha de un movimiento con categoría, sin foto: el botón sale junto a lo que ya salía
    await page.goto(`/a/${area}?registro=${con}&coleccion=${movimientos}`);
    const ficha = page.getByRole("dialog").first();
    await ficha.getByRole("button", { name: "Agregar foto del ticket" }).waitFor();
    assert.equal(await ficha.getByRole("img", { name: "Foto del ticket" }).count(), 0);
    await ficha.locator('input[type="file"]').setInputFiles({ name: "ticket.png", mimeType: "image/png", buffer: fotoDePrueba([90, 160, 90], [20, 60, 20]) });
    await page.locator(".aviso.ver").getByText("Foto del ticket guardada").waitFor();
    await ficha.getByRole("button", { name: "Abrir la foto del ticket en grande" }).waitFor();
    assert.equal((await estado(page, con)).hay, true);

    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/ticket-ficha-${nombre}.png` });

    // en grande, cambiar y quitar (con confirmación)
    await ficha.getByRole("button", { name: "Abrir la foto del ticket en grande" }).click();
    const grande = page.getByRole("dialog", { name: "Foto del ticket" });
    await grande.getByRole("img", { name: "Foto del ticket, en grande" }).waitFor();
    await grande.getByRole("button", { name: "Cerrar" }).click();
    await ficha.getByRole("button", { name: "Cambiar", exact: true }).waitFor();
    const antes = (await estado(page, con)).huella;
    await ficha.locator('input[type="file"]').setInputFiles({ name: "otro.png", mimeType: "image/png", buffer: fotoDePrueba([160, 60, 60], [60, 20, 20]) });
    await page.waitForFunction(async ({ id, antes }) => (await (await fetch(`/api/ticket/${id}/estado`)).json()).huella !== antes, { id: con, antes });
    await ficha.getByRole("button", { name: "Quitar", exact: true }).click();
    await page.getByRole("dialog", { name: "Quitar la foto del ticket" }).getByRole("button", { name: "Quitar" }).click();
    await ficha.getByRole("button", { name: "Agregar foto del ticket" }).waitFor();
    assert.equal((await estado(page, con)).hay, false);

    // un movimiento sin categoría también la ofrece
    await page.goto(`/a/${area}?registro=${sin}&coleccion=${movimientos}`);
    await page.getByRole("dialog").first().getByRole("button", { name: "Agregar foto del ticket" }).waitFor();
  });

  test(`${nombre}: con «ocultar datos sensibles» la foto no se enseña hasta tocarla`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`tickoc${nombre}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, movimientos, con } = await preparar(page);
    const subida = await page.evaluate(async ({ id, bytes }) => (await fetch(`/api/ticket/${id}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png" }, body: new Uint8Array(bytes) })).status, { id: con, bytes: [...fotoDePrueba([200, 120, 60], [60, 120, 200])] });
    assert.equal(subida, 204);
    // el modo oculto se guarda en el navegador: se activa antes de abrir la ficha
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.goto(`/a/${area}?registro=${con}&coleccion=${movimientos}`);
    const ficha = page.getByRole("dialog").first();
    await ficha.getByRole("button", { name: "Mostrar la foto del ticket" }).waitFor();
    assert.equal(await ficha.getByRole("img", { name: "Foto del ticket" }).count(), 0);
    await ficha.getByRole("button", { name: "Mostrar la foto del ticket" }).click();
    await ficha.getByRole("img", { name: "Foto del ticket" }).waitFor();
  });
}

test("la foto de perfil elegida se ve antes de guardarla", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("perfil"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.goto("/yo");
  await page.locator('label:has-text("Cambiar foto") input[type="file"]').setInputFiles({ name: "yo.png", mimeType: "image/png", buffer: fotoDePrueba([90, 160, 90], [20, 60, 20]) });
  await page.getByRole("img", { name: "Vista previa de la foto de perfil" }).waitFor();
  await page.waitForFunction(() => (document.querySelector<HTMLImageElement>('img[alt="Vista previa de la foto de perfil"]')?.naturalWidth ?? 0) > 0);
});
