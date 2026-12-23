import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// «De dónde viene tu dinero» en 390 px con fuentes de nombre largo y montos grandes.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Ingresos en 390 px: los nombres no se parten por letras y las cifras no se encimas", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ing"));
  await page.waitForURL("**/");
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), nombre: "Finanzas", motivo: "prueba" });
  for (const [nombre, monto] of [["Nómina", "29000.00"], ["Proyecto freelance de diseño gráfico", "3000.00"], ["Renta del departamento de la colonia Roma", "18500.00"]] as const) {
    await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.ingresos_recurrentes, datos: { nombre, monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2027-01-05", estado: "estimado" }, unidad: "pesos", motivo: "prueba" });
  }
  await page.goto(`/a/${f.area}/finanzas/ingresos`);
  await page.locator(".cau-fuentes li").first().waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/ingresos-390.png` });
  const medidas = await page.evaluate(() => {
    const cajas = (e: Element) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
    return [...document.querySelectorAll(".cau-fuentes li")].map((li) => ({ nombre: cajas(li.querySelector(".cau-nombre")!), monto: cajas(li.querySelector("b")!), alto: li.querySelector(".cau-nombre")!.getBoundingClientRect().height, pie: cajas(li.querySelector("small")!) }));
  });
  const choca = (a: { l: number; r: number; t: number; b: number }, b: typeof a) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
  for (const m of medidas) {
    assert.ok(!choca(m.nombre, m.monto), `el nombre y el monto se encimas: ${JSON.stringify(m)}`);
    assert.ok(!choca(m.nombre, m.pie), `el nombre y su pie se encimas: ${JSON.stringify(m)}`);
    assert.ok(m.alto < 48, `el nombre ocupa ${m.alto} px: se parte en demasiados renglones`);
  }
  const caja = await page.locator(".cau-caja-dentro b").evaluate((e) => ({ alto: e.getBoundingClientRect().height, sobra: e.scrollWidth - e.clientWidth }));
  assert.ok(caja.alto < 34 && caja.sobra <= 0, `el total se parte en dos renglones: ${JSON.stringify(caja)}`);
  await ctx.close();
});
