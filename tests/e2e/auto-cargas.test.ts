import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { AHORA, TEMAS, VISTAS, captura, contextoYPagina, crearArea, idDelAuto, revisarPantalla, sembrarTres } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

/** Una cuenta con tres autos y, si se pide, un área de Finanzas con una cuenta. */
async function preparar(conFinanzas = true) {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("carga"));
  await page.waitForURL("**/");
  const area = await crearArea(page);
  await sembrarTres(page, area);
  let finanzas = "";
  if (conFinanzas) {
    const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
    finanzas = f.area;
    await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Lago Débito", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
    await accion(page, "finanzas.saldo_inicial", { area: finanzas, cuenta: "Lago Débito", saldo: "50000.00", motivo: "arranque" });
  }
  const sesion = await contexto.storageState();
  await contexto.close();
  return { area, finanzas, sesion };
}

const abrir = (sesion: Awaited<ReturnType<typeof preparar>>["sesion"], opciones: object) => contextoYPagina((o) => entorno.contexto({ ...o, storageState: sesion }), opciones);

async function abrirHoja(page: Page, area: string, auto?: string): Promise<Locator> {
  await page.goto(`/a/${area}`);
  await page.getByRole("heading", { name: "Diciembre en tus autos" }).waitFor();
  await page.getByRole("button", { name: "Anotar una carga" }).click();
  const hoja = page.getByRole("dialog", { name: "Anotar una carga" });
  await hoja.waitFor();
  if (auto) {
    await hoja.getByRole("button", { name: "Cambiar", exact: true }).click();
    await hoja.getByRole("button", { name: auto, exact: true }).click();
    await hoja.locator(".auto-cual b", { hasText: auto }).waitFor();
  }
  return hoja;
}
const resultado = (hoja: Locator) => hoja.locator(".auto-resultado");

