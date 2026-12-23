import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Documentos en Yo: la portada con sus seis tarjetas, la ficha con la lista de renovar y los avisos, añadir (sin el número completo),
// «Ya la renové» con su historial, y que otra persona no vea nada. Datos inventados; el reloj de la prueba es el 22 de diciembre.
const AHORA = new Date("2026-12-22T16:00:00Z");
let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: () => AHORA });
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;

const DOCS = [
  { tipo: "licencia", vence: "2027-01-10", expedido: "2024-01-10", ultimos: "2040", detalle: "Automovilista" },
  { tipo: "otro", nombre: "Póliza de la casa", vence: "2027-01-15", detalle: "Seguros de prueba", ultimos: "7080" },
  { tipo: "circulacion", vence: "2027-03-31", ultimos: "3024", detalle: "Auto de prueba" },
  { tipo: "pasaporte", vence: "2027-08-20", detalle: "Libreta de 10 años" },
  { tipo: "ine", vence: "2029-12-31", ultimos: "3050", detalle: "Para votar y trámites" },
  { tipo: "visa", vence: "2031-05-05", ultimos: "5060", detalle: "Entradas múltiples" },
] as const;

async function persona(page: Page, prefijo: string): Promise<void> {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  for (const d of DOCS) {
    const r = await accion(page, "nucleo.guardar_documento", d);
    if (d.tipo === "licencia") {
      const lista = r.documento.lista.map((p: any, i: number) => ({ id: p.id, texto: p.texto, detalle: p.detalle, hecho: i < 2 }));
      await accion(page, "nucleo.cambiar_lista_de_documento", { documento: r.documento.id, version: r.documento.version, lista });
    }
  }
}

