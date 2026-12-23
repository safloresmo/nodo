import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Para regalar, dentro de Por comprar: la portada (el que sigue, Navidad, la línea del año, las personas), la página de una persona, comprar y
// regalar, añadir, el estado vacío, «ocultar datos» y que otra persona no vea nada. Datos inventados; el reloj del servidor es el 22 de diciembre.
const AHORA = new Date("2026-12-22T16:00:00Z");
let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: () => AHORA });
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;

async function captura(page: Page, nombre: string, pantalla: string) {
  if (!CAPTURAS) return;
  if (pantalla !== "390") return void (await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true }));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}-arriba.png` });
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}-abajo.png` });
}
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/** Cuatro personas con sus fechas, ideas, compras y presupuesto, y un Por comprar donde viven las pestañas. */
async function sembrar(page: Page, prefijo: string): Promise<{ area: string; elena: string }> {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio: await espacioPersonal(page), nombre: "Por comprar", motivo: "mi lista" });
  const alta = async (p: object) => (await accion(page, "nucleo.guardar_persona_de_regalos", p)).persona;
  const elena = await alta({ nombre: "Elena", relacion: "Tu hermana", gusta: "Las plantas, el té y el color azul", evitar: "Perfumes y dulces", talla: "M, y calza 24", fechas: [{ tipo: "cumple", mes: 1, dia: 6, anio: 1997 }, { tipo: "navidad" }] });
  const tomas = await alta({ nombre: "Tomás", relacion: "Tu papá", fechas: [{ tipo: "cumple", mes: 2, dia: 14, anio: 1966 }, { tipo: "navidad" }] });
  const ines = await alta({ nombre: "Inés", relacion: "Tu abuela", fechas: [{ tipo: "cumple", mes: 4, dia: 2, anio: 1941 }, { tipo: "navidad" }, { tipo: "madres" }] });
  const bruno = await alta({ nombre: "Bruno", relacion: "Tu amigo", fechas: [{ tipo: "cumple", mes: 6, dia: 20, anio: 1994 }, { tipo: "navidad" }, { tipo: "otro", etiqueta: "Aniversario de tus papás", mes: 10, dia: 9 }] });
  for (const [p, monto] of [[elena, "1500"], [tomas, "1500"], [ines, "1000"], [bruno, "800"]] as const) await accion(page, "nucleo.fijar_presupuesto_de_regalos", { persona: p.id, anio: 2026, monto });
  const idea = async (persona: string, nombre: string, precio: string, extra: object = {}) => (await accion(page, "nucleo.guardar_idea_de_regalo", { persona, nombre, precio, ...extra })).persona;
  let e = await idea(elena.id, "Tetera de barro", "600", { nota: "La vio en la feria, en noviembre" });
  e = await idea(elena.id, "Planta con maceta", "400", { tienda: "Vivero El Patio" });
  e = await idea(elena.id, "Libro de plantas", "350", { tienda: "Librería del Centro" });
  const planta = e.ideas.find((i: any) => i.nombre === "Planta con maceta");
  await accion(page, "nucleo.anotar_precio_de_regalo", { idea: planta.id, version: planta.version, precio: "450", tienda: "Vivero El Patio", fecha: "2026-12-10" });
  // lo ya regalado de otros años
  const regalado = async (persona: string, nombre: string, pagado: string, compra: string, ocasion: string, dado: string, nota?: string) => {
    const i = (await idea(persona, nombre, pagado)).ideas.find((x: any) => x.nombre === nombre);
    const c = (await accion(page, "nucleo.comprar_regalo", { idea: i.id, version: i.version, pagado, fecha: compra, ocasion })).persona.ideas.find((x: any) => x.nombre === nombre);
    await accion(page, "nucleo.dar_regalo", { idea: c.id, version: c.version, fecha: dado, ...(nota ? { nota } : {}) });
  };
  await regalado(elena.id, "Libro de jardinería", "300", "2024-01-02", "cumple", "2024-01-06");
  await regalado(elena.id, "Mochila para el gimnasio", "600", "2026-01-02", "cumple", "2026-01-06", "Le encantó");
  await regalado(elena.id, "Bufanda azul", "450", "2026-12-10", "navidad", "2026-12-21");
  // Navidad de este año: tres listos y uno por comprar
  const comprado = async (persona: string, nombre: string, precio: string) => {
    const i = (await idea(persona, nombre, precio)).ideas.find((x: any) => x.nombre === nombre);
    await accion(page, "nucleo.comprar_regalo", { idea: i.id, version: i.version, fecha: "2026-12-12", ocasion: "navidad" });
  };
  await comprado(tomas.id, "Bocina chica", "600");
  await comprado(ines.id, "Caja de té", "250");
  await idea(bruno.id, "Juego de mesa", "400");
  return { area, elena: elena.id };
}

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Para regalar a ${pantalla} px (${tema}): portada, persona, comprar, regalar y añadir`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      page.setDefaultTimeout(10_000);
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area, elena } = await sembrar(page, `reg${pantalla === "390" ? "movil" : "escr"}${tema}`);

      // la pestaña junto a «Para mí»
      await page.goto(`/a/${area}`);
      const tabs = page.getByRole("navigation", { name: "Por comprar" });
      await tabs.getByRole("link", { name: "Para mí" }).waitFor();
      assert.equal(await tabs.getByRole("link", { name: "Para mí" }).getAttribute("aria-current"), "page");
      await tabs.getByRole("link", { name: "Para regalar" }).click();
      await page.getByRole("heading", { name: "Por comprar", level: 1 }).waitFor();
      const sigue = page.getByRole("region", { name: /El que sigue/ });
      await sigue.getByText("Elena cumple 30 el miércoles 6 de enero").waitFor();
      await sigue.getByText(/Tienes 3 ideas guardadas/).waitFor();
      await sigue.getByText("Te aviso el 30 dic").waitFor();
      assert.equal(await sigue.locator(".tres-ideas a").count(), 3);
      const navidad = page.getByRole("region", { name: /^Navidad/ });
      await navidad.getByText("en 3 días").waitFor();
      await navidad.getByText(/3 de 4/).waitFor();
      assert.equal(await navidad.locator('.cosa[aria-pressed="true"]').count(), 3);
      const tarjetas = page.locator(".personas .persona");
      assert.equal(await tarjetas.count(), 4);
      await tarjetas.filter({ hasText: "Elena" }).getByText(/\$1,050 de \$1,500/).waitFor();
      await tarjetas.filter({ hasText: "Tomás" }).getByText("14 de febrero").waitFor();
      assert.ok((await desborde(page)) <= 0, "sin desborde horizontal");
      if (pantalla === "1280") {
        // sin huecos: las cuatro personas llenan una fila y la línea del año se ve
        const cajas = await tarjetas.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
        assert.equal(new Set(cajas.map((c) => Math.round(c.top))).size, 1);
        await page.getByRole("region", { name: "Los próximos doce meses" }).waitFor();
      } else {
        // en el teléfono cada fecha va una sola vez: la línea del año no se pinta
        assert.equal(await page.locator(".linea-anio").isVisible(), false);
      }
      await captura(page, `regalos-regalos-${pantalla}-${tema}`, pantalla);

      // la página de Elena
      await tarjetas.filter({ hasText: "Elena" }).click();
      await page.getByRole("heading", { name: "Elena", level: 1 }).waitFor();
      await page.getByText("Tu hermana. Cumple 30 el miércoles 6 de enero").waitFor();
      await page.getByText("Las plantas, el té y el color azul").waitFor();
      await page.getByRole("heading", { name: /Ideas para Elena/ }).waitFor();
      const ideas = page.locator(".idea");
      assert.equal(await ideas.count(), 3);
      await ideas.filter({ hasText: "Planta con maceta" }).getByText("Bajó de $450").waitFor();
      await ideas.filter({ hasText: "Libro de plantas" }).getByText("Parecido al de 2024").waitFor();
      await ideas.filter({ hasText: "Tetera de barro" }).getByText("Cabe en su presupuesto").waitFor();
      const regalado = page.getByRole("region", { name: "Lo que ya le regalaste" });
      await regalado.getByText("Bufanda azul").waitFor();
      await regalado.getByText(/Cumpleaños de 2026\. Le encantó/).waitFor();
      const presupuesto = page.getByRole("region", { name: /Presupuesto de 2027/ });
      await presupuesto.getByText("libres").waitFor();
      await presupuesto.getByText(/En 2026 fueron \$1,050 de \$1,500/).waitFor();
      if (pantalla === "1280") {
        // las tres ideas llenan una fila
        const cajas = await ideas.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
        assert.equal(new Set(cajas.map((c) => Math.round(c.top))).size, 1);
      }
      assert.ok((await desborde(page)) <= 0);
      await captura(page, `regalos-persona-${pantalla}-${tema}`, pantalla);

      // «Ya lo compré»: cuenta en el presupuesto y la idea pasa a «por dar»
      await ideas.filter({ hasText: "Tetera de barro" }).getByRole("button", { name: "Ya lo compré" }).click();
      const compra = page.getByRole("dialog", { name: "Ya lo compré" });
      await compra.getByLabel("Cuánto pagaste").fill("580");
      await compra.getByLabel("Para qué fecha").selectOption("cumple");
      await compra.getByRole("button", { name: "Ya lo compré" }).click();
      await page.getByRole("heading", { name: /Compradas, por dar/ }).waitFor();
      await presupuesto.getByText(/Llevas \$580 de \$1,500/).waitFor();
      await page.locator(".idea").filter({ hasText: "Tetera de barro" }).getByRole("button", { name: "Ya se lo di" }).click();
      await regalado.getByText("Tetera de barro").waitFor();
      assert.equal(await page.locator(".idea").count(), 2, "la comprada ya no es una idea");

      // guardar una idea nueva, y una persona con 29 de febrero y sin año
      await page.getByRole("button", { name: "Guardar una idea" }).first().click();
      const nueva = page.getByRole("dialog", { name: "Guardar una idea" });
      await nueva.getByLabel("Qué es", { exact: true }).fill("Calcetines de lana");
      await nueva.getByLabel("Precio", { exact: true }).fill("120");
      await nueva.getByRole("button", { name: "Guardar idea" }).click();
      await page.locator(".idea").filter({ hasText: "Calcetines de lana" }).waitFor();
      await page.goto(`/a/${area}/regalar`);
      await page.getByRole("button", { name: "Añadir persona" }).click();
      const alta = page.getByRole("dialog", { name: "Añadir persona" });
      await alta.getByLabel("Cómo se llama").fill("Ceci");
      await alta.getByRole("spinbutton", { name: "Día" }).fill("29");
      await alta.getByRole("combobox").nth(1).selectOption("2");
      await captura(page, `regalos-nueva-${pantalla}-${tema}`, pantalla);
      await alta.getByRole("button", { name: "Guardar persona" }).click();
      await page.locator(".persona").filter({ hasText: "Ceci" }).getByText("28 de febrero").waitFor();
      assert.ok((await desborde(page)) <= 0);
      assert.equal(await page.locator(".persona").count(), 5);

      assert.deepEqual(errores, []);
      assert.ok(elena);
      await contexto.close();
    });
  }
}

test("sin nadie en la lista se invita a añadir; una persona sin fecha se dice; y nadie más ve lo tuyo", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  page.setDefaultTimeout(10_000);
  await registrarse(page, usuarioNuevo("regvacia"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio: await espacioPersonal(page), nombre: "Por comprar", motivo: "mi lista" });
  await page.goto(`/a/${area}/regalar`);
  await page.getByText("Aún no tienes a nadie en tu lista").waitFor();
  await page.getByText(/Nadie más lo ve/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Guardar una idea" }).isDisabled(), true);
  await captura(page, "regalos-vacio-1280-claro", "1280");
  await page.getByRole("button", { name: "Añadir persona" }).first().click();
  const alta = page.getByRole("dialog", { name: "Añadir persona" });
  await alta.getByLabel("Cómo se llama").fill("Rosa");
  await alta.getByRole("button", { name: /Quitar la fecha/ }).click();
  await alta.getByRole("button", { name: "Guardar persona" }).click();
  const tarjeta = page.locator(".persona").filter({ hasText: "Rosa" });
  await tarjeta.getByText("Sin fecha").waitFor();
  await tarjeta.getByText("Sin presupuesto").waitFor();
  await tarjeta.click();
  await page.getByRole("heading", { name: "Rosa", level: 1 }).waitFor();
  await page.getByText("Sin fecha todavía").waitFor();
  await page.getByRole("heading", { name: /Ideas para Rosa/ }).waitFor();
  await page.getByText("Aún no hay ideas").waitFor();
  await page.getByRole("region", { name: /Presupuesto de 2026/ }).getByText("Sin presupuesto").waitFor();
  await captura(page, "regalos-persona-sin-fecha-1280-claro", "1280");

  // otra persona: ni ve a Rosa ni su foto
  const otro = await entorno.contexto({ ...ESCRITORIO });
  const p2 = await otro.newPage();
  await registrarse(p2, usuarioNuevo("regotra"));
  await p2.getByRole("heading", { name: "Inicio" }).waitFor();
  const leido = await p2.evaluate(async () => (await (await fetch("/api/v1/acciones/nucleo.leer_regalos", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).personas?.length ?? "sin datos");
  assert.ok(leido === 0 || leido === "sin datos");
  await contexto.close();
  await otro.close();
});

test("«ocultar datos» tapa nombres, montos y fotos, también en la línea del año", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  page.setDefaultTimeout(10_000);
  const { area, elena } = await sembrar(page, "regoculto");
  await page.goto(`/a/${area}/regalar`);
  await page.locator(".persona").first().waitFor();
  let html = await page.content();
  assert.ok(html.includes("Elena") && html.includes("$1,500"));
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  await page.locator(".persona").first().waitFor();
  html = await page.content();
  for (const dato of ["Elena", "Tomás", "Inés", "Bruno", "Tu hermana", "$1,500", "$1,050", "Tetera", "Bocina"]) assert.equal(html.includes(dato), false, `${dato} sigue en la página`);
  await captura(page, "regalos-ocultos-1280-claro", "1280");
  await page.goto(`/a/${area}/regalar/${elena}`);
  await page.locator(".idea").first().waitFor();
  html = await page.content();
  for (const dato of ["Elena", "Tetera de barro", "Las plantas", "$600", "$1,050", "Vivero El Patio"]) assert.equal(html.includes(dato), false, `${dato} sigue en la página de la persona`);
  await captura(page, "regalos-persona-ocultos-1280-claro", "1280");
  await contexto.close();
});
