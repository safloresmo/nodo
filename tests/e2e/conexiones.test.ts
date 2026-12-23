import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// Las conexiones de dinero en pantalla (docs/plan/conexiones.md): la casilla al anotar, los dos lados que se siguen, la pregunta al quitar
// uno, «es de…» en Finanzas y «Lo que te cuesta cada cosa», a 390 y a 1280. Con CAPTURAS=<carpeta> guarda lo que se ve.

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: () => new Date("2026-12-15T18:00:00Z") });
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const HOY = "2026-12-15";
const ANCHOS = [
  ["390", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ["1280", { viewport: { width: 1280, height: 900 } }],
] as const;
const motivo = "prueba";

async function casaNueva(page: Page, quien: string) {
  await registrarse(page, usuarioNuevo(quien));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const crear = async (id: string, nombre: string) => accion(page, id, { espacio, nombre, motivo });
  const fin = await crear("finanzas.crear_finanzas", "Finanzas");
  const reg = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, motivo });
  await reg(fin.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await reg(fin.colecciones.cuentas, { nombre: "Tarjeta de crédito Platino Internacional", clase: "credito", moneda: "MXN" });
  for (const nombre of ["Viajes", "Casa y servicios", "Salud", "Mascotas", "Auto y gasolina"]) await reg(fin.colecciones.categorias, { nombre, tipo: "gasto" });
  await accion(page, "finanzas.saldo_inicial", { area: fin.area, cuenta: "Nómina", saldo: "900000.00", fecha: "2026-01-01", motivo });
  return { espacio, crear, reg, fin };
}
const saldo = async (page: Page, area: string) => (await accion(page, "finanzas.resumen", { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Nómina").saldo;
const seSale = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const foto = async (page: Page, nombre: string, entera = true) => {
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: entera });
};

for (const [ancho, contexto] of ANCHOS) {
  test(`${ancho}: el gasto del viaje va a Finanzas, se corrige en un lado y al quitarlo pregunta`, async () => {
    const ctx = await entorno.contexto(contexto);
    const page = await ctx.newPage();
    const { crear, fin } = await casaNueva(page, `cxv${ancho}`);
    const v = await crear("viajes.crear_viajes", "Viajes");
    const viaje = (await accion(page, "viajes.definir_viaje", { area: v.area, destino: "Lago Azul", salida: "2026-12-12", regreso: "2026-12-20", moneda: "MXN", presupuesto: "20000", motivo })).viaje;

    await page.goto(`/a/${v.area}/viajes/${viaje}`);
    await page.getByRole("button", { name: /Anotar (un )?gasto|Añadir gasto/ }).first().click();
    const hoja = page.getByRole("dialog", { name: "Anotar gasto" });
    await hoja.getByLabel("En qué fue").fill("Cena en el muelle");
    await hoja.getByLabel("Monto").fill("800");
    await hoja.getByLabel("Fecha").fill(HOY);
    // la primera vez está apagada: la enciende la persona, y trae la cuenta y la categoría puestas
    const casilla = hoja.getByRole("checkbox", { name: /También en Finanzas/ });
    await casilla.waitFor();
    assert.equal(await casilla.isChecked(), false);
    await casilla.check();
    await hoja.getByText("Nómina · Viajes").waitFor();
    await hoja.getByRole("button", { name: "Cambiar la cuenta de Finanzas" }).click();
    await hoja.getByRole("combobox", { name: /^Cuenta/ }).waitFor();
    await foto(page, `casilla-viaje-${ancho}`, false);
    assert.deepEqual(await revisar(page, "hoja del gasto"), []);
    await hoja.getByRole("button", { name: "Anotar", exact: true }).click();
    await page.locator(".aviso.ver").getByText("Gasto anotado. También en Finanzas, con Nómina").waitFor();
    assert.equal(await saldo(page, fin.area), "899200.00");

    // la segunda vez ya viene encendida
    await page.getByRole("button", { name: /Anotar (un )?gasto|Añadir gasto/ }).first().click();
    await hoja.getByText("Nómina · Viajes").waitFor();
    assert.equal(await casilla.isChecked(), true);
    await page.keyboard.press("Escape");

    // corregirlo desde el viaje corrige Finanzas
    await page.getByRole("button", { name: "Cena en el muelle" }).click();
    const ficha = page.getByRole("dialog").first();
    await ficha.getByRole("link", { name: "En Finanzas, con Nómina" }).waitFor();
    await foto(page, `gasto-conectado-${ancho}`, false);
    assert.deepEqual(await revisar(page, "gasto conectado"), []);
    await ficha.getByLabel("Monto").fill("850");
    await ficha.getByRole("button", { name: "Guardar" }).click();
    await page.locator(".aviso.ver").getByText("Registro cambiado").waitFor();
    assert.equal(await saldo(page, fin.area), "899150.00");

    // en Finanzas dice de dónde vino y lleva allá
    await page.getByRole("button", { name: "Cena en el muelle" }).click();
    await ficha.getByRole("link", { name: "En Finanzas, con Nómina" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "De tu viaje a Lago Azul" }).waitFor();
    await foto(page, `movimiento-de-un-viaje-${ancho}`, false);
    // quitarlo pregunta por el otro lado, y deshacer devuelve los dos
    await page.getByRole("dialog").getByRole("button", { name: "Archivar" }).click();
    const pregunta = page.getByRole("dialog", { name: "También está en Viajes" });
    await pregunta.waitFor();
    await foto(page, `pregunta-${ancho}`, false);
    assert.deepEqual(await revisar(page, "pregunta"), []);
    await pregunta.getByRole("button", { name: "De los dos" }).click();
    const aviso = page.locator(".aviso.ver");
    await aviso.getByText("Registro archivado").waitFor();
    assert.equal(await saldo(page, fin.area), "900000.00");
    assert.equal((await accion(page, "viajes.ficha_viaje", { area: v.area, viaje })).gastos.length, 0);
    await aviso.getByRole("button", { name: "Deshacer" }).click();
    await page.waitForFunction(() => !document.querySelector(".aviso.ver")?.textContent?.includes("archivado"));
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(await saldo(page, fin.area), "899150.00");
    assert.equal((await accion(page, "viajes.ficha_viaje", { area: v.area, viaje })).gastos.length, 1);

    // $5,000 o más pregunta y, si se cancela, no guarda ninguno de los dos
    await page.goto(`/a/${v.area}/viajes/${viaje}`);
    await page.getByRole("button", { name: /Anotar (un )?gasto|Añadir gasto/ }).first().click();
    await hoja.getByLabel("En qué fue").fill("Hotel");
    await hoja.getByLabel("Monto").fill("8,000.00");
    await hoja.getByText("Nómina · Viajes").waitFor();
    await hoja.getByRole("button", { name: "Anotar", exact: true }).click();
    const confirma = page.getByRole("dialog", { name: "Confirma el gasto" });
    await confirma.getByText("Son $8,000.00 en Finanzas").waitFor();
    await confirma.getByRole("button", { name: "Cancelar" }).click();
    assert.equal(await saldo(page, fin.area), "899150.00");
    await hoja.getByRole("button", { name: "Anotar", exact: true }).click();
    await confirma.getByRole("button", { name: "Sí, anotar" }).click();
    await page.locator(".aviso.ver").getByText(/También en Finanzas/).waitFor();
    assert.equal(await saldo(page, fin.area), "891150.00");
  });

  test(`${ancho}: un pago de la casa y un gasto de salud, y «es de…» desde Finanzas`, async () => {
    const ctx = await entorno.contexto({ ...contexto, colorScheme: "dark" });
    const page = await ctx.newPage();
    const { crear, fin } = await casaNueva(page, `cxc${ancho}`);
    const c = await crear("casa.crear_casa", "Casa");
    await accion(page, "casa.registrar_vencimiento", { area: c.area, concepto: "Luz", fecha: HOY, cada_meses: 2, pago: true, costo: "540.00", motivo });
    await page.goto(`/a/${c.area}`);
    await page.getByRole("button", { name: "Pagado: Luz" }).click();
    await page.getByRole("checkbox", { name: /También en Finanzas/ }).check();
    await page.getByText("Nómina · Casa y servicios").waitFor();
    await page.getByLabel("Cuánto fue de Luz").scrollIntoViewIfNeeded();
    await foto(page, `pago-de-casa-${ancho}`, false);
    assert.equal(await seSale(page), 0);
    await page.getByRole("button", { name: "Guardar pago" }).click();
    await page.locator(".aviso.ver").getByText(/También en Finanzas, con Nómina/).waitFor();
    assert.equal(await saldo(page, fin.area), "899460.00");
    await page.getByText("Lo que ya pagaste").click();
    await page.getByRole("button", { name: /^Luz/ }).waitFor();

    const s = await crear("salud.crear_salud", "Salud");
    await page.goto(`/a/${s.area}/salud/gastos`);
    await page.getByText("¿Cuánto te cuesta tu salud?").waitFor();
    await foto(page, `salud-sin-gastos-${ancho}`);
    await page.getByRole("button", { name: "Anotar un gasto" }).click();
    const hoja = page.getByRole("dialog", { name: "Anotar un gasto de salud" });
    await hoja.getByLabel("Qué fue").fill("Dermatólogo");
    await hoja.getByLabel("Cuánto costó").fill("900");
    await hoja.getByRole("checkbox", { name: /También en Finanzas/ }).check();
    await hoja.getByRole("button", { name: "Cambiar la cuenta de Finanzas" }).click();
    await hoja.getByText("En Finanzas solo dirá «Salud»").waitFor();
    await foto(page, `casilla-salud-${ancho}`, false);
    assert.deepEqual(await revisar(page, "hoja de salud"), []);
    await hoja.getByRole("button", { name: "Anotar", exact: true }).click();
    await page.locator(".aviso.ver").getByText(/También en Finanzas/).waitFor();
    const movs = await accion(page, "finanzas.movimientos", { area: fin.area, clase: "gasto" });
    assert.ok(!JSON.stringify(movs).includes("Dermat"));
    await page.getByRole("button", { name: "Dermatólogo" }).waitFor();
    await foto(page, `salud-gastos-${ancho}`);
    assert.equal(await seSale(page), 0);

    // desde Finanzas: «¿De qué es?»
    const m = await accion(page, "finanzas.registrar_movimiento", { area: fin.area, cuenta: "Nómina", monto: "650.00", concepto: "Plomero", fecha: HOY, motivo });
    await page.goto(`/a/${fin.area}?registro=${m.movimiento}&coleccion=${fin.colecciones.movimientos}`);
    const ficha = page.getByRole("dialog").first();
    await ficha.getByLabel("¿De qué es este gasto?").selectOption({ label: "Casa" });
    await foto(page, `es-de-${ancho}`, false);
    await ficha.getByRole("button", { name: "Conectar" }).click();
    await page.locator(".aviso.ver").getByText("Quedaron conectados").waitFor();
    assert.equal((await accion(page, "casa.resumen_casa", { area: c.area, campos: ["cuidados"] })).cuidados.pagados.filter((x: any) => x.concepto === "Plomero").length, 1);
  });

  test(`${ancho}: «Lo que te cuesta cada cosa», sin nada, con mucho, con importes ocultos y con parecidos`, async () => {
    const ctx = await entorno.contexto(contexto);
    const page = await ctx.newPage();
    const { crear, fin } = await casaNueva(page, `cxl${ancho}`);
    await page.goto(`/a/${fin.area}/finanzas/costos`);
    await page.getByText("Anótalo una vez y velo en los dos lados").waitFor();
    await foto(page, `costos-vacio-${ancho}`);
    assert.equal(await seSale(page), 0);

    const v = await crear("viajes.crear_viajes", "Viajes");
    const con = { finanzas: { area: fin.area, cuenta: "Nómina" } };
    const grande = async (id: string, entrada: object) => {
      try {
        return await accion(page, id, { ...entrada, ...con, motivo });
      } catch (e) {
        const codigo = /"confirmacion":"(\w+)"/.exec(String((e as Error).message))?.[1];
        if (!codigo) throw e;
        return accion(page, id, { ...entrada, ...con, motivo, confirmacion: codigo });
      }
    };
    const viajeDe = async (destino: string) => (await accion(page, "viajes.definir_viaje", { area: v.area, destino, salida: "2026-02-01", regreso: "2026-12-20", moneda: "MXN", motivo })).viaje;
    const largo = await viajeDe("San Cristóbal de las Casas y las Lagunas de Montebello");
    const corto = await viajeDe("Sierra");
    for (const [fecha, monto] of [["2026-02-10", "4200.00"], ["2026-05-03", "3100.50"], ["2026-11-20", "4999.99"]]) await grande("viajes.anotar_gasto", { area: v.area, viaje: largo, concepto: "Hospedaje", categoria: "Hospedaje", monto, fecha });
    await grande("viajes.anotar_gasto", { area: v.area, viaje: corto, concepto: "Cabaña", categoria: "Hospedaje", monto: "1800.00", fecha: "2026-06-02" });
    const c = await crear("casa.crear_casa", "Casa");
    for (let m = 1; m <= 12; m++) await grande("casa.anotar_pago", { area: c.area, concepto: "Renta", monto: "4850.00", fecha: `2026-${String(m).padStart(2, "0")}-01` });
    const s = await crear("salud.crear_salud", "Salud");
    for (const [fecha, monto] of [["2026-03-10", "850.00"], ["2026-12-03", "2400.00"]]) await grande("salud.anotar_gasto_de_salud", { area: s.area, concepto: "Dentista", monto, fecha });
    const p = await crear("mascotas.crear_mascotas", "Mascotas");
    const luna = (await accion(page, "mascotas.definir_mascota", { area: p.area, nombre: "Luna", especie: "Gato", motivo })).mascota;
    await grande("mascotas.anotar_cuidado", { area: p.area, mascota: luna, que: "Vacuna", costo: "620.00", fecha: "2026-08-08" });
    const a = await crear("auto.crear_auto", "Auto");
    const rayo = (await accion(page, "auto.definir_auto", { area: a.area, nombre: "Rayo", motor: "Gasolina", motivo })).auto;
    for (const mes of ["04", "07", "10"]) await grande("auto.anotar_carga", { area: a.area, auto: rayo, energia: "Gasolina", cantidad: 40, costo: "980.00", fecha: `2026-${mes}-12` });
    // lo que ya estaba en los dos lados sin conectar
    for (const [n, monto] of [["Museo", "220.00"], ["Restaurante El Mirador de la Montaña Encantada", "1340.00"]]) {
      await accion(page, "viajes.anotar_gasto", { area: v.area, viaje: corto, concepto: n, categoria: "Comida", monto, fecha: "2026-06-03", motivo, finanzas: false });
      await accion(page, "finanzas.registrar_movimiento", { area: fin.area, cuenta: "Nómina", monto, concepto: n === "Museo" ? "MUSEO SIERRA SA DE CV" : n, fecha: "2026-06-04", motivo });
    }

    await page.reload();
    await page.getByRole("heading", { name: "Tu casa" }).waitFor();
    const hoja = page.getByRole("region", { name: "Lo que más te cuesta" });
    assert.match(await hoja.innerText(), /\$58,200\.00/);
    await page.getByRole("heading", { name: "Encontré 2 gastos que parecen los mismos" }).waitFor();
    await page.getByLabel("Cuenta habitual").first().waitFor();
    await foto(page, `costos-muchos-${ancho}`);
    assert.equal(await seSale(page), 0);
    // «A la barra» es del marco y no se ve hasta enfocarlo
    assert.deepEqual((await revisar(page, "lo que te cuesta")).filter((x) => !x.includes("a-la-barra")), []);
    // el dibujo es el dato: el ticket de la casa tiene un tramo por mes y es el más largo
    const tramos = await hoja.locator("li").evaluateAll((lis) => lis.map((li) => [...li.querySelectorAll("rect.cx-mes")].map((r) => Number(r.getAttribute("height")))));
    assert.equal(tramos[0]!.length, 12);
    const largos = tramos.map((t) => t.reduce((x, y) => x + y, 0));
    // los más chicos tienen un largo mínimo para que se vean
    assert.ok(largos.every((x, i) => i === 0 || x <= largos[i - 1]! + 3), String(largos));
    // por mes
    await page.getByLabel("Mes").selectOption({ label: "Mayo" });
    await hoja.getByText("Lo que más te ha costado en mayo de 2026").waitFor();
    assert.match(await hoja.innerText(), /\$4,850\.00/);
    await page.getByLabel("Mes").selectOption("");

    // solo se conecta lo que la persona deja marcado
    await page.getByRole("checkbox", { name: /Museo/ }).uncheck();
    await page.getByRole("button", { name: "Conectar 1" }).click();
    await page.locator(".aviso.ver").getByText("Un gasto conectado").waitFor();
    await page.getByRole("heading", { name: "Encontré un gasto que parece el mismo" }).waitFor();

    // alguien sin acceso a Finanzas corrigió su lado: se ve aquí y se elige en su hoja
    await entorno.base.admin().then(async (db) => {
      await db.query("update records set data = jsonb_set(data, '{monto}', '190000'), version = version + 1 where data->>'concepto' = 'Cabaña' and data ? 'viaje' and area_id = $1", [v.area]);
      await db.end();
    });
    await page.reload();
    await page.getByRole("heading", { name: "Un gasto ya no dice lo mismo en los dos lados" }).waitFor();
    await foto(page, `costos-separado-${ancho}`);
    await page.getByRole("link", { name: "Cabaña" }).click();
    const ficha = page.getByRole("dialog").first();
    await ficha.getByText("¿Cuál es el bueno?").waitFor();
    await ficha.getByText("¿Cuál es el bueno?").scrollIntoViewIfNeeded();
    await foto(page, `elegir-monto-${ancho}`, false);
    assert.deepEqual(await revisar(page, "elegir monto"), []);
    await ficha.getByRole("button", { name: "$1,900.00, de Viajes" }).click();
    await page.locator(".aviso.ver").getByText("Los dos dicen lo mismo").waitFor();

    // en la portada de Finanzas
    await page.goto(`/a/${fin.area}`);
    const portada = page.getByRole("region", { name: "Lo que te cuesta cada cosa" });
    await portada.scrollIntoViewIfNeeded();
    await foto(page, `costos-portada-${ancho}`, false);
    assert.equal(await seSale(page), 0);
    await portada.getByRole("link", { name: "Ver cada cosa" }).click();

    // con los importes ocultos no se lee ninguno y los tickets miden lo mismo
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.reload();
    await page.getByRole("heading", { name: "Tu casa" }).waitFor();
    assert.ok(!/\$\d/.test((await page.locator(".cx-pagina").innerText()).replace("$5,000", "")));
    assert.equal(new Set(await page.locator(".cx-ticket .cx-papel").evaluateAll((ps) => ps.map((x) => x.getAttribute("d")))).size, 1);
    await foto(page, `costos-ocultos-${ancho}`);

    // «No conectar» quita la casilla de esa área
    const modos = page.getByLabel("Sus gastos");
    await modos.first().waitFor();
    const enViajes = page.locator(".cx-areas li", { hasText: "Viajes" }).getByLabel("Sus gastos");
    await enViajes.selectOption("no");
    await page.waitForFunction(() => true);
    await page.goto(`/a/${v.area}/viajes/${corto}`);
    await page.getByRole("button", { name: /Anotar (un )?gasto|Añadir gasto/ }).first().click();
    await page.getByRole("dialog", { name: "Anotar gasto" }).waitFor();
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(await page.getByRole("checkbox", { name: /También en Finanzas/ }).count(), 0);
  });
}
