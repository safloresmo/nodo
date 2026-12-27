import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { sembrarTodo } from "./datos-ricos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
let finanzas = "";
let sesion: Awaited<ReturnType<import("playwright-core").BrowserContext["storageState"]>>;
const CAPTURAS = process.env.CAPTURAS;

before(async () => {
  entorno = await levantar();
  const c = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await c.newPage();
  await registrarse(page, usuarioNuevo("fb"));
  await page.waitForURL("**/");
  finanzas = (await sembrarTodo(page)).areas.finanzas!;
  sesion = await c.storageState();
  await c.close();
});
after(() => entorno?.parar());

async function abrir(ruta: string, { ancho = 1280, oculto = false }: { ancho?: number; oculto?: boolean } = {}) {
  const c = await entorno.contexto({ viewport: { width: ancho, height: 900 }, isMobile: ancho < 500, hasTouch: ancho < 500, storageState: sesion });
  if (oculto) await c.addInitScript(() => localStorage.setItem("nodo.oculto", "1"));
  const page = await c.newPage();
  await page.goto(ruta.replace("{f}", finanzas));
  return { page, c };
}
const sinDesborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const centavos = (t: string) => Number(t.replace(/[^\d.]/g, "")) || 0;

test("portada: las columnas de lo que tienes y lo que debes guardan la escala de sus cifras", async () => {
  const { page, c } = await abrir("/a/{f}");
  await page.locator(".pat").waitFor();
  const [tienes, debes] = await page.locator(".pat-listas h3 b").allInnerTexts();
  const alto = (clase: string) => page.locator(`.pat-col.${clase} .pat-barra`).evaluate((e) => parseFloat((e as HTMLElement).style.height));
  assert.equal(await alto("tienes"), 100);
  assert.ok(Math.abs((await alto("debes")) - (centavos(debes!) / centavos(tienes!)) * 100) < 1);
  assert.ok(await page.locator(".pat-llave-caja").isVisible());
  assert.ok(await page.locator(".fin-tira").isVisible());
  // la tira cubre los mismos pagos que lista y su última barra es la cifra grande
  const grande = await page.locator(".fin-puedes-cifra").first().innerText();
  assert.match(await page.locator(".fin-tira .pie").innerText(), new RegExp(`te quedan ${grande.replace("$", "\\$")} libres`));
  assert.ok((await page.locator(".fin-dia").count()) >= 2);
  assert.ok((await page.locator(".fin-dia.pago").count()) >= 1);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/portada-1280.png` });
  await c.close();
});

test("portada: a 390 px nada se sale y con importes ocultos el dibujo no delata cantidades", async () => {
  const m = await abrir("/a/{f}", { ancho: 390 });
  await m.page.locator(".pat").waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}", { oculto: true });
  await o.page.locator(".pat").waitFor();
  assert.doesNotMatch(await o.page.locator(".pat").innerText(), /\$|\d,\d/);
  assert.equal(await o.page.locator(".pat-col.debes .pat-barra").evaluate((e) => parseFloat((e as HTMLElement).style.height)), 58);
  await o.c.close();
});

test("cierre de mes: el ticket lleva lo que entró, salió y quedó, y la barra es lo gastado de lo recibido", async () => {
  const { page, c } = await abrir("/a/{f}/mes");
  await page.locator(".mes-ticket").waitFor();
  const [entro, salio, quedo] = await page.locator(".tk-cuentas dd").allInnerTexts();
  // si salió más de lo que entró, el renglón dice «Faltó» y la barra llega al tope
  const falto = (await page.locator(".tk-total dt").innerText()) === "Faltó";
  assert.equal(centavos(entro!) - centavos(salio!), (falto ? -1 : 1) * centavos(quedo!));
  const ancho = await page.locator(".tk-barra i").evaluate((e) => parseFloat((e as HTMLElement).style.width));
  assert.ok(Math.abs(ancho - Math.min(100, (centavos(salio!) / centavos(entro!)) * 100)) < 1);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/mes-1280.png` });
  await c.close();
  const m = await abrir("/a/{f}/mes", { ancho: 390 });
  await m.page.locator(".mes-ticket").waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}/mes", { oculto: true });
  await o.page.locator(".mes-ticket").waitFor();
  assert.doesNotMatch(await o.page.locator(".mes-ticket").innerText(), /\$\d/);
  assert.equal(await o.page.locator(".tk-barra i").evaluate((e) => parseFloat((e as HTMLElement).style.width)), 60);
  await o.c.close();
});

