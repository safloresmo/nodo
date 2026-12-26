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
