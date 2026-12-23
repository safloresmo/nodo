import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Entre amigos en un iPhone (390 px, oscuro): nombres largos, el pago de cada quien, la hoja del gasto y la barra de arriba.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Entre amigos en 390 px: el pago no se encima, la hoja del gasto llena el ancho y la barra no pisa el título", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("amiga"));
  await page.waitForURL("**/");
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), nombre: "Finanzas", motivo: "prueba" });
  const c = await accion(page, "finanzas.crear_cuenta_de_amigos", { area: f.area, nombre: "Cena de cumpleaños de Fernanda", tu_nombre: "Yo", amigos: ["Mariana Fernández de la Torre"], motivo: "prueba" });
  await accion(page, "finanzas.anotar_gasto_de_amigos", { area: f.area, grupo: c.grupo ?? "Cena de cumpleaños de Fernanda", concepto: "Cena", monto: "1200", division: "igual", anotar: false, motivo: "prueba" });
  await page.goto(`/a/${f.area}/finanzas/amigos`);
  await page.getByRole("link", { name: /Cena de cumpleaños/ }).click();
  const fila = page.locator(".am-pago-fila").first();
  await fila.waitFor();

  // quién le paga a quién: nombre, flecha con el monto y destinatario no se tocan
  // se miden los textos y dibujos de cada parte, no solo su caja: un monto que desborda se monta sobre el vecino
  const partes = await fila.evaluate((e) => [...e.children].map((x) => [x, ...x.querySelectorAll("*")].filter((y) => y.children.length === 0 || y === x).map((y) => { const r = y.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }).filter((r) => r.r > r.l && r.b > r.t)));
  const choca = (a: { l: number; r: number; t: number; b: number }, b: typeof a) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
  for (let i = 0; i < partes.length; i++) for (let j = i + 1; j < partes.length; j++) for (const a of partes[i]!) for (const b of partes[j]!) assert.ok(!choca(a, b), `las partes ${i} y ${j} del pago se encimas: ${JSON.stringify({ a, b })}`);
  const cajas = partes.flat();
  assert.ok(Math.max(...cajas.map((x) => x.r)) <= 390 - 12, "el pago se sale de la hoja");

  // la hoja de «Añadir gasto» ocupa todo el ancho del teléfono
  await page.getByRole("button", { name: "Añadir gasto" }).click();
  const ancho = await page.locator("dialog[open]").evaluate((e) => e.getBoundingClientRect().width);
  assert.ok(ancho >= 389, `la hoja del gasto mide ${ancho} px de 390`);
  await page.locator("dialog[open]").getByRole("button", { name: "Cancelar" }).click();

  // al bajar, el título de la barra no pisa el «volver»
  await page.evaluate(() => scrollTo(0, 400));
  await page.waitForTimeout(400);
  const barra = await page.evaluate(() => ({ atras: document.querySelector(".barra-superior .atras")!.getBoundingClientRect().right, titulo: document.querySelector(".titulo-compacto")!.getBoundingClientRect().left }));
  assert.ok(barra.atras <= barra.titulo, `el título empieza en ${barra.titulo} y el volver llega a ${barra.atras}`);
  await ctx.close();
});
