import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { sembrarGaleria } from "./galeria-datos.ts";

// Trabajo, Proyectos y Por comprar con su dibujo hecho con los datos: la jornada y la semana, el sobre de pago, el recibo, la obra de cada
// proyecto, las columnas por etapa y el frasco de lo apartado. Con datos de muestra, a 1280 y a 390 px.
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const sinSalirse = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const ancho of [1280, 390]) {
  test(`los dibujos de Trabajo, Proyectos y Por comprar salen con datos y nada se sale a ${ancho} px`, { timeout: 240_000 }, async () => {
    const ctx = await entorno.contexto(ancho === 390 ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo("dibujos"));
    await page.waitForURL("**/");
    const g = await sembrarGaleria(page, "dibujos");
    const tableros = async (area: string) => (await accion<{ tableros: { tablero: string; nombre: string }[] }>(page, "nucleo.listar_tableros", { area })).tableros;
    const ir = async (area: string, nombre: string, espera: string, cuantos = 1) => {
      const t = (await tableros(area)).find((x) => x.nombre === nombre)!;
      await page.goto(`/a/${area}/${t.tablero}`);
      await page.locator(espera).first().waitFor();
      assert.ok((await page.locator(espera).count()) >= cuantos, `${nombre}: ${espera}`);
      assert.ok(await sinSalirse(page), `${nombre} se sale a ${ancho} px`);
    };
    await ir(g.areas.trabajo!, "Hoy", ".trabajo-barra");
    assert.equal(await page.locator(".trabajo-checador").count(), 7);
    await ir(g.areas.trabajo!, "Horas y pago", ".pagos-sobre");
    await ir(g.areas.trabajo!, "Nómina", ".nomina-papel .nomina-barra");
    await ir(g.areas.proyectos!, "Mis proyectos", ".proy-obra");
    await ir(g.areas.proyectos!, "Por etapas", ".proy-etapa", 5);
    await ir(g.areas.deseados!, "Por comprar", ".des-bloque.losa .losa-cifra");
    assert.ok((await page.locator(".des-sin-foto svg").count()) >= 1);
    await ctx.close();
  });
}
