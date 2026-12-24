import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El reloj de Trabajo es el del servidor y esta prueba no lo puede fijar: por eso lo que se comprueba no depende del día. Con ingreso
// en 2020 el aguinaldo completo y la prima valen lo mismo en cualquier fecha de los próximos años; en noviembre y diciembre la cifra
// grande es el aguinaldo y el resto del año son los días de vacaciones, y los importes salen en la tarjeta de todos modos.
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const tarjeta = (page: Page) => page.getByRole("region", { name: /^Aguinaldo y vacaciones/ });

/** Lo que se sale de la pantalla y los controles de la tarjeta de menos de 44 px. */
const medidas = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector<HTMLElement>(".trabajo-aguinaldo")!;
    const controles = [...t.querySelectorAll<HTMLElement>("a, button, summary")].filter((e) => e.getClientRects().length > 0);
    return {
      chicos: controles.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => (e.textContent ?? "").trim().slice(0, 30)),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...t.querySelectorAll<HTMLElement>("*")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 4).map((e) => e.tagName.toLowerCase()),
    };
  });

async function areaConEmpleo(page: Page, prefijo: string, empleo: Record<string, unknown>) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio: await espacioPersonal(page), nombre: "Trabajo", motivo: "mi trabajo" });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Planta", moneda: "MXN", periodo_pago: "Semanal", motivo: "prueba", ...empleo });
  return area;
}

for (const [nombre, ancho, alto, tactil] of [["390", 390, 844, true], ["1440", 1440, 900, false]] as const) {
  test(`a ${nombre} px, un sueldo fijo de 7,000 por semana da 1,000 al día y 15,000 de aguinaldo, con su cuenta y sin repetir lo de vacaciones`, async () => {
    const ctx = await entorno.contexto({ viewport: { width: ancho, height: alto }, ...(tactil ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    const area = await areaConEmpleo(page, "aguinaldo", { ingreso: "2020-03-15", sueldo_periodo: "7000" });
    await page.goto(`/a/${area}`);
    const t = tarjeta(page);
    // la web pinta primero la copia guardada: se espera el valor bueno
    await t.getByText("$15,000.00").first().waitFor();
    assert.equal(await page.getByRole("region", { name: /^Aguinaldo y vacaciones/ }).count(), 1);
    await t.getByText("Antes de impuestos; lo exento y lo que retengan lo dice tu recibo.").waitFor();
    await t.getByText("Prima vacacional: $5,500.00 (22 días al 25 %).").waitFor();
    await t.getByText(/Tu patrón debe dártelas antes del \d+ de \p{L}+ de \d{4}|Tocaba tomarlas antes del \d+ de \p{L}+ de \d{4}/u).waitFor();
    assert.equal(await t.getByText(/se pierden|perderás/i).count(), 0);

    // la cuenta, plegada hasta pedirla
    const cuenta = t.locator("details");
    assert.equal(await cuenta.evaluate((d: HTMLDetailsElement) => d.open), false);
    await t.getByText("Cómo se calcula").click();
    await t.getByText(/Salario diario: \$7,000\.00 del periodo ÷ 7 días = \$1,000\.00/).waitFor();
    await t.getByText(/Aguinaldo: 15 días × \$1,000\.00 × \d+ de \d+ días del año = \$15,000\.00 \(art\. 87/).waitFor();
    await t.getByText(/Prima vacacional: 22 días × \$1,000\.00 × 25 % = \$5,500\.00 \(art\. 80/).waitFor();
    await t.getByText(/art\. 76/).waitFor();
    await t.getByText(/art\. 81/).waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/trabajo-aguinaldo-${nombre}.png`, fullPage: true });
    const m = await medidas(page);
    assert.deepEqual(tactil ? m.chicos : [], []);
    assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);

    // un aguinaldo ya registrado se dice, para compararlo
    await accion(page, "trabajo.activar_parte", { area, parte: "nomina", motivo: "prueba" });
    const anio = hoy().slice(0, 4);
    await accion(page, "trabajo.registrar_recibo", { area, empleo: "Planta", tipo_nomina: "extraordinaria", periodo_desde: `${anio}-01-01`, periodo_hasta: `${anio}-01-01`, fecha_pago: `${anio}-01-02`, percepciones: [{ tipo: "002", concepto: "Aguinaldo", gravado: "1000.00", exento: "0.00" }], motivo: "prueba" });
    await page.reload();
    await tarjeta(page).getByText("Ya registraste $1,000.00 de aguinaldo este año.").waitFor();

    // con los montos ocultos no queda ninguna cifra en la tarjeta
    await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
    await page.getByRole("button", { name: "Mostrar datos sensibles" }).waitFor();
    const texto = (await tarjeta(page).textContent()) ?? "";
    for (const cifra of ["15,000", "5,500", "1,000"]) assert.equal(texto.includes(cifra), false, cifra);
    await ctx.close();
  });
}

test("sin fecha de ingreso la tarjeta dice qué falta y lleva a editar el empleo; sin sueldo solo hay días", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const area = await areaConEmpleo(page, "sinfecha", { sueldo_periodo: "7000" });
  await page.goto(`/a/${area}`);
  const t = tarjeta(page);
  await t.getByText("Para estimarlo falta la fecha de ingreso de «Planta».").waitFor();
  assert.equal(await t.getByText(/\$\d/).count(), 0);
  await t.getByRole("link", { name: "Editar el empleo" }).click();
  await page.getByRole("dialog").locator("input[value=Planta]").waitFor();

  // por hora y con ingreso: solo los días, sin importes
  await accion(page, "trabajo.definir_empleo", { area, empleo: "Planta", ingreso: "2020-03-15", sueldo_periodo: null, motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await tarjeta(page).getByText(/Para ver el aguinaldo y la prima en pesos falta el sueldo por periodo de «Planta»\./).waitFor();
  assert.equal(await tarjeta(page).getByText(/\$\d/).count(), 0);
  await ctx.close();
});
