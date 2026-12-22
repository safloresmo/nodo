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
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1440, height: 900 } } as const;
const pad = (n: number) => String(n).padStart(2, "0");
const mesMas = (mes: string, n: number) => {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5)) - 1 + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
};
const NOMBRE = (mes: string) => new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${mes}-01T00:00:00Z`));
const SOLO = (mes: string) => NOMBRE(mes).replace(/ de \d+$/, "");

/**
 * Una persona con Finanzas y tres meses: hace dos meses una renta de 2,000; el mes pasado un sueldo de 4,000, una renta de 3,000 sin categoría y un
 * seguro de 800 (Salud); este mes un sueldo de 10,000, gastos de 4,500 en dos categorías y 1,000 apartados.
 */
async function persona(page: Page, prefijo: string) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  await crear(f.colecciones.cuentas!, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await crear(f.colecciones.cuentas!, { nombre: "Ahorro", clase: "ahorro", moneda: "MXN" });
  await crear(f.colecciones.categorias!, { nombre: "Comida" });
  await crear(f.colecciones.categorias!, { nombre: "Salud" });
  const hoy = (await accion<{ hoy: string }>(page, "finanzas.resumen", { area: f.area })).hoy;
  const actual = hoy.slice(0, 7);
  const [pasado, antepasado] = [mesMas(actual, -1), mesMas(actual, -2)];
  const mov = (concepto: string, monto: string, categoria: string | null, fecha: string, clase = "gasto") =>
    accion(page, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, clase, ...(categoria ? { categoria } : {}), fecha, motivo: "prueba" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "20000.00", fecha: `${antepasado}-01`, motivo: "arranque" });
  await mov("Renta vieja", "2000.00", null, `${antepasado}-02`);
  await mov("Sueldo", "4000.00", null, `${pasado}-01`, "ingreso");
  await mov("Seguro", "800.00", "Salud", `${pasado}-01`);
  await mov("Renta", "3000.00", null, `${pasado}-15`);
  await mov("Sueldo", "10000.00", null, `${actual}-01`, "ingreso");
  await mov("Súper", "1500.00", "Comida", `${actual}-01`);
  await mov("Café", "500.00", "Comida", `${actual}-01`);
  await mov("Farmacia", "2500.00", "Salud", `${actual}-01`);
  await accion(page, "finanzas.registrar_traspaso", { area: f.area, de: "Nómina", a: "Ahorro", monto: "1000.00", fecha: `${actual}-01`, motivo: "prueba" });
  return { f, actual, pasado, antepasado };
}

const ancho = (page: Page) => page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth] as const);
const texto = async (page: Page) => (await page.locator(".pagina").innerText()).replace(/\s+/g, " ");

for (const [pantalla, opciones] of [["390", MOVIL], ["1440", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Cierre de mes a ${pantalla} px (${tema}): el mes pasado, el en curso, meses, enlaces y montos ocultos`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const { f, actual, pasado, antepasado } = await persona(page, `mes${pantalla === "390" ? "movil" : "escr"}${tema}`);

      // desde la tarjeta de Finanzas en Inicio
      await page.goto("/");
      await page.getByRole("heading", { name: "Inicio" }).waitFor();
      // al llegar la gráfica, el enlace cambia de renglón: se espera al definitivo de cada ancho
      const ver = page.locator(pantalla === "390" ? ".vz-telefono" : ".vz-amplio").getByRole("link", { name: "Ver el mes" });
      await ver.waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/mes-enlace-${pantalla}-${esquema}.png` });
      await ver.click();
      await page.waitForURL(`**/a/${f.area}/mes`);
      await page.getByRole("heading", { name: "Cierre de mes", level: 1 }).waitFor();

      // el mes pasado, completo: la frase y el contra el mes anterior
      await page.goto(`/a/${f.area}/mes?mes=${pasado}`);
      await page.getByRole("heading", { name: NOMBRE(pasado).replace(/^./, (c) => c.toUpperCase()), level: 2 }).waitFor();
      await page.getByText("Gastaste $3,800.00 y recibiste $4,000.00: te quedaron $200.00.").waitFor();
      await page.getByText(new RegExp(`Gastaste \\$1,800\\.00 más que ${SOLO(antepasado)}`)).waitFor();
      await page.getByRole("region", { name: "Los gastos más grandes" }).getByText("Renta").first().waitFor();
      await page.getByRole("region", { name: "Patrimonio" }).waitFor();
      assert.match(await texto(page), /Cerró en \$[\d,]+\.00, \$[\d,]+\.00 (más|menos) que al cierre de/);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/mes-pasado-${pantalla}-${esquema}.png`, fullPage: true });

      // una categoría abre sus movimientos de ese mes
      await page.getByRole("link", { name: /Sin categoría/ }).first().click();
      await page.waitForURL(/\/movimientos\?/);
      await page.locator(".mov-resumen", { hasText: "1 movimiento · gastaste $3,000.00" }).waitFor();
      await page.goBack();
      await page.getByText("Gastaste $3,800.00").waitFor();

      // un gasto grande abre su ficha
      await page.getByRole("region", { name: "Los gastos más grandes" }).getByRole("link", { name: /Seguro/ }).click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.goBack();
      await page.getByText("Gastaste $3,800.00").waitFor();

      // con montos ocultos no queda ninguna cifra
      await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
      await page.reload();
      await page.getByRole("region", { name: "Los gastos más grandes" }).waitFor();
      assert.doesNotMatch(await texto(page), /\$\d/);
      await page.evaluate(() => localStorage.removeItem("nodo.oculto"));

      // las flechas y el selector llegan a otros meses y no pasan del actual
      await page.goto(`/a/${f.area}/mes?mes=${pasado}`);
      await page.getByText("Gastaste $3,800.00").waitFor();
      await page.getByRole("link", { name: /^Mes siguiente/ }).click();
      await page.waitForURL(`**/mes?mes=${actual}`);
      await page.getByRole("heading", { name: `Va ${SOLO(actual)}`, level: 2 }).waitFor();
      await page.getByText("Gastaste $4,500.00 y recibiste $10,000.00: te quedaron $5,500.00.").waitFor();
      assert.match(await texto(page), new RegExp(`Gastaste \\$[\\d,]+\\.00 (más|menos) que el mes pasado al día ${Number((await accion<{ hoy: string }>(page, "finanzas.resumen", { area: f.area })).hoy.slice(8))}`));
      await page.getByRole("region", { name: "Lo que apartaste" }).or(page.getByRole("region", { name: "Lo apartado y las deudas" })).getByText(/Apartaste \$1,000\.00/).waitFor();
      assert.equal(await page.getByRole("link", { name: /^Mes siguiente/ }).count(), 0, "no hay mes después del actual");
      const cats = await page.getByRole("region", { name: "En qué se fue" }).locator(".mes-fila").allInnerTexts();
      assert.deepEqual(cats.map((c) => c.split("\n")[0]), ["Salud", "Comida"]);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/mes-actual-${pantalla}-${esquema}.png`, fullPage: true });
      await page.getByRole("combobox", { name: "Mes" }).selectOption(antepasado);
      await page.waitForURL(`**/mes?mes=${antepasado}`);
      await page.getByText("Gastaste $2,000.00 y no registraste ingresos.").waitFor();
      assert.equal(await page.getByRole("link", { name: /^Mes anterior/ }).count(), 0, "no hay mes antes del primero con movimientos");

      // sin desbordes y táctil de 44 px
      const [a, b] = await ancho(page);
      assert.ok(a <= b, `la página no se sale de la pantalla (${a} > ${b})`);
      if (pantalla === "390") {
        await page.goto(`/a/${f.area}/mes?mes=${pasado}`);
        await page.getByText("Gastaste $3,800.00").waitFor();
        const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".mes-flecha:not([data-quieta]), .mes-fila, .mes-selector select")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
        assert.deepEqual(chicos, [], "controles de 44 px");
        const [a2, b2] = await ancho(page);
        assert.ok(a2 <= b2, `sin desborde (${a2} > ${b2})`);
      }
      await contexto.close();
    });
  }
}

const dinero = (centavos: number) => `$${(centavos / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", { viewport: { width: 1280, height: 800 } }]] as const) {
  test(`Cierre de mes por año a ${pantalla} px: totales, comparación, meses, categorías, promedio y montos ocultos`, async () => {
    const contexto = await entorno.contexto(opciones);
    const page = await contexto.newPage();
    const { f, actual, pasado, antepasado } = await persona(page, `anio${pantalla === "390" ? "movil" : "escr"}`);
    const anio = actual.slice(0, 4);
    const anterior = String(Number(anio) - 1);
    const hoy = (await accion<{ hoy: string }>(page, "finanzas.resumen", { area: f.area })).hoy;
    // un gasto el 1 de enero del año pasado: el año en curso se compara con él
    await accion(page, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto: "Viaje", monto: "1000.00", clase: "gasto", fecha: `${anterior}-01-01`, motivo: "prueba" });
    const meses = [{ mes: antepasado, gasto: 200000, ingreso: 0 }, { mes: pasado, gasto: 380000, ingreso: 400000 }, { mes: actual, gasto: 450000, ingreso: 1000000 }].filter((x) => x.mes.startsWith(anio));
    const gasto = meses.reduce((a, x) => a + x.gasto, 0);
    const ingreso = meses.reduce((a, x) => a + x.ingreso, 0);
    const completos = meses.filter((x) => x.mes < actual);

    await page.goto(`/a/${f.area}/mes`);
    await page.getByRole("heading", { name: "Cierre de mes", level: 1 }).waitFor();
    await page.getByRole("button", { name: "Año" }).click();
    await page.waitForURL(`**/mes?anio=${anio}`);
    await page.getByRole("heading", { name: "Cierre del año", level: 1 }).waitFor();
    await page.getByRole("heading", { name: `Va ${anio}`, level: 2 }).waitFor();
    await page.getByText(/^Del 1 de enero al /).waitFor();
    await page.getByText(`Gastaste ${dinero(gasto)} y recibiste ${dinero(ingreso)}`).waitFor();
    assert.match(await texto(page), new RegExp(`Gastaste \\$[\\d,]+\\.00 (más|menos) que en ${anterior} al ${Number(hoy.slice(8))} de `));
    assert.equal(await page.getByRole("region", { name: "Gasto por mes" }).locator("table tbody tr").count(), Number(actual.slice(5)));
    assert.equal(await page.getByRole("region", { name: "Mes por mes" }).getByRole("link").count(), meses.length);
    await page.getByRole("region", { name: "Datos del año" }).getByText(`El mes de más gasto: ${SOLO(actual)}`).waitFor();
    const promedio = page.getByRole("region", { name: "Datos del año" }).getByText(/en promedio/);
    if (completos.length) assert.match(await promedio.innerText(), new RegExp(`${dinero(Math.round(completos.reduce((a, x) => a + x.gasto, 0) / completos.length)).replace("$", "\\$")} al mes, contando ${completos.length} mes`));
    else assert.equal(await promedio.count(), 0, "sin meses completos no hay promedio");
    if (antepasado.startsWith(anio)) {
      const cats = await page.getByRole("region", { name: "En qué se fue" }).locator(".mes-fila").allInnerTexts();
      assert.deepEqual(cats.map((c) => c.split("\n")[0]), ["Sin categoría", "Salud", "Comida"]);
    }
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/anio-${pantalla}.png`, fullPage: true });

    // con montos ocultos no queda ninguna cifra
    await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
    await page.reload();
    await page.getByRole("region", { name: "Mes por mes" }).waitFor();
    assert.doesNotMatch(await page.locator(".pagina").innerText(), /\$\d/);
    await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
    await page.reload();

    // sin desbordes y táctil de 44 px
    await page.getByRole("region", { name: "Mes por mes" }).waitFor();
    const [a, b] = await ancho(page);
    assert.ok(a <= b, `la página no se sale de la pantalla (${a} > ${b})`);
    if (pantalla === "390") {
      const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".mes-flecha:not([data-quieta]), .mes-fila, .mes-selector select, .mes-vista button")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
      assert.deepEqual(chicos, [], "controles de 44 px");
    }

    // un mes abre su cierre; un año sin movimientos lo dice; «Mes» vuelve a la vista del mes
    await page.getByRole("region", { name: "Mes por mes" }).getByRole("link", { name: new RegExp(`^${mayuscula(SOLO(actual))}`) }).click();
    await page.waitForURL(`**/mes?mes=${actual}`);
    await page.getByRole("heading", { name: `Va ${SOLO(actual)}`, level: 2 }).waitFor();
    await page.goto(`/a/${f.area}/mes?anio=${Number(anio) - 5}`);
    await page.getByText(`Sin movimientos en ${Number(anio) - 5}`).waitFor();
    await page.getByRole("button", { name: "Mes" }).click();
    await page.waitForURL(`**/a/${f.area}/mes`);
    await page.getByRole("heading", { name: "Cierre de mes", level: 1 }).waitFor();
    await contexto.close();
  });
}

test("Cierre de mes: sin red muestra lo último guardado, y un mes sin movimientos lo dice", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const { f, pasado } = await persona(page, "messinred");
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => {
    for (let i = 0; i < 50 && !(await caches.keys()).some((k) => k.startsWith("nodo-cascaron-")); i++) await new Promise((r) => setTimeout(r, 100));
  });
  await page.goto(`/a/${f.area}/mes?mes=${pasado}`);
  await page.getByText("Gastaste $3,800.00 y recibiste $4,000.00: te quedaron $200.00.").waitFor();
  await contexto.setOffline(true);
  await page.reload();
  await page.getByText("Gastaste $3,800.00 y recibiste $4,000.00: te quedaron $200.00.").waitFor();
  await contexto.setOffline(false);
  await page.goto(`/a/${f.area}/mes?mes=${mesMas(pasado, -5)}`);
  await page.getByText(/Sin movimientos en/).waitFor();
  await contexto.close();
});
