import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Para regalar y Finanzas: «Ya lo compré» con el gasto anotado (confirmación, doble toque, solo «Regalo», deshacer, y un intento a medias),
// sin Finanzas solo se marca; los estados vacíos se leen en claro y oscuro; la ruta de los avisos y la foto de una persona.
const AHORA = new Date("2026-12-22T16:00:00Z");
let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: () => AHORA });
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function nueva(page: Page, prefijo: string) {
  page.setDefaultTimeout(10_000);
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "mi lista" });
  return { espacio, area };
}
async function conFinanzas(page: Page, espacio: string) {
  const f = await accion(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" }, motivo: "prueba" });
  return f.area as string;
}
const persona = async (page: Page, p: object) => (await accion(page, "nucleo.guardar_persona_de_regalos", p)).persona;
const idea = async (page: Page, persona: string, nombre: string, precio: string) => (await accion(page, "nucleo.guardar_idea_de_regalo", { persona, nombre, precio })).idea as string;
const movimientos = async (concepto: string) => {
  const admin = await entorno.base.admin();
  try {
    return (await admin.query("select r.archived, r.data from records r join collections c on c.id = r.collection_id where c.key = 'movimientos' and r.data ->> 'concepto' = $1", [concepto])).rows as { archived: boolean; data: Record<string, unknown> }[];
  } finally {
    await admin.end();
  }
};

/** El contraste de un botón: su texto contra su fondo, ya calculados por el navegador. */
async function contraste(page: Page, selector: string): Promise<number> {
  return page.locator(selector).first().evaluate((el) => {
    const canal = (c: string) => {
      const v = c.match(/[\d.]+/g)!.map(Number);
      const lin = v.slice(0, 3).map((x) => ((x / 255) <= 0.03928 ? x / 255 / 12.92 : (((x / 255) + 0.055) / 1.055) ** 2.4));
      return { l: 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!, a: v[3] ?? 1 };
    };
    const e = getComputedStyle(el);
    const fondo = canal(e.backgroundColor);
    const texto = canal(e.color);
    if (fondo.a < 1) throw new Error(`el fondo del botón es transparente: ${e.backgroundColor}`);
    const [a, b] = [Math.max(fondo.l, texto.l), Math.min(fondo.l, texto.l)];
    return (a + 0.05) / (b + 0.05);
  });
}

for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
  for (const [pantalla, opciones] of [["1280", ESCRITORIO], ["390", MOVIL]] as const) {
    test(`los estados vacíos de Para regalar son una tarjeta con su botón legible (${pantalla} px, ${tema})`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const { area } = await nueva(page, `regvac${pantalla}${tema}`);
      await page.goto(`/a/${area}/regalar`);
      const tarjeta = page.locator(".reg-vacio");
      await tarjeta.getByText("Aún no tienes a nadie en tu lista").waitFor();
      await tarjeta.locator("svg").waitFor();
      const boton = tarjeta.getByRole("button", { name: "Añadir persona" });
      await boton.waitFor();
      assert.ok((await boton.innerText()).trim().length > 0, "el botón dice algo");
      assert.ok((await contraste(page, ".reg-vacio .boton.pri")) >= 4.5, "el botón se lee (AA)");
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/regalos-vacio-${pantalla}-${tema}.png`, fullPage: true });
      // sin fecha y sin ideas: el mismo botón, legible
      await boton.click();
      const alta = page.getByRole("dialog", { name: "Añadir persona" });
      await alta.getByLabel("Cómo se llama").fill("Rosa");
      await alta.getByRole("button", { name: /Quitar la fecha/ }).click();
      await alta.getByRole("button", { name: "Guardar persona" }).click();
      await page.locator(".persona").filter({ hasText: "Rosa" }).click();
      const sinIdeas = page.locator(".reg-vacio").filter({ hasText: "Aún no hay ideas" });
      await sinIdeas.waitFor();
      assert.ok((await contraste(page, ".reg-vacio .boton.pri")) >= 4.5);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/regalos-persona-vacia-${pantalla}-${tema}.png`, fullPage: true });
      await contexto.close();
    });
  }
}

