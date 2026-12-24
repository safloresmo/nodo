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
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;

/** El día `dia` del mes que queda `atras` meses antes de `hoy`. */
const mesAtras = (hoy: string, atras: number, dia: number) => {
  const d = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)) - 1 - atras, dia));
  return d.toISOString().slice(0, 10);
};
const ultimoDia = (hoy: string) => new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)), 0)).getUTCDate();

/** Ingreso de 10,000; necesidades 3,800; gustos 2,600; ahorro 50; y 4,000 por clasificar. Atrás, tres meses: uno que no cumple, uno sin ingreso y uno que cumple. */
async function preparar(page: Page, plan = "50_30_20") {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const hoy: string = (await accion(page, "finanzas.resumen", { area })).hoy;
  const crear = (coleccion: string, datos: object) => accion(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  await crear(f.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await crear(f.colecciones.cuentas, { nombre: "Ahorro", clase: "ahorro", moneda: "MXN" });
  await crear(f.colecciones.categorias, { nombre: "Renta", tipo: "gasto", necesidad: true });
  await crear(f.colecciones.categorias, { nombre: "Cine y salidas", tipo: "gasto", necesidad: false });
  await crear(f.colecciones.categorias, { nombre: "Varios", tipo: "gasto" });
  const mov = async (clase: string, monto: string, concepto: string, fecha: string, categoria?: string) => {
    const entrada = { area, cuenta: "Nómina", clase, monto, concepto, fecha, ...(categoria ? { categoria } : {}), motivo: "prueba" };
    const res = await page.request.post("/api/v1/acciones/finanzas.registrar_movimiento", { data: entrada });
    const cuerpo = await res.json();
    if (res.status() === 400 && cuerpo.detalle?.confirmacion) return accion(page, "finanzas.registrar_movimiento", { ...entrada, confirmacion: cuerpo.detalle.confirmacion });
    if (!res.ok()) throw new Error(JSON.stringify(cuerpo));
    return cuerpo;
  };
  const traspaso = (monto: string, fecha: string) => accion(page, "finanzas.registrar_traspaso", { area, de: "Nómina", a: "Ahorro", monto, fecha, motivo: "prueba" });
  // tres meses atrás: cumple (3 meses), sin ingreso (2) y no cumple (1)
  await mov("ingreso", "5000.00", "Sueldo", mesAtras(hoy, 3, 5));
  await mov("gasto", "2000.00", "Renta", mesAtras(hoy, 3, 6), "Renta");
  await traspaso("1000.00", mesAtras(hoy, 3, 7));
  await mov("gasto", "500.00", "Cosas", mesAtras(hoy, 2, 9), "Varios");
  await mov("ingreso", "8000.00", "Sueldo", mesAtras(hoy, 1, 5));
  await mov("gasto", "3000.00", "Renta", mesAtras(hoy, 1, 6), "Renta");
  await mov("gasto", "3000.00", "Cine", mesAtras(hoy, 1, 7), "Cine y salidas");
  await mov("ingreso", "10000.00", "Sueldo", hoy);
  await mov("gasto", "3800.00", "Renta del mes", hoy, "Renta");
  await mov("gasto", "2600.00", "Cine", hoy, "Cine y salidas");
  await mov("gasto", "4000.00", "Cosas", hoy, "Varios");
  await traspaso("50.00", hoy);
  await accion(page, "finanzas.elegir_plan", { area, plan, motivo: "elijo" });
  return { area, hoy, crear, colecciones: f.colecciones as Record<string, string> };
}

const sinDesborde = async (page: Page, donde: string) => {
  const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
  assert.ok(ancho.doc <= ancho.ventana, `${donde} se desborda: ${ancho.doc} > ${ancho.ventana}`);
};
const chicos = (page: Page, selector: string) =>
  page.evaluate((s) => [...document.querySelectorAll<HTMLElement>(s)].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim().slice(0, 30)), selector);
/** En escritorio, lo que se dibuja ocupa el ancho de la tarjeta: nada se queda en una esquina. */
const llena = async (plan: ReturnType<Page["locator"]>, selector: string) => {
  const [tarjeta, dentro] = [await plan.boundingBox(), await plan.locator(selector).boundingBox()];
  assert.ok(dentro!.width > tarjeta!.width * 0.9, `${selector} mide ${dentro!.width} de ${tarjeta!.width}`);
};
const texto = async (l: ReturnType<Page["locator"]>) => (await l.innerText()).replace(/\s+/g, " ");

for (const esquema of ["light", "dark"] as const) {
  for (const [nombre, ventana] of [["390", TELEFONO], ["1280", ESCRITORIO]] as const) {
    test(`plan 50/30/20 en ${nombre} px (${esquema}): ritmo, las tres formas, ocultar importes y meses anteriores`, async () => {
      const contexto = await entorno.contexto({ ...ventana, colorScheme: esquema });
      const page = await contexto.newPage();
      await registrarse(page, usuarioNuevo(`formas${esquema}${nombre}`));
      await page.getByRole("heading", { name: "Inicio" }).waitFor();
      const { area, hoy } = await preparar(page);
      await page.goto(`/a/${area}`);
      const plan = page.getByRole("region", { name: "Plan 50/30/20" });
      await plan.getByText("Por clasificar:").waitFor();
      const forma = (n: string) => plan.getByRole("group", { name: "Forma de la gráfica" }).getByRole("button", { name: n, exact: true });
      const foto = async (que: string) => {
        await page.waitForTimeout(600);
        if (!CAPTURAS) return;
        const ruta = `${CAPTURAS}/${que}-${nombre}-${esquema}.png`;
        if (que.endsWith("meses")) await page.screenshot({ path: ruta });
        else await plan.screenshot({ path: ruta });
      };

      // barras: la de siempre; con más por clasificar de lo que queda, no se promete ningún ritmo
      assert.equal(await forma("Barras").getAttribute("aria-pressed"), "true");
      const barras = await texto(plan);
      assert.match(barras, new RegExp(`Necesidades · 50 % Te quedan \\$1,200 \\$3,800 de \\$5,000 Gustos`));
      assert.doesNotMatch(barras, /Tu tope:/);
      await sinDesborde(page, "barras");
      await llena(plan, ".fin-plan-partes");
      await foto("plan3-barras");

      // anillos: uno por parte y, al centro, lo que te queda por gastar
      await forma("Anillos").click();
      assert.equal(await forma("Anillos").getAttribute("aria-pressed"), "true");
      assert.equal(await plan.locator("svg circle").count(), 6, "tres pistas y tres anillos llenos");
      const centro = await texto(plan.locator(".fin-anillos-centro"));
      assert.match(centro, /^Te pasaste \$2,400$/);
      // la cifra del centro no se parte en dos renglones
      assert.ok((await plan.locator(".fin-anillos-centro b").boundingBox())!.height < 24, "la cifra del anillo se parte");
      assert.match(await texto(plan), /Gustos · 30 % Te quedan \$400 \$2,600 de \$3,000/);
      await sinDesborde(page, "anillos");
      if (nombre === "390") assert.deepEqual(await chicos(page, ".fin-plan .boton, .fin-plan .segmentos button"), []);
      await llena(plan, ".fin-anillos");
      await foto("plan3-anillos");
      // se recuerda por dispositivo
      await page.reload();
      await plan.getByText("Por clasificar:").waitFor();
      assert.equal(await forma("Anillos").getAttribute("aria-pressed"), "true");
      assert.equal(await page.evaluate(() => localStorage.getItem("nodo.plan.forma")), "anillos");

      // plan y real: dos barras al 100 % y la tabla con sus porcentajes
      await forma("Plan y real").click();
      const tabla = plan.locator(".fin-tabla-real");
      await tabla.getByRole("row", { name: /Por clasificar/ }).waitFor();
      assert.match(await texto(tabla), /Necesidades 50 % \$3,800 · 36.4 % Gustos 30 % \$2,600 · 24.9 % Ahorro y deudas 20 % \$50 · 0.5 % Por clasificar — \$4,000 · 38.3 % Sin usar — \$0 · 0 %/);
      assert.equal(await plan.locator(".fin-apilada").count(), 2);
      await plan.getByText(/Llevas más de lo que ingresó este mes/).waitFor();
      await sinDesborde(page, "plan y real");
      await llena(plan, ".fin-plan-y-real");
      await foto("plan3-plan-y-real");

      // con los importes ocultos no queda ninguna cifra, en ninguna forma
      await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
      await page.reload();
      await plan.getByRole("heading", { name: "Plan 50/30/20" }).waitFor();
      for (const f of ["Plan y real", "Anillos", "Barras"]) {
        await forma(f).click();
        assert.doesNotMatch(await plan.innerText(), /\$\d/, `en ${f}, con los importes ocultos`);
        assert.equal(await plan.getByLabel("oculto").count() > 0, true);
      }
      await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
      await page.reload();

      // meses anteriores: con el plan de hoy, el que cumplió, el que no y el que no tiene ingreso
      await plan.getByRole("button", { name: "Ver meses anteriores" }).click();
      const ficha = page.getByRole("dialog");
      await ficha.getByText(/Con tu plan de hoy \(50\/30\/20\)/).waitFor();
      const meses = ficha.locator(".fin-mes");
      assert.equal(await meses.count(), 3);
      assert.match(await texto(meses.nth(0)), /No cumpliste: Gustos, Ahorro y deudas/);
      assert.match(await texto(meses.nth(0)), /Ingresó \$8,000/);
      assert.match(await texto(meses.nth(0)), /Gustos 37.5 % de 30 %/);
      assert.match(await texto(meses.nth(1)), /Sin ingreso anotado/);
      assert.doesNotMatch(await texto(meses.nth(1)), /%/, "sin ingreso no hay porcentajes");
      assert.match(await texto(meses.nth(2)), /Cumpliste tu plan/);
      assert.match(await texto(ficha.locator("table")), /Sin ingreso anotado/);
      assert.equal(await ficha.locator("table tbody tr").count(), 3);
      await sinDesborde(page, "meses anteriores");
      if (nombre === "390") assert.deepEqual(await chicos(page, "dialog .boton"), []);
      await foto("plan3-meses");
      await ficha.getByRole("button", { name: "Cerrar" }).click();
      await ficha.waitFor({ state: "hidden" });
      // y ocultos
      await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
      await page.reload();
      await plan.getByRole("button", { name: "Ver meses anteriores" }).click();
      await ficha.locator(".fin-mes").first().waitFor();
      assert.doesNotMatch((await ficha.textContent()) ?? "", /\$\d/);
      await contexto.close();
    });
  }
}

test("sobres: barras y anillos hasta cinco; con seis o con otros planes no se ofrece la forma", async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("formassobres"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area, crear, colecciones } = await preparar(page, "sobres");
  const sobresDe = async (nombres: string[]) => {
    for (const n of nombres) await crear(colecciones.categorias!, { nombre: n, tipo: "gasto", tope_mensual: "1000.00" });
  };
  await sobresDe(["Comida", "Ocio"]);
  await page.goto(`/a/${area}`);
  const sobres = page.getByRole("region", { name: "Sobres" });
  await sobres.getByText(/Comida/).first().waitFor();
  const grupo = sobres.getByRole("group", { name: "Forma de la gráfica" });
  assert.deepEqual(await grupo.getByRole("button").allInnerTexts(), ["Barras", "Anillos"]);
  await grupo.getByRole("button", { name: "Anillos" }).click();
  assert.equal(await sobres.locator(".fin-anillos-centro").count(), 1);
  assert.equal(await sobres.locator(".fin-leyenda > li").count(), 2);
  await sinDesborde(page, "sobres en anillos");
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/plan3-sobres-anillos-390-light.png`, fullPage: true });
  // la forma elegida antes («Plan y real») no existe en sobres: vale «Barras»
  await page.evaluate(() => localStorage.setItem("nodo.plan.forma", "plan_y_real"));
  await page.reload();
  await sobres.getByText(/Comida/).first().waitFor();
  assert.equal(await sobres.getByRole("group", { name: "Forma de la gráfica" }).getByRole("button", { name: "Barras" }).getAttribute("aria-pressed"), "true");
  // seis sobres: ya no queda legible en anillos
  await sobresDe(["Ropa", "Gasolina", "Café", "Viajes"]);
  await page.reload();
  await sobres.getByText("Ver 1 más").waitFor();
  assert.equal(await sobres.getByRole("group", { name: "Forma de la gráfica" }).count(), 0);
  assert.equal(await sobres.locator(".fin-anillos").count(), 0);
  await contexto.close();
});
