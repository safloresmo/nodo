import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { sembrarTodo, type Sembrado } from "./datos-ricos.ts";
import { type Entorno, delMenu, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Revisión a ojo de las pantallas en el teléfono: nada pegado, nada partido a medias, botones parejos.

let entorno: Entorno;

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;

async function cuenta(prefijo: string): Promise<{ page: Page; s: Sembrado; cerrar: () => Promise<void> }> {
  const ctx = await entorno.contexto(TELEFONO);
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo(prefijo));
  await page.waitForURL("**/");
  const s = await sembrarTodo(page);
  return { page, s, cerrar: () => ctx.close() };
}

let sesion: Awaited<ReturnType<typeof cuenta>>;
before(async () => {
  entorno = await levantar({ finanzasDeInicio: true });
  sesion = await cuenta("ojo");
});
after(async () => {
  await sesion?.cerrar();
  await entorno?.parar();
});

test("Por comprar: los botones apilados de la oferta no se tocan", async () => {
  const { page, s } = sesion;
  await page.goto(`/a/${s.areas.deseados}`);
  const oferta = page.locator(".oferta-hoja").first();
  await oferta.waitFor();
  const [a, b] = await oferta.locator(".boton").evaluateAll((bs) => bs.slice(0, 2).map((x) => x.getBoundingClientRect()).map((r) => ({ top: r.top, bottom: r.bottom })));
  assert.ok(b!.top - a!.bottom >= 6, `los botones están a ${Math.round(b!.top - a!.bottom)}px`);
});

test("Integraciones › API: los enlaces de pagos del teléfono no se tocan entre sí", async () => {
  const { page } = sesion;
  await page.goto("/integraciones/api");
  const enlaces = page.getByRole("link", { name: /Pagos desde el teléfono en/ });
  await enlaces.first().waitFor();
  assert.ok((await enlaces.count()) >= 2);
  const [a, b] = await enlaces.evaluateAll((es) => es.slice(0, 2).map((x) => x.getBoundingClientRect()).map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })));
  const hueco = Math.max(b!.top - a!.bottom, b!.left - a!.right);
  assert.ok(hueco >= 6, `los enlaces están a ${Math.round(hueco)}px`);
});

test("Inicio: «Ver el mes» no deja un punto suelto a su lado", async () => {
  const { page } = sesion;
  await page.goto("/");
  const fila = page.locator(".vz-telefono", { hasText: "Gastado este mes" }).first();
  await fila.waitFor();
  assert.ok(!(await fila.innerText()).includes("·"), "queda un punto medio junto al botón");
});

test("Finanzas: «Lo que tienes» no parte la cifra de su moneda", async () => {
  const { page, s } = sesion;
  await page.goto(`/a/${s.areas.finanzas}`);
  const cifras = page.locator(".pat-listas h3 b");
  await cifras.first().waitFor();
  const renglones = await cifras.evaluateAll((bs) =>
    bs.map((b) => {
      const r = document.createRange();
      r.selectNodeContents(b);
      return r.getClientRects().length;
    }),
  );
  assert.ok(renglones.every((n) => n === 1), `renglones de cada cifra: ${renglones}`);
});

test("Guardar como plantilla: la casilla no queda pegada al texto", async () => {
  const { page, s } = sesion;
  await page.goto(`/a/${s.areas.casa}`);
  await delMenu(page, "Guardar como plantilla");
  const casilla = page.locator("dialog[open] label.interruptor");
  await casilla.waitFor();
  const hueco = await casilla.evaluate((c) => Math.round(c.getBoundingClientRect().top - c.previousElementSibling!.getBoundingClientRect().bottom));
  assert.ok(hueco >= 8, `la casilla está a ${hueco}px del texto`);
});

test("Recuerdos: las flechas del calendario van a la altura del mes", async () => {
  const { page } = sesion;
  await page.goto("/recuerdos");
  const mes = page.locator(".cm-mes").first();
  await mes.waitFor();
  const centro = async (l: string) => page.locator(l).first().evaluate((e) => e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2);
  const d = Math.abs((await centro(".cm-mes")) - (await centro(".cm-flecha")));
  assert.ok(d <= 3, `las flechas están ${Math.round(d)}px fuera del título del mes`);
});

test("Yo: los dos botones del pie de la cuenta miden lo mismo si caen en renglones distintos", async () => {
  const { page } = sesion;
  await page.goto("/yo");
  const botones = page.locator(".pie-cuenta > .boton");
  await botones.first().waitFor();
  const r = await botones.evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((x) => ({ top: x.top, w: Math.round(x.width) })));
  assert.equal(r.length, 2);
  if (r[0]!.top !== r[1]!.top) assert.ok(Math.abs(r[0]!.w - r[1]!.w) <= 1, `anchos ${r[0]!.w} y ${r[1]!.w}`);
});

test("Casa: la fecha de un renglón con casilla arranca bajo el nombre, no bajo la casilla", async () => {
  const { page, s } = sesion;
  await page.goto(`/a/${s.areas.casa}`);
  const fila = page.locator(".fila-lista:has(.casilla-fila):has(.celdas .celda)").first();
  await fila.waitFor();
  const [nombre, celda] = await Promise.all([fila.locator(".abrir-fila").first().boundingBox(), fila.locator(".celdas .celda").first().boundingBox()]);
  assert.ok(Math.abs(nombre!.x - celda!.x) <= 3, `nombre en ${nombre!.x}, fecha en ${celda!.x}`);
});

test("Integraciones › API: un nombre de acción no se parte a media palabra", async () => {
  const { page } = sesion;
  await page.goto("/integraciones/api");
  const nombres = page.locator(".api-nombre");
  await nombres.first().waitFor();
  const largo = await page.evaluate(() => [...document.querySelectorAll(".api-nombre")].some((e) => e.textContent!.includes("_\u200b")));
  assert.ok(largo, "los guiones bajos no ofrecen un punto de corte");
});

test("Documentos: sin documentos hay un solo «Añadir documento»", async () => {
  const ctx = await entorno.contexto(TELEFONO);
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("doc"));
  await page.waitForURL("**/");
  await page.goto("/documentos");
  await page.getByText("Aún no tienes documentos").waitFor();
  assert.equal(await page.getByRole("button", { name: "Añadir documento" }).count(), 1);
  await ctx.close();
});

test("Oscuro: el velo tras un diálogo oscurece, no aclara", async () => {
  const ctx = await entorno.contexto({ ...TELEFONO, colorScheme: "dark" });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("velo"));
  await page.waitForURL("**/");
  await page.getByRole("link", { name: "Nueva área" }).or(page.getByRole("button", { name: "Nueva área" })).first().click();
  const velo = await page.locator("dialog[open]").evaluate((d) => getComputedStyle(d, "::backdrop").backgroundColor);
  const [r, g, b] = velo.match(/[\d.]+/g)!.map(Number);
  assert.ok(Math.max(r!, g!, b!) < 60, `el velo es ${velo}`);
  await ctx.close();
});

test("Tu día en oscuro: la hoja de lo elegido no es una losa clara", async () => {
  const ctx = await entorno.contexto({ ...TELEFONO, colorScheme: "dark" });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("dia"));
  await page.waitForURL("**/");
  await page.goto("/tu-dia");
  const hoja = page.locator(".tu-dia-pagina .hoja.foco").first();
  await hoja.waitFor();
  const [r, g, b] = (await hoja.evaluate((h) => getComputedStyle(h).backgroundColor)).match(/[\d.]+/g)!.map(Number);
  assert.ok((r! + g! + b!) / 3 < 110, `fondo ${r},${g},${b}`);
  await ctx.close();
});