test("el color de cada persona es estable y de la paleta: cuatro seguidas salen distintas", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const { area } = await nueva(page, "regtonos");
  for (const nombre of ["Ana", "Beto", "Cleo", "Dani", "Eli", "Fer", "Gus"]) await persona(page, { nombre, fechas: [{ tipo: "cumple", mes: 3, dia: 3 }] });
  const tonos = async () => page.locator(".personas .persona").evaluateAll((els) => els.map((e) => [e.querySelector("h2")!.textContent, [...e.querySelector(".per")!.classList].find((c) => /^t\d$/.test(c))]));
  await page.goto(`/a/${area}/regalar`);
  await page.locator(".personas .persona").first().waitFor();
  const antes = await tonos();
  assert.equal(new Set(antes.slice(0, 6).map((x) => x[1])).size, 6, "las seis primeras no repiten color");
  await page.reload();
  await page.locator(".personas .persona").first().waitFor();
  assert.deepEqual(await tonos(), antes, "el color no cambia al recargar");
  await contexto.close();
});

test("cada idea lleva su dibujo por una palabra del nombre y la caja es el respaldo", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const { area } = await nueva(page, "regdibujos");
  const p = await persona(page, { nombre: "Elena", fechas: [{ tipo: "cumple", mes: 1, dia: 6 }] });
  const nombres: [string, string][] = [["Tetera de barro", "tetera"], ["Planta con maceta", "planta"], ["Libro de plantas", "libro"], ["Audífonos", "audifonos"], ["Mochila para el gimnasio", "mochila"], ["Bufanda azul", "ropa"], ["Juego de mesa", "juego"], ["Anillo", "joya"], ["Botella de vino", "comida"], ["Boletos de concierto", "boleto"], ["Taza grande", "taza"], ["Cosa rara", "caja"]];
  for (const [n] of nombres) await idea(page, p.id, n, "100");
  await page.goto(`/a/${area}/regalar/${p.id}`);
  await page.locator(".idea").first().waitFor();
  for (const [n, clave] of nombres) assert.equal(await page.locator(".idea").filter({ hasText: n }).locator("svg.cosa-dibujo").getAttribute("data-dibujo"), clave, n);
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/regalos-dibujos-1280-claro.png`, fullPage: true });
  await contexto.close();
});

test("«Ya lo compré» con el gasto en Finanzas: confirma desde $5,000, un solo movimiento aunque se toque dos veces, solo «Regalo» y se deshace", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO, serviceWorkers: "block" });
  const page = await contexto.newPage();
  const { espacio, area } = await nueva(page, "regfin");
  const fin = await conFinanzas(page, espacio);
  const p = await persona(page, { nombre: "Rosa", fechas: [{ tipo: "cumple", mes: 1, dia: 6 }], anotar_gasto: true });
  const caro = await idea(page, p.id, "Reloj de pared", "6500");
  await page.goto(`/a/${area}/regalar/${p.id}`);
  const tarjeta = page.locator(".idea").filter({ hasText: "Reloj de pared" });
  await tarjeta.getByRole("button", { name: "Ya lo compré" }).click();
  await page.getByRole("dialog", { name: "Ya lo compré" }).getByRole("button", { name: "Ya lo compré" }).click();
  const gasto = page.getByRole("dialog", { name: /Anotar el gasto en Finanzas/ });
  await gasto.getByText(/como «Regalo»/).waitFor();
  await gasto.getByLabel("Cuenta").selectOption({ label: "Efectivo" });
  await gasto.getByRole("button", { name: "Anotar gasto" }).click();
  await gasto.getByText(/Esto mueve \$6,500\.00/).waitFor();
  assert.equal((await movimientos("Regalo")).length, 0, "antes de confirmar no hay nada");
  await gasto.getByRole("button", { name: "Confirmar" }).dblclick();
  await page.locator(".aviso.ver").getByText("Gasto anotado en Finanzas").waitFor();
  const hechos = await movimientos("Regalo");
  assert.equal(hechos.length, 1, "un solo movimiento");
  assert.deepEqual([hechos[0]!.data.concepto, hechos[0]!.data.importe, hechos[0]!.archived], ["Regalo", -650000, false]);
  assert.ok(!JSON.stringify(hechos[0]!.data).match(/Rosa|Reloj/), "ni el nombre ni la cosa");
  const comprada = page.locator(".idea").filter({ hasText: "Reloj de pared" });
  await comprada.getByText("Gasto anotado en Finanzas").waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/regalos-comprada-1280-claro.png`, fullPage: true });
  // deshacer: quita la compra y el movimiento
  await comprada.getByRole("button", { name: "Deshacer compra" }).click();
  await page.locator(".idea").filter({ hasText: "Reloj de pared" }).getByRole("button", { name: "Ya lo compré" }).waitFor();
  assert.deepEqual((await movimientos("Regalo")).map((m) => m.archived), [true], "el movimiento queda deshecho");
  assert.ok(caro && fin);

  // a medias: Finanzas anota y falla ligar el gasto; al reintentar no se duplica y queda ligado
  await idea(page, p.id, "Cartera", "300");
  await page.reload();
  let fallar = true;
  await page.route("**/api/v1/acciones/nucleo.ligar_gasto_de_regalo", (ruta) => (fallar ? (fallar = false, ruta.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "interno", mensaje: "falló al ligar" }) })) : ruta.continue()));
  const cartera = page.locator(".idea").filter({ hasText: "Cartera" });
  await cartera.getByRole("button", { name: "Ya lo compré" }).click();
  await page.getByRole("dialog", { name: "Ya lo compré" }).getByRole("button", { name: "Ya lo compré" }).click();
  const gasto2 = page.getByRole("dialog", { name: /Anotar el gasto en Finanzas/ });
  await gasto2.getByLabel("Cuenta").selectOption({ label: "Efectivo" });
  await gasto2.getByRole("button", { name: "Anotar gasto" }).click();
  await gasto2.getByRole("alert").waitFor();
  assert.equal((await movimientos("Regalo")).filter((m) => !m.archived).length, 1, "Finanzas ya lo anotó");
  await gasto2.getByRole("button", { name: "Anotar gasto" }).click();
  await page.locator(".aviso.ver").getByText(/ya estaba anotado/).waitFor();
  assert.equal((await movimientos("Regalo")).filter((m) => !m.archived).length, 1, "no se duplicó");
  await page.locator(".idea").filter({ hasText: "Cartera" }).getByText("Gasto anotado en Finanzas").waitFor();
  await contexto.close();
});