async function captura(page: Page, nombre: string, pantalla: string) {
  if (!CAPTURAS) return;
  if (pantalla !== "390") return void (await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true }));
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}-arriba.png` });
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.screenshot({ path: `${CAPTURAS}/${nombre}-abajo.png` });
}
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const toast = (page: Page) => page.locator(".aviso.ver");

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Documentos a ${pantalla} px (${tema}): portada, ficha, lista, renovar y añadir`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      await persona(page, `docs${pantalla === "390" ? "movil" : "escr"}${tema}`);

      // desde Yo se llega a Documentos
      await page.goto("/yo");
      await page.getByRole("link", { name: /Licencia, INE, pasaporte y más/ }).click();
      await page.getByRole("heading", { name: "Documentos", level: 1 }).waitFor();
      const tarjetas = page.locator(".doc-tarjeta");
      await tarjetas.first().waitFor();
      assert.equal(await tarjetas.count(), 6);
      await tarjetas.filter({ hasText: "Licencia" }).getByText("19 días").waitFor();
      await tarjetas.filter({ hasText: "Licencia" }).getByText("10 de enero").waitFor();
      await tarjetas.filter({ hasText: "Pasaporte" }).getByText("8 meses").waitFor();
      await tarjetas.filter({ hasText: "INE" }).getByText("3 años").waitFor();
      await page.getByRole("region", { name: "Los próximos avisos" }).waitFor();
      await page.getByText("Hay países que piden 6 meses de vigencia para entrar").waitFor();
      await page.getByRole("region", { name: /Para renovar la licencia/ }).getByText("2 de 4").waitFor();
      assert.ok((await desborde(page)) <= 0, "sin desborde horizontal");
      // en escritorio no quedan huecos: las seis tarjetas llenan dos filas de tres
      if (pantalla === "1280") {
        const cajas = await tarjetas.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
        const filas = new Set(cajas.map((c) => Math.round(c.top)));
        assert.equal(filas.size, 2);
        for (const fila of filas) assert.equal(cajas.filter((c) => Math.round(c.top) === fila).length, 3);
      }
      // ningún número completo ni dato de más en la página
      // el nombre inventado de la cuenta puede traer cifras seguidas (docsescrclaro_mxz12345): ese no cuenta
      assert.ok(!(await page.locator("main").innerText()).replace(/docs[a-z]+_\w+/gi, "").match(/\d{5,}/), "sin números largos");
      await captura(page, `documentos-portada-${pantalla}-${tema}`, pantalla);

      // la ficha de la licencia
      await tarjetas.filter({ hasText: "Licencia" }).click();
      await page.getByRole("heading", { name: "Licencia", level: 1 }).waitFor();
      await page.getByText("Automovilista, termina en 2040").waitFor();
      await page.getByText("vence el domingo 10 de enero").waitFor();
      await page.getByRole("img", { name: /Vigencia del 10 de enero de 2024/ }).waitFor();
      const lista = page.getByRole("region", { name: /Qué hace falta para renovar/ });
      await lista.getByText("2 de 4").waitFor();
      const ya = page.getByRole("region", { name: "Cuándo te avisa" });
      await ya.getByText("Ya avisó").waitFor();
      assert.equal(await ya.getByText("Pendiente").count(), 2);
      assert.ok((await desborde(page)) <= 0);
      await captura(page, `documentos-licencia-${pantalla}-${tema}`, pantalla);

      // marcar un paso y añadir uno propio
      // con la recarga lenta: lo que se añade enseguida no se pierde
      await page.route("**/nucleo.leer_documentos*", async (ruta) => {
        await new Promise((ya) => setTimeout(ya, 1500));
        await ruta.continue().catch(() => {}); // la lectura pudo cancelarse mientras tanto
      });
      await lista.locator("button.cosa").filter({ hasText: /Sacar cita/ }).click();
      await lista.getByText("3 de 4").waitFor();
      await lista.getByLabel("Añadir a la lista").fill("Llevar una foto");
      await lista.getByRole("button", { name: "Añadir", exact: true }).click();
      await lista.locator("button.cosa").filter({ hasText: /Llevar una foto/ }).waitFor();
      await lista.getByText("3 de 5").waitFor();
      await page.unroute("**/nucleo.leer_documentos*");

      // cambiar el primer aviso y la agenda
      await ya.getByRole("button", { name: "3 meses" }).click();
      await ya.getByText("12 de octubre").waitFor();
      await ya.getByRole("button", { name: /Ponerlo en mi agenda/ }).click();
      await ya.locator('button.interruptor[aria-pressed="true"]').waitFor();

      // «Ya la renové»: la fecha debe ser futura; la anterior pasa al historial y la lista se desmarca
      await page.getByRole("button", { name: "Ya la renové" }).click();
      const dialogo = page.getByRole("dialog", { name: "Ya la renové" });
      await dialogo.getByLabel("Cuándo vence ahora").fill("2027-01-10");
      await dialogo.getByRole("button", { name: "Guardar renovación" }).click();
      await dialogo.getByText("la fecha nueva debe ser posterior a la anterior").waitFor();
      await dialogo.getByLabel("Cuándo vence ahora").fill("2031-01-10");
      await dialogo.getByRole("button", { name: "Guardar renovación" }).click();
      await page.getByText("vence el viernes 10 de enero").waitFor();
      await page.getByRole("heading", { name: "Renovaciones anteriores" }).waitFor();
      await page.getByText("Renovado el 22 dic 2026").waitFor();
      await lista.getByText("0 de 5").waitFor();
      await page.getByText("4 años").first().waitFor();

      // añadir un documento: el número completo se rechaza, y al corregirlo se guarda
      await page.goto("/documentos");
      await page.getByRole("button", { name: "Añadir documento" }).click();
      const nuevo = page.getByRole("dialog", { name: "Añadir documento" });
      await nuevo.getByRole("button", { name: "Es otro documento" }).click();
      await nuevo.getByLabel("Cómo se llama").fill("Carnet del club");
      await nuevo.getByLabel("Cuándo vence").fill("2027-06-30");
      await nuevo.getByLabel("Últimos dígitos, si quieres").fill("1234567890");
      await captura(page, `documentos-nuevo-${pantalla}-${tema}`, pantalla);
      await nuevo.getByRole("button", { name: "Guardar documento" }).click();
      await nuevo.getByText("guarda solo los últimos 4 dígitos").waitFor();
      await nuevo.getByLabel("Últimos dígitos, si quieres").fill("7890");
      await nuevo.getByRole("button", { name: "Guardar documento" }).click();
      await page.locator(".doc-tarjeta").filter({ hasText: "Carnet del club" }).waitFor();
      assert.equal(await page.locator(".doc-tarjeta").count(), 7);

      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("el estado vacío invita a añadir y nadie ve los documentos de otra persona", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("docsvacia"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.goto("/documentos");
  await page.getByText("Aún no tienes documentos").waitFor();
  await page.getByText(/nadie más los ve/).waitFor();
  const ajeno = await page.evaluate(async () => (await (await fetch("/api/v1/acciones/nucleo.leer_documentos", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json()).documentos?.length ?? "sin datos");
  assert.ok(ajeno === 0 || ajeno === "sin datos");
  await contexto.close();
});

test("«ocultar datos» tapa el detalle, el nombre y los últimos dígitos, también dentro del dibujo", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await persona(page, "docsoculto");
  await page.goto("/documentos");
  await page.locator(".doc-tarjeta").first().waitFor();
  let html = await page.content();
  assert.ok(html.includes("Automovilista") && html.includes("2040"));
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  await page.locator(".doc-tarjeta").first().waitFor();
  html = await page.content();
  for (const dato of ["Automovilista", "2040", "3024", "Seguros de prueba", "Póliza de la casa"]) assert.equal(html.includes(dato), false, `${dato} sigue en la página`);
  await captura(page, "documentos-ocultos-1280-claro", "1280");
  await contexto.close();
});