test("gasolina: pide litros, lo que pagaste y los kilómetros, dice cuánto rindió al escribir y anota el gasto en Finanzas", async () => {
  const { area, finanzas, sesion } = await preparar();
  for (const vista of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      const hoja = await abrirHoja(page, area);
      // un solo tipo de energía: no hay a dónde cambiar
      assert.equal(await hoja.getByRole("group", { name: "Qué cargaste" }).count(), 0);
      assert.equal(await hoja.getByLabel("Energía").count(), 0, "no es una carga eléctrica");
      await hoja.getByLabel("Litros").fill("20");
      await hoja.getByLabel("Pagaste").fill("480");
      assert.match((await hoja.textContent())!, /\$24(\.00)? por litro/);
      await hoja.getByLabel("Kilómetros del tablero").fill("31,300");
      // el servidor responde en «prueba»: lo que rindió el intervalo y lo que costó cada kilómetro
      await resultado(hoja).getByText("Rindió").waitFor();
      assert.match((await resultado(hoja).textContent())!, /Rindió\s*15\s*km\/L/);
      assert.match((await resultado(hoja).textContent())!, /Son 300 km con gasolina/);
      const casilla = hoja.getByRole("checkbox", { name: /También en Finanzas/ });
      await casilla.waitFor();
      assert.equal(await casilla.isChecked(), true, "gasolina: encendida");
      await hoja.getByText(/Lago Débito/).first().waitFor();
      assert.equal(await hoja.getByRole("switch").count(), 0);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await page.waitForTimeout(250);
      await captura(page, `auto-carga-gasolina-${vista.nombre}-${tema}`, { fullPage: false });
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
  // y se guarda: la carga en Auto y el gasto en Finanzas, cada uno una vez aunque se toque dos veces
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  const hoja = await abrirHoja(page, area);
  await hoja.getByLabel("Litros").fill("20");
  await hoja.getByLabel("Pagaste").fill("480");
  await hoja.getByLabel("Kilómetros del tablero").fill("31300");
  await resultado(hoja).getByText("Rindió").waitFor();
  await hoja.getByRole("button", { name: "Guardar carga" }).dblclick();
  await page.locator(".aviso.ver").getByText("Carga guardada. También en Finanzas, con Lago Débito").waitFor();
  const ficha = await accion<{ cargas: { energia: string; km: number | null; costo: string | null }[] }>(page, "auto.ficha_auto", { area, auto: "Norvia Alba" });
  assert.equal(ficha.cargas.filter((c) => c.km === 31300).length, 1);
  const mov = await accion<{ cuentas: { nombre: string; saldo: string }[] }>(page, "finanzas.resumen", { area: finanzas, campos: ["cuentas"] });
  assert.equal(mov.cuentas.find((c) => c.nombre === "Lago Débito")!.saldo, "49520.00", "se descontó una sola vez");
  await contexto.close();
});

test("un enchufable cambia entre gasolina, en casa y pública; en casa calcula con la batería y la tarifa y no anota en Finanzas", async () => {
  const { area, finanzas, sesion } = await preparar();
  for (const vista of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      const hoja = await abrirHoja(page, area, "Monteal Cumbre");
      const energias = hoja.getByRole("group", { name: "Qué cargaste" });
      for (const n of ["Gasolina", "En casa", "Pública"]) await energias.getByRole("button", { name: n }).waitFor();
      await energias.getByRole("button", { name: "En casa" }).click();
      await hoja.getByLabel("Energía").fill("10");
      await hoja.getByLabel("Batería al empezar").fill("15");
      await hoja.getByLabel("Al terminar").fill("95");
      await hoja.getByLabel("Kilómetros del tablero (opcional)").fill("32050");
      await hoja.getByLabel("Km con batería desde la carga anterior (opcional)").fill("50");
      assert.match((await hoja.textContent())!, /¿No sabes los kWh\? Pon solo la batería y Nodo los calcula\./);
      assert.equal(await hoja.getByLabel("Litros").count(), 0);
      assert.equal(await hoja.getByRole("button", { name: /Llené el tanque/ }).count(), 0);
      await resultado(hoja).getByText(/Te costó/).waitFor();
      const r = (await resultado(hoja).textContent())!;
      assert.match(r, /Te costó \(estimado\)\s*\$30/, "con la tarifa de luz: estimado y dicho");
      assert.match(r, /Alcanza para|Rindió/);
      await hoja.getByText("No va a Finanzas: ya viene en tu recibo de luz.").waitFor();
      assert.equal(await hoja.getByRole("checkbox", { name: /También en Finanzas/ }).count(), 0);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await page.waitForTimeout(250);
      await captura(page, `auto-carga-casa-${vista.nombre}-${tema}`, { fullPage: false });
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  const hoja = await abrirHoja(page, area, "Monteal Cumbre");
  await hoja.getByRole("group", { name: "Qué cargaste" }).getByRole("button", { name: "En casa" }).click();
  await hoja.getByLabel("Batería al empezar").fill("20");
  await hoja.getByLabel("Al terminar").fill("100");
  await resultado(hoja).getByText(/Te costó/).waitFor();
  await hoja.getByRole("button", { name: "Me faltó anotar una carga antes" }).click();
  await hoja.getByRole("button", { name: "Guardar carga" }).click();
  await page.locator(".aviso.ver").getByText("Carga guardada", { exact: true }).waitFor();
  const ficha = await accion<{ cargas: { energia: string; falto: boolean; costo: string | null; costo_estimado: boolean; kwh_estimados: boolean; bateria_ini: number | null }[] }>(page, "auto.ficha_auto", { area, auto: "Monteal Cumbre" });
  const nueva = ficha.cargas.find((c) => c.bateria_ini === 20)!;
  assert.equal(nueva.falto, true);
  assert.equal(nueva.costo, "30.00");
  assert.ok(nueva.costo_estimado && nueva.kwh_estimados);
  const cuentas = await accion<{ cuentas: { saldo: string }[] }>(page, "finanzas.resumen", { area: finanzas, campos: ["cuentas"] });
  assert.equal(cuentas.cuentas[0]!.saldo, "50000.00", "en casa no se anota nada en Finanzas");
  await contexto.close();
});

test("pública anota el gasto por omisión; la tarifa escrita en casa se guarda en el auto; los demás motores piden lo suyo", async () => {
  const { area, sesion } = await preparar();
  const { contexto, page, errores } = await abrir(sesion, VISTAS[1].opciones);
  let hoja = await abrirHoja(page, area, "Monteal Cumbre");
  await hoja.getByRole("group", { name: "Qué cargaste" }).getByRole("button", { name: "Pública" }).click();
  await hoja.getByLabel("Energía").fill("20");
  await hoja.getByLabel("Pagaste").fill("180");
  await hoja.getByRole("checkbox", { name: /También en Finanzas/ }).waitFor();
  assert.equal(await hoja.getByRole("checkbox", { name: /También en Finanzas/ }).isChecked(), true);
  assert.equal(await hoja.getByLabel("Tu tarifa").count(), 0, "la tarifa de luz es de la carga en casa");
  await hoja.getByRole("button", { name: "Cancelar" }).click();
  // un eléctrico: solo kWh; sin tanque ni litros
  hoja = await abrirHoja(page, area, "Lumea Brisa");
  await hoja.getByRole("group", { name: "Qué cargaste" }).getByRole("button", { name: "En casa" }).waitFor();
  assert.equal(await hoja.getByRole("group", { name: "Qué cargaste" }).getByRole("button", { name: "Gasolina" }).count(), 0);
  assert.equal(await hoja.getByLabel("Km con batería desde la carga anterior (opcional)").count(), 0, "solo en los enchufables");
  await hoja.getByLabel("Tu tarifa").fill("3.50");
  await hoja.getByLabel("Energía").fill("10");
  await resultado(hoja).getByText(/Te costó/).waitFor();
  assert.match((await resultado(hoja).textContent())!, /\$35/);
  await hoja.getByRole("button", { name: "Guardar carga" }).click();
  await page.locator(".aviso.ver").getByText("Carga guardada", { exact: true }).waitFor();
  const ficha = await accion<{ auto: { tarifa_luz: string } }>(page, "auto.ficha_auto", { area, auto: "Lumea Brisa" });
  assert.equal(ficha.auto.tarifa_luz, "3.50");
  // diésel y gasolina: litros y «Llené el tanque»
  const diesel = await accion<{ auto: string }>(page, "auto.definir_auto", { area, nombre: "Cobre Roja", motor: "Diésel", tipo: "Pickup", color: "Rojo", moneda: "MXN", motivo: "prueba" });
  assert.ok(diesel.auto);
  hoja = await abrirHoja(page, area, "Cobre Roja");
  assert.equal(await hoja.getByRole("group", { name: "Qué cargaste" }).count(), 0, "un diésel carga diésel y nada más");
  await hoja.getByLabel("Litros").waitFor();
  await hoja.getByRole("button", { name: /Llené el tanque/ }).waitFor();
  assert.equal(await hoja.getByRole("button", { name: /Llené el tanque/ }).getAttribute("aria-pressed"), "true");
  assert.deepEqual(errores, []);
  await contexto.close();
});

test("un monto grande pide confirmar el gasto en Finanzas y, mientras, no se guarda ninguno de los dos", async () => {
  const { area, finanzas, sesion } = await preparar();
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  const hoja = await abrirHoja(page, area);
  await hoja.getByLabel("Litros").fill("300");
  await hoja.getByLabel("Pagaste").fill("9000");
  await hoja.getByLabel("Kilómetros del tablero").fill("31400");
  await resultado(hoja).getByText("Rindió").waitFor();
  await hoja.getByRole("button", { name: "Guardar carga" }).click();
  const confirma = page.getByRole("dialog", { name: "Confirma el gasto" });
  await confirma.getByText("Son $9,000.00 en Finanzas. ¿Lo anoto?").waitFor();
  await captura(page, "auto-carga-confirmar-1280-claro", { fullPage: false });
  const antes = await accion<{ cuentas: { saldo: string }[] }>(page, "finanzas.resumen", { area: finanzas, campos: ["cuentas"] });
  assert.equal(antes.cuentas[0]!.saldo, "50000.00");
  const cargas = async () => (await accion<{ cargas: { km: number | null }[] }>(page, "auto.ficha_auto", { area, auto: "Norvia Alba" })).cargas.filter((c) => c.km === 31400).length;
  assert.equal(await cargas(), 0);
  await confirma.getByRole("button", { name: "Sí, anotar" }).click();
  await page.locator(".aviso.ver").getByText(/También en Finanzas/).waitFor();
  assert.equal(await cargas(), 1);
  const despues = await accion<{ cuentas: { saldo: string }[] }>(page, "finanzas.resumen", { area: finanzas, campos: ["cuentas"] });
  assert.equal(despues.cuentas[0]!.saldo, "41000.00");
  await contexto.close();
});

test("si la llamada falla no queda ninguno de los dos, y reintentar no duplica", async () => {
  const { area, finanzas, sesion } = await preparar();
  const { contexto, page } = await abrir(sesion, VISTAS[0].opciones);
  const hoja = await abrirHoja(page, area);
  await hoja.getByLabel("Litros").fill("20");
  await hoja.getByLabel("Pagaste").fill("480");
  await hoja.getByLabel("Kilómetros del tablero").fill("31300");
  await resultado(hoja).getByText("Rindió").waitFor();
  await hoja.getByRole("checkbox", { name: /También en Finanzas/ }).waitFor();
  // la carga se guarda, pero la respuesta se pierde en el camino
  let perder = true;
  await page.route("**/acciones/auto.anotar_carga", async (r) => {
    if (!perder || r.request().postDataJSON().prueba) return r.continue();
    perder = false;
    await r.fetch();
    await r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "interno", mensaje: "falló algo adentro" }) });
  });
  await hoja.getByRole("button", { name: "Guardar carga" }).click();
  await hoja.getByRole("alert").waitFor();
  await hoja.getByRole("button", { name: "Guardar carga" }).click();
  await page.locator(".aviso.ver").getByText(/Carga guardada/).waitFor();
  const ficha = await accion<{ cargas: { km: number | null }[] }>(page, "auto.ficha_auto", { area, auto: "Norvia Alba" });
  assert.equal(ficha.cargas.filter((c) => c.km === 31300).length, 1);
  const cuentas = await accion<{ cuentas: { saldo: string }[] }>(page, "finanzas.resumen", { area: finanzas, campos: ["cuentas"] });
  assert.equal(cuentas.cuentas[0]!.saldo, "49520.00");
  await contexto.close();
});

test("sin un área de Finanzas donde escribir, la hoja no ofrece anotar el gasto", async () => {
  const { area, sesion } = await preparar(false);
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  const hoja = await abrirHoja(page, area);
  await hoja.getByLabel("Litros").fill("20");
  await hoja.getByLabel("Pagaste").fill("480");
  assert.equal(await hoja.getByRole("checkbox", { name: /También en Finanzas/ }).count(), 0);
  await hoja.getByLabel("Kilómetros del tablero").fill("31300");
  await hoja.getByRole("button", { name: "Guardar carga" }).click();
  await page.locator(".aviso.ver").getByText("Carga guardada", { exact: true }).waitFor();
  const id = await idDelAuto(page, area, "Norvia Alba");
  assert.ok(id);
  await contexto.close();
});