test("sin Finanzas, «Ya lo compré» solo marca la compra", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const { area } = await nueva(page, "regsinfin");
  const antes = (await movimientos("Regalo")).length;
  const p = await persona(page, { nombre: "Rosa", fechas: [{ tipo: "cumple", mes: 1, dia: 6 }], anotar_gasto: true });
  await idea(page, p.id, "Cartera", "300");
  await page.goto(`/a/${area}/regalar/${p.id}`);
  await page.locator(".idea").filter({ hasText: "Cartera" }).getByRole("button", { name: "Ya lo compré" }).click();
  const d = page.getByRole("dialog", { name: "Ya lo compré" });
  assert.equal(await d.getByText(/Después te ofrece anotar el gasto/).count(), 0, "no ofrece lo que no puede hacer");
  await d.getByRole("button", { name: "Ya lo compré" }).click();
  await page.getByRole("heading", { name: /Compradas, por dar/ }).waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.equal((await movimientos("Regalo")).length, antes, "no se anotó nada en ninguna parte");
  await contexto.close();
});

test("la ruta de los avisos lleva a la persona, y la foto de una persona se sube y se ve", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const { area } = await nueva(page, "regfoto");
  const p = await persona(page, { nombre: "Elena", fechas: [{ tipo: "cumple", mes: 1, dia: 6 }] });
  await page.goto(`/regalos/${p.id}`);
  await page.waitForURL(`**/a/${area}/regalar/${p.id}`);
  await page.getByRole("heading", { name: "Elena", level: 1 }).waitFor();
  assert.equal(await page.locator(".persona-hero .per img").count(), 0, "sin foto, su inicial");
  await page.getByRole("button", { name: "Cambiar datos" }).click();
  const d = page.getByRole("dialog", { name: "Cambiar datos" });
  await d.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: PNG });
  await d.getByRole("img", { name: /Foto nueva de Elena/ }).waitFor();
  await d.getByRole("button", { name: "Guardar cambios" }).click();
  await page.locator(".persona-hero .per img").waitFor({ state: "attached" });
  const r = await page.evaluate(async (id) => (await fetch(`/api/regalo-foto/${id}`)).status, p.id);
  assert.equal(r, 200);
  // y quitarla
  await page.getByRole("button", { name: "Cambiar datos" }).click();
  await page.getByRole("dialog", { name: "Cambiar datos" }).getByRole("button", { name: "Quitar foto" }).click();
  await page.getByRole("dialog", { name: "Cambiar datos" }).getByRole("button", { name: "Guardar cambios" }).click();
  await page.locator(".persona-hero .per img").waitFor({ state: "detached" });
  await contexto.close();
});
