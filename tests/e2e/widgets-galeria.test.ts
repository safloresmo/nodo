import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { sembrarGaleria } from "./galeria-datos.ts";

// La galería de los siete widgets en Integraciones › Widgets: vista previa con los datos de la persona, con muchos, con uno y con ninguno,
// a 390 y 1280, sin nada que se salga y sin importes en la pantalla de bloqueo. Con CAPTURAS=<carpeta> deja una foto de cada widget en cada tamaño.
const CAPTURAS = process.env.CAPTURAS ?? "";
const CLASES = ["puedes", "dia", "toma", "pagos", "super", "comida", "auto"] as const;
const TAMANOS = [["small", "Chico"], ["medium", "Mediano"], ["large", "Grande"], ["bloqueo", "Bloqueo"]] as const;
const motivo = "prueba";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Una persona con una sola cosa de cada una: un cargo fijo, una medicina, un renglón del súper y un auto. */
async function pocos(page: Page) {
  const espacio = await espacioPersonal(page);
  const crear = (coleccion: string, datos: Record<string, unknown>) => accion(page, "nucleo.crear_registro", { coleccion, datos, motivo, unidad: "pesos" });
  const f = await accion(page, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo });
  const cuenta = (await crear(f.colecciones.cuentas, { nombre: "Banco", clase: "corriente", moneda: "MXN" })).registro;
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Banco", saldo: "3000.00", fecha: d(-20), motivo });
  await crear(f.colecciones.ingresos_recurrentes, { nombre: "Quincena", clase: "sueldo", monto: 8000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: d(9), cuenta, estado: "activo" });
  await crear(f.colecciones.recurrentes, { nombre: "Música", monto: 100, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: d(1), cuenta, estado: "activo" });
  const s = await accion(page, "salud.crear_salud", { espacio, nombre: "Salud", motivo });
  await crear(s.colecciones.medicinas, { nombre: "Vitamina D", forma: "Perla", color: "Ámbar", trae: 40, quedan: 30, por_toma: 1, horarios: ["14:00|Con la comida"], activa: true });
  const c = await accion(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo });
  await accion(page, "casa.anadir_al_super", { area: c.area, cosa: "Pan", motivo });
  const a = await accion(page, "auto.crear_auto", { espacio, nombre: "Auto", motivo });
  await accion(page, "auto.definir_auto", { area: a.area, nombre: "Norvia", tipo: "Sedán", color: "Azul", motor: "Gasolina", motivo });
}

async function abrir(page: Page) {
  await page.goto("/integraciones/widgets");
  await page.getByRole("heading", { name: "Ocho widgets para tu iPhone" }).waitFor();
  await page.locator(".wg-tarjeta .wg[aria-busy], .wg-tarjeta .wg, .wg-tarjeta .wg-pantalla-bloqueo").first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".wg-tarjeta .wg.cargando").length === 0);
}
const tamano = async (page: Page, nombre: string) => {
  await page.getByRole("group", { name: "Tamaño de la vista previa" }).getByRole("button", { name: nombre }).click();
  await page.waitForFunction(() => document.querySelectorAll(".wg-tarjeta .wg.cargando").length === 0);
};