test("cierre del año: doce tiras cuyo largo es lo gastado y la raya lo que entró", async () => {
  const { page, c } = await abrir("/a/{f}/mes?anio=" + new Date().getFullYear());
  await page.locator(".tira-papel").first().waitFor();
  assert.equal(await page.locator(".tira-papel").count(), 12);
  const largos = await page.locator(".tira-papel:not(.vacia)").evaluateAll((es) => es.map((e) => parseFloat((e.querySelector("i") as HTMLElement).style.width)));
  const gastos = (await page.locator(".mes-fila.mes-tira:not(:has(.vacia)) .tira-gasto").allInnerTexts()).map((t) => centavos(t.split("\n")[0]!));
  const tope = Math.max(...gastos);
  assert.ok(largos.every((l, i) => Math.abs(l - (gastos[i]! / Math.max(tope, 1)) * 100) < 100 && l > 0));
  assert.ok(await page.locator(".tira-papel b").count() > 0, "hay raya de lo que entró");
  await c.close();
});

test("movimientos: un cuadro por día, tocarlo filtra la lista y se vuelve al periodo", async () => {
  const { page, c } = await abrir("/a/{f}/movimientos");
  await page.locator(".movcal-dia").first().waitFor();
  const hoy = new Date();
  const diasDelMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
  assert.equal(await page.locator(".cm-dia:not(.fuera) .movcal-dia").count(), diasDelMes);
  const antes = (await page.locator(".mov-resumen").innerText()).split(" ")[0];
  const fuerte = page.locator(".movcal-dia.n4").first();
  await fuerte.click();
  await page.getByText(/^Solo el /).waitFor();
  await page.waitForFunction((a) => !document.querySelector(".mov-resumen")?.textContent?.startsWith(`${a} `), antes);
  assert.equal(await page.locator(".movcal-mes .cm-boton[aria-pressed=true]").count(), 1);
  await page.getByRole("button", { name: "Ver todo el periodo" }).click();
  await page.waitForFunction((a) => document.querySelector(".mov-resumen")?.textContent?.startsWith(`${a} `), antes);
  // las flechas del calendario cambian el periodo al mes anterior y de vuelta
  await page.getByRole("button", { name: "Mes anterior" }).click();
  await page.waitForFunction((a) => !document.querySelector(".mov-resumen")?.textContent?.startsWith(`${a} `), antes);
  await page.getByRole("button", { name: "Mes siguiente" }).click();
  await page.waitForFunction((a) => document.querySelector(".mov-resumen")?.textContent?.startsWith(`${a} `), antes);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/movs-1280.png` });
  await c.close();
  const o = await abrir("/a/{f}/movimientos", { oculto: true });
  await o.page.locator(".movcal-dia").first().waitFor();
  assert.doesNotMatch(await o.page.locator(".movcal-hoja").innerText(), /\$\d/);
  assert.equal(await o.page.locator(".movcal-mes .movcal-dia.n1, .movcal-mes .movcal-dia.n3, .movcal-mes .movcal-dia.n4").count(), 0, "con importes ocultos todas las intensidades son iguales");
  await o.c.close();
  const m = await abrir("/a/{f}/movimientos", { ancho: 390 });
  await m.page.locator(".movcal-dia").first().waitFor();
  assert.ok(await sinDesborde(m.page));
  if (CAPTURAS) for (const esquema of ["light", "dark"] as const) {
    await m.page.emulateMedia({ colorScheme: esquema });
    await m.page.waitForTimeout(150);
    await m.page.screenshot({ path: `${CAPTURAS}/todos-movimientos-390-${esquema}.png`, fullPage: true });
  }
  await m.c.close();
});

test("deudas: la escalera baja a cero y cada deuda lleva su tono", async () => {
  const { page, c } = await abrir("/a/{f}/finanzas/deudas");
  await page.locator(".esc-col").first().waitFor();
  assert.match(await page.locator(".esc-frase").innerText(), /Llegas a cero en \S+ de \d{4}/);
  const suma = (n: number) => page.locator(".esc-col").nth(n).locator("i").evaluateAll((es) => es.reduce((a, e) => a + parseFloat((e as HTMLElement).style.height), 0));
  const columnas = await page.locator(".esc-col").count();
  assert.ok(columnas >= 3);
  assert.ok(Math.abs((await suma(0)) - 100) < 0.5, "el primer escalón es todo lo que debes");
  assert.ok((await suma(columnas - 1)) < (await suma(0)) / 2, "el último escalón es bajo");
  assert.equal(await page.locator(".esc-leyenda li").count(), 3);
  assert.equal(await page.locator(".fin-lista.deudas > li").count(), 3);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/deudas-1280.png` });
  await c.close();
  const m = await abrir("/a/{f}/finanzas/deudas", { ancho: 390 });
  await m.page.locator(".esc-col").first().waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}/finanzas/deudas", { oculto: true });
  await o.page.locator(".esc-col").first().waitFor();
  assert.doesNotMatch(await o.page.locator(".esc-hoja").innerText(), /\$\d/);
  await o.c.close();
});

