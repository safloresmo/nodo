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
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;

/** AAAA-MM a n meses de hoy (el navegador de la prueba usa el reloj real). */
const mes = (n: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const COSAS = [
  { nombre: "Gasas estériles", tipo: "Curación", forma: "Gasa", cantidad: 12, unidad: "piezas", minimo: 10, caducidad: mes(14), lugar: "Baño", para_que: "Raspones y cortadas" },
  { nombre: "Termómetro de prueba", tipo: "Instrumento", forma: "Termómetro", cantidad: 1, unidad: "piezas", lugar: "Recámara" },
  { nombre: "Alcohol de farmacia", tipo: "Curación", forma: "Frasco", cantidad: 60, unidad: "ml", minimo: 100, caducidad: mes(-3), lugar: "Baño" },
  { nombre: "Jarabe de ejemplo", tipo: "Medicamento", forma: "Jarabe", cantidad: 2, unidad: "cajas", minimo: 2, caducidad: mes(1), lugar: "Cocina", para_que: "Lo que yo anoté para la tos" },
  { nombre: "Pastillas de ejemplo", tipo: "Medicamento", forma: "Redonda", cantidad: 8, unidad: "piezas", caducidad: mes(-1), lugar: "Mochila" },
];

async function persona(page: Page, prefijo: string, cosas = COSAS) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion<{ area: string }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  const ids: string[] = [];
  for (const c of cosas) ids.push((await accion<{ registro: string }>(page, "salud.guardar_en_botiquin", { area: s.area, ...c, motivo: "prueba" })).registro);
  return { area: s.area, ids };
}
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
/** Lo que el dibujo del botiquín dice: cuántas cosas lleva, cuántas en rojo y cuánto llena cada una. */
const dibujo = (page: Page) =>
  page.evaluate(() => {
    const g = [...document.querySelectorAll(".bq-botiquin svg.bq-en-repisa")];
    return { n: g.length, rojas: g.filter((x) => x.getAttribute("data-estado") === "caducado").length, pronto: g.filter((x) => x.getAttribute("data-estado") === "pronto").length, niveles: g.map((x) => Number(x.querySelector("clipPath rect")?.getAttribute("height") ?? -1)) };
  });

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Botiquín a ${pantalla} px (${tema}): entrada, dibujo con los datos, búsqueda, caducado y por reponer`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area, ids } = await persona(page, `botiquin${pantalla === "390" ? "m" : "e"}${tema}`);

      // la entrada está en Hoy de Salud y en Medicinas
      await page.goto(`/a/${area}/salud/medicinas`);
      await page.getByRole("link", { name: "Mi botiquín" }).waitFor();
      await page.goto(`/a/${area}/salud/hoy`);
      await page.getByRole("link", { name: /Botiquín/ }).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/botiquin-hoy-${pantalla}-${esquema}.png`, fullPage: true });
      await page.getByRole("link", { name: /Botiquín/ }).click();
      await page.waitForURL(`**/a/${area}/salud/botiquin`);
      await page.getByRole("heading", { name: "Botiquín", level: 1 }).waitFor();
      await page.getByRole("heading", { name: "2 cosas ya caducaron" }).waitFor();

      // el dibujo lleva las 5 cosas, 2 en rojo y 1 señalada como próxima
      const antes = await dibujo(page);
      assert.deepEqual([antes.n, antes.rojas, antes.pronto], [5, 2, 1]);
      await page.getByRole("heading", { name: "Ya caducó" }).waitFor();
      await page.getByText(/punto de recolección/).waitFor();
      await page.getByRole("heading", { name: "Por reponer" }).waitFor();
      await page.getByText("Nodo solo guarda lo que tú anotas").waitFor();

      // buscar mira lo que la persona escribió
      await page.getByLabel("¿Tengo algo para…?").fill("tos");
      await page.getByRole("heading", { name: /que coincide con «tos»/ }).waitFor();
      assert.equal(await page.locator(".bq-fila").count(), 1);
      await page.getByLabel("¿Tengo algo para…?").fill("fiebre");
      await page.getByRole("heading", { name: /No anotaste nada con «fiebre»/ }).waitFor();
      await page.getByLabel("¿Tengo algo para…?").fill("");

      // usar una baja lo que llena el dibujo; deshacer lo devuelve
      const gasas = page.locator(".bq-fila", { hasText: "Gasas estériles" });
      await gasas.getByRole("button", { name: /Usé una de Gasas/ }).click();
      await page.getByText("Restada una pieza").waitFor();
      await page.waitForFunction(() => document.body.innerText.includes("11 piezas"));
      const despues = await dibujo(page);
      assert.notDeepEqual(despues.niveles, antes.niveles);
      assert.ok(despues.niveles.reduce((a, b) => a + b, 0) < antes.niveles.reduce((a, b) => a + b, 0));

      // tirar lo caducado
      await page.locator(".bq-caducadas").getByRole("button", { name: "Ya la tiré" }).first().click();
      await page.getByRole("heading", { name: "Una cosa ya caducó" }).waitFor();
      assert.equal((await dibujo(page)).n, 4);

      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/botiquin-${pantalla}-${esquema}.png`, fullPage: true });
      assert.deepEqual(errores, []);
      void ids;
      await contexto.close();
    });
  }
}

test("Botiquín vacío: lista corta de partida sin medicamentos, y los importes ocultos no delatan nada", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, colorScheme: "light" });
  const page = await contexto.newPage();
  const { area } = await persona(page, "botiquinvacio", []);
  await page.goto(`/a/${area}/salud/botiquin`);
  await page.getByRole("heading", { name: "Tu botiquín está vacío" }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/botiquin-inicio-1280-claro.png`, fullPage: true });
  const elegir = page.getByRole("group", { name: "Lo que tienes en casa" });
  assert.deepEqual(await elegir.getByRole("button").allInnerTexts(), ["Curitas", "Gasas", "Termómetro", "Alcohol"]);
  await elegir.getByRole("button", { name: "Curitas" }).click();
  await elegir.getByRole("button", { name: "Termómetro" }).click();
  await page.getByRole("button", { name: "Añadir lo que elegí" }).click();
  await page.getByRole("heading", { name: "Todo lo que anotaste sirve" }).waitFor();
  assert.equal((await dibujo(page)).n, 2);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/botiquin-vacio-1280-claro.png`, fullPage: true });

  // con los datos ocultos, ni nombres ni niveles ni marcas en el dibujo
  await accion(page, "salud.guardar_en_botiquin", { area, nombre: "Gasas reservadas", tipo: "Curación", forma: "Gasa", cantidad: 3, caducidad: mes(-2), motivo: "prueba" });
  await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
  await page.reload();
  await page.getByRole("heading", { name: "Botiquín", level: 1 }).waitFor();
  assert.equal((await page.content()).includes("Gasas reservadas"), false);
  const d = await dibujo(page);
  assert.deepEqual([d.rojas, d.pronto], [0, 0]);
  assert.equal(await page.locator(".bq-botiquin clipPath").count(), 0);
  await contexto.close();
});
