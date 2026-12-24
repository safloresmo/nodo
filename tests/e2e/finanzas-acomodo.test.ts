import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
let finanzas = "";
let sesion: Awaited<ReturnType<import("playwright-core").BrowserContext["storageState"]>>;

const NOMBRE = "Cuenta de nómina del banco internacional de ahorro y crédito para toda la familia";
const HOY = new Intl.DateTimeFormat("en-CA").format(new Date());

before(async () => {
  entorno = await levantar();
  const c = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await c.newPage();
  await registrarse(page, usuarioNuevo("ac"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const f = await accion(page, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: "prueba" });
  finanzas = f.area;
  const col = f.colecciones as Record<string, string>;
  const { registros } = await accion<{ registros: { registro: string }[] }>(page, "nucleo.crear_registros", {
    coleccion: col.cuentas,
    registros: [{ datos: { nombre: NOMBRE, clase: "corriente", moneda: "MXN" } }, { datos: { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" } }],
    motivo: "prueba",
    unidad: "pesos",
  });
  await accion(page, "nucleo.crear_registros", {
    coleccion: col.movimientos,
    registros: [
      { datos: { fecha: HOY, cuenta: registros[0]!.registro, importe: "12345678.90", moneda: "MXN", concepto: "Saldo inicial", clase: "saldo_inicial" } },
      { datos: { fecha: HOY, cuenta: registros[0]!.registro, importe: "-1234567.89", moneda: "MXN", concepto: "Pago de un concepto con un nombre larguísimo que no cabe en una sola línea de la lista", clase: "gasto", origen: "manual" } },
    ],
    motivo: "prueba",
    unidad: "pesos",
  });
  sesion = await c.storageState();
  await c.close();
});
after(() => entorno?.parar());

/** Mide en la página: un importe nunca se encima con su nombre, nada es más ancho que su tarjeta y ningún número se parte. */
const medir = (page: Page) =>
  page.evaluate(() => {
    const problemas: string[] = [];
    const caja = (e: Element) => e.getBoundingClientRect();
    const cruza = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    // importe y nombre de cada renglón
    for (const fila of document.querySelectorAll(".fila-lista, .mov-fila")) {
      const nombre = fila.querySelector(".abrir-fila, .mov-texto");
      const importe = fila.querySelector(".celda-dinero, .mov-importe");
      if (!nombre || !importe) continue;
      if (cruza(caja(nombre), caja(importe))) problemas.push(`se encima: ${nombre.textContent?.slice(0, 30)} / ${importe.textContent}`);
      const r = caja(importe);
      const f = caja(fila);
      if (r.width === 0 || r.right > f.right + 1 || r.left < f.left - 1) problemas.push(`importe fuera de su renglón: ${importe.textContent}`);
    }
    // nada más ancho que su tarjeta
    for (const hoja of document.querySelectorAll(".hoja")) {
      const h = caja(hoja);
      for (const e of hoja.querySelectorAll(".abrir-fila, .mov-texto, .mov-sub, .mov-concepto, .cifra-valor, .pat-cifra, .celda, .mov-importe")) {
        const r = caja(e);
        if (r.width > 0 && (r.right > h.right + 1 || r.left < h.left - 1)) problemas.push(`sale de su tarjeta: ${e.className} ${e.textContent?.slice(0, 30)}`);
      }
    }
    // un número no se parte: cada cifra y su moneda caben en un renglón
    for (const e of document.querySelectorAll(".num, .moneda, .mov-importe")) {
      const rects = [...e.getClientRects()];
      if (rects.length > 1) problemas.push(`se parte: ${e.textContent}`);
    }
    if (document.documentElement.scrollWidth > window.innerWidth) problemas.push("desborde horizontal de la página");
    return problemas;
  });

for (const [ancho, tema] of [[1280, "light"], [1024, "light"], [1024, "dark"], [390, "light"], [375, "dark"]] as const) {
  test(`un nombre larguísimo y un importe de 8 cifras no se encima ni se parten (${ancho}, ${tema})`, async () => {
    const movil = ancho < 500;
    const c = await entorno.contexto({ viewport: { width: ancho, height: 900 }, isMobile: movil, hasTouch: movil, colorScheme: tema, storageState: sesion });
    const page = await c.newPage();
    for (const ruta of [`/a/${finanzas}`, `/a/${finanzas}/movimientos`]) {
      await page.goto(ruta);
      await page.locator(".hoja, .mov").first().waitFor();
      await page.waitForTimeout(600);
      if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/acomodo-${ancho}-${tema}-${ruta.endsWith("movimientos") ? "mov" : "portada"}.png`, fullPage: true });
      assert.deepEqual(await medir(page), [], ruta);
    }
    await c.close();
  });
}

test("el renglón se puede tocar con el dedo: mide al menos 44 px", async () => {
  const c = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: sesion });
  const page = await c.newPage();
  await page.goto(`/a/${finanzas}`);
  await page.locator(".abrir-fila").first().waitFor();
  const bajos = await page.locator(".fila-lista .abrir-fila").evaluateAll((es) => es.map((e) => e.getBoundingClientRect().height).filter((h) => h < 43.5));
  assert.deepEqual(bajos, []);
  await c.close();
});