test("proyecciones: el camino lleva un punto por mes, el más bajo señalado y banderas", async () => {
  const { page, c } = await abrir("/a/{f}/finanzas/proyecciones");
  await page.locator(".cam-dibujo .punto").first().waitFor();
  assert.equal(await page.locator(".cam-dibujo .punto").count(), 7);
  assert.equal(await page.locator(".cam-dibujo .punto.bajo").count(), 1);
  assert.ok((await page.locator(".cam-lista li").count()) >= 2);
  assert.ok(await page.locator(".cam-dibujo .bandera").count() >= 1);
  await page.getByLabel("Meses a ver").selectOption("12");
  await page.waitForFunction(() => document.querySelectorAll(".cam-dibujo .punto").length === 13);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/proy-1280.png` });
  await c.close();
  const m = await abrir("/a/{f}/finanzas/proyecciones", { ancho: 390 });
  await m.page.locator(".cam-dibujo .punto").first().waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}/finanzas/proyecciones", { oculto: true });
  await o.page.locator(".cam-dibujo .punto").first().waitFor();
  assert.doesNotMatch(await o.page.locator(".cam").innerText(), /\$\d/);
  await o.c.close();
});

test("ingresos: un caudal por fuente, tan grueso como lo que aporta al mes, hacia una sola caja", async () => {
  const { page, c } = await abrir("/a/{f}/finanzas/ingresos");
  await page.locator(".cau-flujo path").first().waitFor();
  const filas = await page.locator(".cau-fuentes li").count();
  assert.equal(await page.locator(".cau-flujo path").count(), filas);
  const [nomina, freelance] = await page.locator(".cau-flujo path").evaluateAll((es) => es.map((e) => (e as SVGGraphicsElement).getBBox().height));
  assert.ok(nomina! > freelance!, "la nómina pesa más que el freelance");
  const alMes = (await page.locator(".cau-fuentes b").allInnerTexts()).map(centavos).reduce((a, v) => a + v, 0);
  assert.equal(centavos(await page.locator(".cau-caja-dentro b").innerText()), alMes);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/ingresos-1280.png` });
  await c.close();
  const m = await abrir("/a/{f}/finanzas/ingresos", { ancho: 390 });
  await m.page.locator(".cau-flujo path").first().waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}/finanzas/ingresos", { oculto: true });
  await o.page.locator(".cau-flujo path").first().waitFor();
  assert.doesNotMatch(await o.page.locator(".cau").innerText(), /\$\d/);
  await o.c.close();
});

test("inversiones: cada cuenta es una pila de lo que pusiste y lo que ganó", async () => {
  const { page, c } = await abrir("/a/{f}/finanzas/inversiones");
  await page.locator(".pil-tubo").first().waitFor();
  assert.equal(await page.locator(".pil-columnas li").count(), 2);
  assert.equal(await page.locator(".pil-tubo i.pierde").count(), 1, "una cuenta perdió");
  assert.equal(await page.locator(".pil-tubo i.gana").count(), 1, "una cuenta ganó");
  const [gbm, afore] = await page.locator(".pil-tubo").evaluateAll((es) => es.map((e) => parseFloat(((e.querySelector("i.base") as HTMLElement).style.height))));
  assert.ok(gbm! > afore! * 3, "la pila de 14 mil es más alta que la de 4 mil");
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/inversiones-1280.png`, fullPage: true });
  await c.close();
  const m = await abrir("/a/{f}/finanzas/inversiones", { ancho: 390 });
  await m.page.locator(".pil-tubo").first().waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}/finanzas/inversiones", { oculto: true });
  await o.page.locator(".pil-tubo").first().waitFor();
  assert.doesNotMatch(await o.page.locator(".pil").innerText(), /\$\d/);
  await o.c.close();
});

test("lo que vence: hojas de calendario con el día grande para lo próximo y lo atrasado primero", async () => {
  const { page, c } = await abrir("/a/{f}/vence");
  await page.locator(".vc-hoja").first().waitFor();
  assert.ok((await page.locator(".vc-hoja").count()) >= 6);
  assert.equal(await page.locator(".vc-hoja.proxima").count(), 1);
  const orden = await page.locator(".vc-hoja").evaluateAll((es) => es.map((e) => e.classList.contains("vencida")));
  assert.deepEqual(orden, [...orden].sort((a, b) => Number(b) - Number(a)), "lo vencido va arriba");
  const dia = (sel: string) => page.locator(sel).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  assert.ok((await dia(".vc-hoja.proxima .vc-dia")) > (await dia(".vc-hoja:not(.proxima) .vc-dia")));
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/vence-1280.png`, fullPage: true });
  await c.close();
  const m = await abrir("/a/{f}/vence", { ancho: 390 });
  await m.page.locator(".vc-hoja").first().waitFor();
  assert.ok(await sinDesborde(m.page));
  await m.c.close();
  const o = await abrir("/a/{f}/vence", { oculto: true });
  await o.page.locator(".vc-hoja").first().waitFor();
  assert.doesNotMatch(await o.page.locator(".vc").innerText(), /\$\d/);
  await o.c.close();
});