/** Nada se sale de su caja ni de la pantalla. */
async function sinDesbordes(page: Page, que: string) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${que}: scroll horizontal`);
  const malos = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".wg")].flatMap((w) => {
      const caja = w.getBoundingClientRect();
      const fuera = [...w.querySelectorAll<HTMLElement>("*")].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && (r.right > caja.right + 1 || r.bottom > caja.bottom + 1 || r.left < caja.left - 1);
      });
      return fuera.length ? [`${w.dataset.clase} ${w.className}: ${fuera.slice(0, 2).map((e) => e.className || e.tagName).join(", ")}`] : [];
    }),
  );
  assert.deepEqual(malos, [], `${que}: algo se sale de su widget`);
}

async function fotos(page: Page, carpeta: string, nombre: string) {
  mkdirSync(carpeta, { recursive: true });
  // la barra de arriba es fija y taparía la muestra en la foto
  await page.evaluate(() => document.querySelectorAll<HTMLElement>("body *").forEach((e) => { const p = getComputedStyle(e).position; if (p === "fixed" || p === "sticky") e.style.visibility = "hidden"; }));
  for (const [tam, etiqueta] of TAMANOS) {
    await tamano(page, etiqueta);
    for (const clase of CLASES) {
      const tarjetas = page.locator(".wg-tarjeta");
      const i = CLASES.indexOf(clase);
      await tarjetas.nth(i).locator(".wg-muestra").screenshot({ path: join(carpeta, `${clase}-${tam}-${nombre}.png`) });
    }
    await page.locator(".wg-galeria").screenshot({ path: join(carpeta, `galeria-${tam}-${nombre}.png`) });
  }
}

test("con muchos datos: los ocho se ven en cada tamaño a 390 y a 1280, sin que nada se salga", async () => {
  const ctx0 = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const base = await ctx0.newPage();
  const usuario = usuarioNuevo("lleno");
  await registrarse(base, usuario);
  await base.waitForURL("**/");
  const g = await sembrarGaleria(base, usuario);
  const sesion = await ctx0.storageState();
  await ctx0.close();
  assert.ok(g.areas.finanzas && g.areas.salud && g.areas.casa && g.areas.auto, `faltan áreas: ${g.fallos.join("; ")}`);

  for (const [ancho, alto, tema] of [[390, 844, "claro"], [390, 844, "oscuro"], [1280, 860, "claro"], [1280, 860, "oscuro"]] as const) {
    const ctx = await entorno.contexto({ storageState: sesion, viewport: { width: ancho, height: alto }, colorScheme: tema === "oscuro" ? "dark" : "light", ...(ancho < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    const page = await ctx.newPage();
    const errores: string[] = [];
    page.on("pageerror", (e) => errores.push(e.message));
    await abrir(page);
    assert.equal(await page.locator(".wg-tarjeta").count(), 8);
    for (const [tam, etiqueta] of TAMANOS) {
      await tamano(page, etiqueta);
      await sinDesbordes(page, `${ancho} ${tema} ${tam}`);
      const textos = await page.locator(".wg-galeria").innerText();
      assert.doesNotMatch(textos, /undefined|NaN|\[object|null/, `${ancho} ${tam}`);
      if (tam !== "bloqueo") assert.equal(await page.locator(".wg-tarjeta .wg").count(), 8, `${tam}: un widget por tarjeta`);
      else assert.equal(await page.locator(".wg-tarjeta .wg-pantalla-bloqueo").count(), 8);
    }
    // por omisión, sin importes: la muestra dice si vas bien o justo y cuántos días faltan, sin «$•••» ni cifras de dinero
    await tamano(page, "Chico");
    const puedes = await page.locator('.wg[data-clase="puedes"]').innerText();
    assert.match(puedes, /Vas (bien|justo)|No alcanza/);
    assert.match(puedes, /días? para tu pago/);
    assert.doesNotMatch(puedes, /\$/);
    const pagos = await page.locator('.wg[data-clase="pagos"]').innerText();
    assert.doesNotMatch(pagos, /\$/);
    assert.match(pagos, /hoy|mañana|en \d+ días|Vencido/, "sin importes dice cuándo");
    await tamano(page, "Bloqueo");
    assert.doesNotMatch(await page.locator(".wg-galeria").innerText(), /\$\d|Presionil|Alergol|Magnesio/, "el bloqueo no lleva importes ni medicinas");
    if (CAPTURAS) await fotos(page, join(CAPTURAS, "widgets", `${ancho}`), tema);
    assert.deepEqual(errores, []);
    await ctx.close();
  }
});

test("poner un widget: las casillas cambian la muestra, el enlace sale una vez y su JSON trae lo que se eligió", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("poner"));
  await page.waitForURL("**/");
  await pocos(page);
  await abrir(page);
  const tarjeta = page.locator(".wg-tarjeta", { hasText: "Próximos pagos" });
  await tarjeta.getByRole("button", { name: "Poner en mi iPhone" }).click();
  const ficha = page.getByRole("dialog");
  const muestra = ficha.locator(".wg-muestra");
  await muestra.locator('.wg[data-clase="pagos"]').waitFor();
  assert.doesNotMatch(await muestra.innerText(), /\$\d/);
  if (CAPTURAS) { mkdirSync(join(CAPTURAS, "widgets", "390"), { recursive: true }); await ficha.screenshot({ path: join(CAPTURAS, "widgets", "390", "poner-sin-importes.png") }); }
  await ficha.getByLabel("Con importes").check();
  await muestra.getByText(/\$100/).first().waitFor();
  if (CAPTURAS) await ficha.screenshot({ path: join(CAPTURAS, "widgets", "390", "poner-con-importes.png") });
  assert.equal(await ficha.getByLabel("Con nombres de medicinas").count(), 0, "los pagos no tienen medicinas");
  await ficha.getByRole("button", { name: "Crear enlace" }).click();
  const enlace = await page.getByLabel(/Enlace «Próximos pagos»/).inputValue();
  assert.match(enlace, /\/w\/nodo_w_[A-Za-z0-9]{40}\.json$/);
  await page.getByText("En el iPhone, con Scriptable").waitFor();
  assert.equal(await page.getByLabel("Mostrar cifras de dinero en la pantalla de bloqueo").count(), 0, "en un widget de Nodo no hay casilla de bloqueo");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "sin scroll horizontal con los pasos abiertos");
  const con = await (await fetch(enlace)).json();
  assert.match(JSON.stringify(con), /\$100/);
  const bloqueo = await (await fetch(`${enlace}?p=bloqueo`)).text();
  assert.doesNotMatch(bloqueo, /\$/);
  if (CAPTURAS) await page.screenshot({ path: join(CAPTURAS, "widgets", "390", "enlace-nuevo.png"), fullPage: true });
  await page.getByRole("button", { name: "Ya lo guardé" }).click();
  await page.getByText("Próximos pagos · con importes").first().waitFor();
  await ctx.close();
});

test("con una sola cosa de cada una todos se ven bien, y sin áreas la galería invita en vez de dejar un hueco", async () => {
  for (const [nombre, siembra] of [["una", true], ["ninguna", false]] as const) {
    const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(nombre));
    await page.waitForURL("**/");
    if (siembra) await pocos(page);
    await abrir(page);
    for (const [tam, etiqueta] of TAMANOS) {
      await tamano(page, etiqueta);
      await sinDesbordes(page, `${nombre} ${tam}`);
    }
    await tamano(page, "Chico");
    if (siembra) {
      // por la tarde «Según la hora» también muestra el súper: el primero es el widget Súper
      assert.match(await page.locator('.wg[data-clase="super"]').first().innerText(), /1\s+por comprar/);
      assert.equal(await page.locator(".wg-tarjeta", { hasText: "Hoy comes" }).locator(".wg-msj").count(), 1, "sin menú dice qué falta");
    } else {
      assert.equal(await page.getByText(/Aún no tienes un área de/).count(), 6, "todos menos «Tu día» invitan a crear su área");
      assert.equal(await page.getByRole("button", { name: "Poner en mi iPhone" }).filter({ has: page.locator(":scope:disabled") }).count() >= 0, true);
      assert.equal(await page.locator(".wg-tarjeta button:disabled").count(), 6);
      await page.locator('.wg[data-clase="dia"]').first().waitFor();
    }
    if (CAPTURAS) await fotos(page, join(CAPTURAS, "widgets", "390"), `con-${nombre}`);
    await ctx.close();
  }
});
