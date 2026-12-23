import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
// el «hoy» del servidor (la zona de la cuenta), no el UTC del navegador
let hoyServidor = "";
const dia = (n: number) => new Date(Date.parse(`${hoyServidor}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Un área con 10,000.00 en la cuenta, una renta de 3,000.00 en 2 días y un sueldo de 15,000.00 en 5. */
async function preparar(page: Page) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  hoyServidor = (await accion(page, "finanzas.resumen", { area: f.area })).hoy;
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  const nomina = (await crear(f.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).registro;
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "10000.00", fecha: dia(-3), motivo: "arranque" });
  const cargo = (nombre: string, monto: string, fecha: string) => crear(f.colecciones.recurrentes, { nombre, monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: fecha, cuenta: nomina, estado: "activo" });
  await cargo("Renta", "3000.00", dia(2));
  await crear(f.colecciones.ingresos_recurrentes, { nombre: "Sueldo", monto: "15000.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: dia(5), cuenta: nomina, estado: "activo" });
  return { area: f.area as string, colecciones: f.colecciones as Record<string, string>, cargo, nomina };
}

const sinDesborde = async (page: Page, donde: string) => {
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.ventana, `${donde} se desborda: ${ancho.doc} > ${ancho.ventana}`);
};
const chicos = (page: Page, selector: string) =>
  page.evaluate((s) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim().slice(0, 30)), selector);

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): sin plan, lo libre hasta el próximo ingreso, su desglose, el faltante y los montos ocultos`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`puedes${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, cargo } = await preparar(page);

    await page.goto(`/a/${area}`);
    const hoja = page.getByRole("region", { name: "Cuánto te conviene gastar" });
    // 10,000 menos la renta de 3,000 hasta el sueldo: 7,000 libres, sin cifra al día porque no hay plan
    await hoja.getByText("Tienes libre hasta tu próximo ingreso").waitFor();
    await hoja.getByText("$7,000", { exact: true }).waitFor();
    await hoja.getByText("Es lo que tienes, no lo que conviene gastar. Elige un plan y te digo cuánto.").waitFor();
    assert.equal(await hoja.locator("p", { hasText: /al día/ }).count(), 0);
    await hoja.getByRole("button", { name: "¿De dónde sale?" }).click();
    const filas = hoja.locator(".fin-desglose > li");
    assert.deepEqual(await filas.locator("span:first-child").allInnerTexts().then((t) => t.map((x) => x.replace(/\s+/g, " ").trim())), ["Tienes en efectivo y cuentas", `Renta · ${new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(dia(2))).replace(/\./g, "").replace(" de ", " ")}`, "Tienes libre"]);
    await hoja.getByRole("group", { name: /Lo que te queda libre/ }).getByText("−$3,000").waitFor();
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/puedes-${esquema}.png`, fullPage: true });
    assert.deepEqual(await chicos(page, ".fin-puedes .boton"), []);
    await sinDesborde(page, "«Cuánto te conviene gastar»");

    // con el modo de ocultar montos, ninguna cifra queda escrita
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.reload();
    const oculta = page.getByRole("region", { name: "Cuánto te conviene gastar" });
    await oculta.getByText("Tienes libre hasta tu próximo ingreso").waitFor();
    assert.doesNotMatch(await oculta.innerText(), /\$\d/);
    await page.evaluate(() => localStorage.removeItem("nodo.oculto"));

    // un cargo de 9,000 antes del sueldo: faltan 2,000 y se dice en llano
    await cargo("Seguro", "9000.00", dia(3));
    await page.reload();
    const falta = page.getByRole("region", { name: "Cuánto te conviene gastar" });
    await falta.locator("p", { hasText: /Te faltarían \$2,000 antes de tu próximo pago/ }).waitFor();
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/puedes-falta-${esquema}.png`, fullPage: true });
    await contexto.close();
  });

  test(`en un teléfono (${esquema}): con plan dice cuánto conviene gastar y abre el desglose`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`conviene${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, colecciones, nomina } = await preparar(page);
    // un ingreso con fecha de hoy cuenta en este mes aunque el sueldo de dentro de 5 días caiga en el siguiente
    await accion(page, "nucleo.crear_registro", { coleccion: colecciones.ingresos_recurrentes, datos: { nombre: "Quincena", monto: "10000.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: hoyServidor, cuenta: nomina, estado: "activo" }, unidad: "pesos", motivo: "prueba" });
    await accion(page, "finanzas.elegir_plan", { area, plan: "50_30_20", motivo: "elijo" });

    await page.goto(`/a/${area}`);
    const hoja = page.getByRole("region", { name: "Cuánto te conviene gastar" });
    await hoja.getByText(/Te conviene gastar hasta el/).waitFor();
    await hoja.getByRole("button", { name: "¿De dónde sale?" }).click();
    await hoja.getByText("Ingresos del mes").waitFor();
    await hoja.getByText("Queda para el mes").waitFor();
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/conviene-${esquema}.png`, fullPage: true });
    assert.deepEqual(await chicos(page, ".fin-puedes .boton"), []);
    await sinDesborde(page, "«Cuánto te conviene gastar»");
    await contexto.close();
  });
}

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): «Parece que esto se repite» pide confirmación, «No es fijo» se recuerda y avisa de una subida`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`repite${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, colecciones, nomina } = await preparar(page);
    const gasto = (concepto: string, monto: string, fecha: string) => accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nómina", clase: "gasto", monto, concepto, fecha, motivo: "prueba" });
    // tres meses seguidos de Netflix y de Gimnasio; la Renta ya es fijo y sube en el último cargo
    for (const [i, f] of [-60, -30, 0].entries()) {
      await gasto("NETFLIX.COM 1234", "199.00", dia(f));
      await gasto("Gimnasio", "450.00", dia(f));
      await gasto("Renta", i === 2 ? "3500.00" : "3000.00", dia(f));
    }
    const antes = (await accion(page, "nucleo.leer_registros", { coleccion: colecciones.movimientos, limite: 100 })).registros?.length;

    await page.goto(`/a/${area}`);
    const hoja = page.getByRole("region", { name: "Parece que esto se repite" });
    await hoja.getByText("NETFLIX.COM 1234").waitFor();
    assert.match(await hoja.innerText(), /Sumarían \$649\.00 al mes/);
    assert.match(await hoja.innerText(), /Renta[\s\S]*\$3,000\.00 → \$3,500\.00/);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/repite-${esquema}.png`, fullPage: true });
    assert.deepEqual(await chicos(page, ".fin-repite .boton"), []);
    await sinDesborde(page, "«Parece que esto se repite»");

    // «No es fijo» lo recuerda aunque se recargue
    await hoja.locator("li", { hasText: "Gimnasio" }).getByRole("button", { name: "No es fijo" }).click();
    await page.reload();
    await hoja.getByText("NETFLIX.COM 1234").waitFor();
    assert.equal(await hoja.getByText("Gimnasio").count(), 0);

    // «Hacerlo fijo» pide confirmación y, al cancelar, no crea nada
    await hoja.getByRole("button", { name: "Hacerlo fijo" }).click();
    const dialogo = page.getByRole("dialog");
    await dialogo.getByText(/«NETFLIX\.COM 1234», \$199\.00 cada mes desde Nómina/).waitFor();
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/repite-confirmar-${esquema}.png` });
    await dialogo.getByRole("button", { name: "Cancelar" }).click();
    const fijos = async () => (await accion(page, "nucleo.leer_registros", { coleccion: colecciones.recurrentes, limite: 100 })).registros.length;
    assert.equal(await fijos(), 1); // solo la Renta
    await hoja.getByRole("button", { name: "Hacerlo fijo" }).click();
    await dialogo.getByRole("button", { name: "Sí, crear" }).click();
    await page.getByText("«NETFLIX.COM 1234» ya es un cargo fijo").waitFor();
    assert.equal(await fijos(), 2);
    // no escribió movimientos: solo el cargo fijo
    assert.equal((await accion(page, "nucleo.leer_registros", { coleccion: colecciones.movimientos, limite: 100 })).registros?.length, antes);
    assert.ok(nomina);
    await contexto.close();
  });
}

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): «Deudas» muestra cada deuda una sola vez, con su barra de proporción`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`deudas${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, colecciones } = await preparar(page);
    const cuenta = (datos: object) => accion(page, "nucleo.crear_registro", { coleccion: colecciones.cuentas, datos, unidad: "pesos", motivo: "prueba" });
    await cuenta({ nombre: "Tarjeta Azul", clase: "credito", moneda: "MXN", limite: "20000", dia_corte: 5, dia_pago: 25 });
    await cuenta({ nombre: "Auto", clase: "prestamo", moneda: "MXN" });
    await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Tarjeta Azul", saldo: "-3000.00", fecha: dia(-3), motivo: "arranque" });
    await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Auto", saldo: "-9000.00", fecha: dia(-3), motivo: "arranque" });
    await page.goto(`/a/${area}`);
    await page.getByRole("link", { name: "Deudas", exact: true }).click();
    const quien = page.getByRole("region", { name: "Quién se lleva tu deuda" });
    await quien.waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/deudas-${esquema}.png`, fullPage: true });
    assert.equal(await quien.locator(".fila-barra").count(), 2);
    assert.match(await quien.locator(".fila-barra").first().innerText(), /Auto[\s\S]*75\s%[\s\S]*\$9,000\.00\sde\s\$12,000\.00/);
    // la lista aparte con las mismas cantidades ya no está
    assert.equal(await page.getByRole("region", { name: "Deudas", exact: true }).count(), 0);
    assert.equal(await page.locator(".hoja .lista-filas").filter({ hasText: "Tarjeta Azul" }).count(), 0);
    await page.waitForTimeout(1000);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/deudas-${esquema}.png`, fullPage: true });
    await sinDesborde(page, "Deudas");
    await contexto.close();
  });
}

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): «De dónde viene» cambia de periodo y lo recuerda`, async () => {
    const contexto = await entorno.contexto({ ...TELEFONO, colorScheme: esquema });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo(`periodo${esquema}`));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const { area, colecciones, nomina } = await preparar(page);
    const ingreso = (concepto: string, importe: string, fecha: string) =>
      accion(page, "nucleo.crear_registro", { coleccion: colecciones.movimientos, datos: { fecha, cuenta: nomina, importe, moneda: "MXN", concepto, clase: "ingreso", procedencia: concepto }, unidad: "pesos", motivo: "prueba" });
    await ingreso("Clases", "300.00", dia(-20));
    await ingreso("Ventas", "4000.00", dia(-80));

    const { tableros } = await accion(page, "nucleo.listar_tableros", { area });
    await page.goto(`/a/${area}/${tableros.find((t: { nombre: string }) => t.nombre === "Ingresos").tablero}`);
    const hoja = page.locator("section", { has: page.getByRole("heading", { name: "De dónde viene", exact: true }) }).last();
    const periodo = hoja.getByRole("group", { name: "Periodo" });
    await hoja.getByText("$4,300").first().waitFor();
    assert.equal(await periodo.getByRole("button", { name: "90 días" }).getAttribute("aria-pressed"), "true");
    await periodo.getByRole("button", { name: "30 días" }).click();
    await hoja.getByText("$300").first().waitFor();
    assert.equal(await hoja.getByText("Ventas").count(), 0);
    assert.deepEqual(await chicos(page, ".periodos button"), []);
    await sinDesborde(page, "«De dónde viene»");
    if (CAPTURAS) await hoja.screenshot({ path: `${CAPTURAS}/periodo-${esquema}.png` });
    await page.reload();
    await hoja.getByText("$300").first().waitFor();
    await periodo.getByRole("button", { name: "7 días" }).click();
    await hoja.getByText("Nada en este periodo.").waitFor();
    await contexto.close();
  });
}