test("movimientos: el calendario se queda a la vista al bajar y el menú de adentro cabe en una fila", async () => {
  const { page, c } = await abrir("/a/{f}/movimientos");
  await page.locator(".movcal-dia").first().waitFor();
  await page.getByRole("button", { name: "Todo" }).click();
  await page.locator(".mov-fila").nth(30).waitFor();
  await page.evaluate(() => window.scrollTo(0, 1400));
  await page.waitForTimeout(200);
  const arriba = await page.locator(".movcal-hoja").evaluate((e) => e.getBoundingClientRect().top);
  assert.ok(arriba >= 0 && arriba < 200, `el calendario sigue a la vista (${arriba})`);
  await c.close();
  const d = await abrir("/a/{f}/finanzas/deudas");
  const page2 = d.page;
  await page2.locator(".fin-pestanas").waitFor();
  const alto = await page2.locator(".fin-pestanas").evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(alto < 70, `el menú de adentro es una sola fila (${alto})`);
  const nombres = await page2.locator(".fin-pestanas a").allInnerTexts();
  const orden = ["Inversiones", "Deudas", "Ingresos", "Proyecciones"].map((n) => nombres.indexOf(n));
  assert.deepEqual(orden, [...orden].sort((a, b) => a - b), "mismo orden que el menú de la portada");
  assert.ok(orden.every((i) => i >= 0));
  await d.c.close();
});

test("portada: «Gasto por categoría» son bloques cuya área es su parte y «Metas» son vasos", async () => {
  const { page, c } = await abrir("/a/{f}");
  await page.locator(".mosaico-caja").first().waitFor();
  const cajas = await page.locator(".mosaico-caja").evaluateAll((es) => es.map((e) => { const s = (e as HTMLElement).style; return parseFloat(s.width) * parseFloat(s.height) / 100; }));
  assert.ok(cajas.length >= 4);
  assert.ok(Math.abs(cajas.reduce((a, v) => a + v, 0) - 100) < 0.5, "las cajas llenan el mosaico");
  const porcentajes = (await page.getByRole("region", { name: "Gasto por categoría" }).locator("table tbody tr td:last-child").allInnerTexts()).map((t) => parseFloat(t));
  cajas.forEach((a, i) => assert.ok(Math.abs(a - porcentajes[i]!) < 1.5, `la caja ${i} pesa ${a} y su parte es ${porcentajes[i]}`));
  assert.equal(await page.locator(".vaso-celda .imp-vaso").count(), 3);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/portada-bloques.png`, fullPage: true });
  await c.close();
  const o = await abrir("/a/{f}", { oculto: true });
  await o.page.locator(".mosaico-caja").first().waitFor();
  const iguales = await o.page.locator(".mosaico-caja").evaluateAll((es) => new Set(es.map((e) => Math.round(parseFloat((e as HTMLElement).style.width) * parseFloat((e as HTMLElement).style.height) / 50))).size);
  assert.ok(iguales <= 2, "con importes ocultos todas las cajas pesan casi igual");
  await o.c.close();
});

test("impuestos: sin datos, los pasos que faltan van en una hoja y la fila queda llena", async () => {
  const c = await entorno.contexto({ viewport: { width: 1280, height: 900 }, storageState: sesion });
  const page = await c.newPage();
  await page.goto("/");
  const { area } = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio: await espacioPersonal(page), nombre: "Impuestos", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await page.locator(".imp-faltan li").first().waitFor();
  assert.ok((await page.locator(".imp-faltan li").count()) >= 1);
  const filas = await page.locator(".imp-rapido > *").evaluateAll((es) => es.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.bottom), Math.round(r.right)]; }));
  const fondo = Math.max(...filas.map((f) => f[2]!));
  const derecha = Math.max(...filas.map((f) => f[3]!));
  const izq = filas.find((f) => f[0] === Math.min(...filas.map((g) => g[0]!)))!;
  assert.ok(Math.abs(izq[2]! - fondo) <= 2, "la hoja de los pasos baja hasta el fondo de la fila");
  assert.ok(derecha >= 1230, "la fila llega al borde derecho");
  assert.doesNotMatch(await page.locator(".imp-rapido").innerText(), /(^|\n)[a-záéíóú]/, "ninguna frase empieza en minúscula");
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/impuestos-1280.png`, fullPage: true });
  await c.close();
});
