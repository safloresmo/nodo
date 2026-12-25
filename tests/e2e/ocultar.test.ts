import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const PROHIBIDOS = ["7654.32", "7,654.32", "765432"];

/** El importe sembrado, en el texto de la página o en cualquier atributo accesible. */
async function fugas(page: Page): Promise<string[]> {
  return page.evaluate((malos) => {
    const hallados = new Set<string>();
    const mirar = (t: string | null | undefined) => {
      if (!t) return;
      for (const m of malos) if (t.includes(m)) hallados.add(m);
    };
    mirar(document.documentElement.textContent);
    for (const el of document.querySelectorAll("*")) {
      for (const a of el.attributes) mirar(a.value);
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) mirar(el.value);
    }
    return [...hallados];
  }, PROHIBIDOS);
}

test("ocultar los datos sensibles en Finanzas, recordarlo sin destello y volver a mostrarlos", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("ocul"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();

  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Ahorro visible", clase: "ahorro", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Ahorro visible", saldo: "7654.32", motivo: "arranque" });

  await page.goto(`/a/${area}`);
  await page.getByRole("region", { name: "Patrimonio neto" }).getByText("$7,654.32").first().waitFor();
  await page.getByText("Ahorro visible").first().waitFor();

  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  const nota = page.getByRole("status").filter({ hasText: "Solo se ocultan en esta pantalla. No cambia lo que se guarda ni lo que se envía." });
  await nota.waitFor();
  await nota.getByRole("button", { name: "Entendido" }).click();
  await nota.waitFor({ state: "hidden" });

  assert.deepEqual(await fugas(page), []);
  await page.getByText("Ahorro visible").first().waitFor();
  await page.getByRole("button", { name: "Mostrar datos sensibles" }).waitFor();

  await page.addInitScript((malos) => {
    const w = window as unknown as { __flash: string[] };
    w.__flash = [];
    const mirar = (t: string | null) => {
      if (!t) return;
      for (const m of malos) if (t.includes(m) && !w.__flash.includes(m)) w.__flash.push(m);
    };
    const ver = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE) mirar(n.textContent);
      if (n instanceof Element) {
        for (const a of n.attributes) mirar(a.value);
        if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement) mirar(n.value);
        for (const h of n.childNodes) ver(h);
      }
    };
    const obs = new MutationObserver((recs) => {
      for (const r of recs) {
        ver(r.target);
        if (r.attributeName && r.target instanceof Element) mirar(r.target.getAttribute(r.attributeName));
        r.addedNodes.forEach(ver);
      }
    });
    obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }, PROHIBIDOS);

  await page.reload();
  await page.getByRole("button", { name: "Mostrar datos sensibles" }).waitFor();
  await page.getByText("Ahorro visible").first().waitFor();
  assert.deepEqual(await fugas(page), []);
  assert.deepEqual(await page.evaluate(() => (window as unknown as { __flash: string[] }).__flash), []);

  await page.getByRole("button", { name: "Mostrar datos sensibles" }).click();
  await page.getByRole("region", { name: "Patrimonio neto" }).getByText("$7,654.32").first().waitFor();
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).waitFor();
});

test("a 390 px la nota de ocultar se lee entera y no tapa el título", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("nota"));
  await page.waitForURL("**/");
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  const nota = page.getByRole("status").filter({ hasText: "Solo se ocultan en esta pantalla" });
  await nota.waitFor();
  const caja = (await nota.boundingBox())!;
  assert.ok(caja.width >= 300, `la nota mide ${Math.round(caja.width)} px de ancho`);
  assert.ok(caja.height <= 120, `la nota mide ${Math.round(caja.height)} px de alto`);
  // si la pantalla se vuelve a dibujar, la nota sigue hasta que se toca «Entendido»
  await page.reload();
  await nota.waitFor();
  await nota.getByRole("button", { name: "Entendido" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Mostrar datos sensibles" }).waitFor();
  assert.equal(await nota.count(), 0);
  await contexto.close();
});
