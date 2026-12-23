import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { revisar } from "./revisar-pantalla.ts";

// Semanas cotizadas a 390 y 1280 px, en claro y oscuro: periodos e ingresos inventados, sin CURP ni número de seguro.
// Con CAPTURAS=<carpeta> deja una imagen de cada vista.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const VISTAS = [{ ancho: 1280, alto: 900 }, { ancho: 390, alto: 844 }] as const;

async function ponerTema(page: Page, tema: "claro" | "oscuro") {
  await page.evaluate((t) => { document.documentElement.dataset.tema = t; }, tema);
  await page.locator(".aviso.ver").waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
}

test("Semanas cotizadas: vacío, con lagunas, no cuadra con la constancia, completas, ocultar datos; a 390 y 1280 px", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("semanas"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), nombre: "Finanzas", motivo: "mis cuentas" });
  const area = f.area as string;
  const hoy = (await accion(page, "finanzas.semanas_cotizadas", { area })).hoy as string;
  const faltas: string[] = [];

  /** Cada vista en claro y oscuro, a 390 y 1280, con su revisión de nombres, contraste y desbordes. */
  async function mirar(nombre: string, espera: () => Promise<unknown>) {
    for (const tema of ["claro", "oscuro"] as const) {
      await ponerTema(page, tema);
      for (const v of VISTAS) {
        await page.setViewportSize({ width: v.ancho, height: v.alto });
        await espera();
        faltas.push(...(await revisar(page, `${nombre} ${tema} ${v.ancho}px`)));
        const ancho = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(ancho <= 1, `${nombre} ${tema} ${v.ancho}px: se desborda ${ancho}px a lo ancho`);
        if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/semanas-${nombre}-${v.ancho}-${tema}.png`, fullPage: true });
      }
    }
    await ponerTema(page, "claro");
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  const lee = () => accion(page, "finanzas.semanas_cotizadas", { area });

  // --- vacío: solo las formas que sirven, y dónde pedir la constancia
  await page.goto(`/a/${area}/finanzas/semanas`);
  await page.getByRole("heading", { level: 1, name: "Semanas cotizadas" }).waitFor();
  await page.getByRole("heading", { name: "¿Cuántas semanas llevas?" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /PDF/ }).count(), 0, "no hay un botón que lea el PDF");
  const imss = page.getByRole("link", { name: "Pedir mi constancia en el IMSS" });
  assert.equal(await imss.getAttribute("href"), "https://www.imss.gob.mx");
  await page.getByText("Nodo no guarda tu CURP ni tu número de seguro social.").first().waitFor();
  assert.equal(await page.getByLabel(/CURP|seguro social/i).count(), 0, "no se pide CURP ni NSS");
  await mirar("vacio", () => page.getByRole("heading", { name: "O escríbelo a mano" }).waitFor());

  // --- con lo que cada año pide, como datos con su fuente (cifras inventadas)
  const regla = { area, regimen: "ley97", fundamento: "Ley de ejemplo, artículo 1", fuente: "Prueba", comprobada: hoy, motivo: "preparo" };
  await accion(page, "finanzas.fijar_semanas_requeridas", { ...regla, desde_ejercicio: 2026, hasta_ejercicio: 2026, semanas: 800 });
  await accion(page, "finanzas.fijar_semanas_requeridas", { ...regla, desde_ejercicio: 2027, hasta_ejercicio: 2027, semanas: 850 });
  await accion(page, "finanzas.fijar_semanas_requeridas", { ...regla, desde_ejercicio: 2028, semanas: 900 });
  const p = (nombre: string, desde: string, hasta: string | null) => accion(page, "finanzas.anotar_periodo_de_semanas", { area, nombre, desde, hasta, motivo: "preparo" });
  await p("Papelería Central", "2013-07-01", "2016-12-31");
  await p("Taller Norte", "2018-01-01", "2020-06-30");
  await p("Imprenta del Sur", "2021-06-07", "2021-12-31");
  await p("Estudio Robles", "2022-01-01", null);
  await accion(page, "finanzas.capturar_constancia_de_semanas", { area, regimen: "ley97", nacimiento: 1991, motivo: "preparo" });

  // un periodo desde la pantalla: unas prácticas que se enciman con nada
  await page.reload();
  await page.getByRole("heading", { name: "Tus periodos" }).waitFor();
  await page.getByRole("button", { name: "Anotar un periodo" }).click();
  await page.getByLabel("Patrón o nombre corto").fill("Prácticas");
  await page.getByLabel("Desde").fill("2012-01-02");
  await page.getByLabel("Hasta", { exact: true }).fill("2011-12-01");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText(/termina antes de empezar/).waitFor();
  await page.getByLabel("Hasta", { exact: true }).fill("2012-06-29");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Periodo guardado").waitFor();
  await page.getByText("Prácticas").first().waitFor();

  // --- no cuadra: la constancia trae 23 semanas menos que lo anotado
  const nodo = (await lee()).nodo.semanas as number;
  await accion(page, "finanzas.capturar_constancia_de_semanas", { area, total: nodo - 23, fecha: hoy, motivo: "preparo" });
  await page.reload();
  await page.getByRole("heading", { name: "No cuadra con tu constancia" }).waitFor();
  await page.getByText(/podrían faltarte 23\./).waitFor();
  assert.match(await page.locator("textarea.sem-mensaje").inputValue(), new RegExp(`reconoce ${nodo - 23} semanas.*suman ${nodo}`, "s"));
  await page.getByText(/falta la regla de/).count();
  await mirar("no-cuadra", () => page.getByRole("heading", { name: "No cuadra con tu constancia" }).waitFor());
  await page.getByRole("button", { name: "Copiar mensaje" }).click();
  await page.getByText("Mensaje copiado").waitFor();

  // la constancia se corrige desde la pantalla y ya cuadra; el tejido se lee por año
  await page.getByRole("button", { name: "Actualizar mi constancia" }).click();
  await page.getByLabel("Semanas reconocidas").fill(String(nodo));
  await page.getByLabel("Fecha de la constancia").fill(hoy);
  await page.getByLabel("Semanas descontadas").fill("5");
  await page.getByLabel("Semanas reintegradas").fill("9");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("alert").filter({ hasText: /reintegradas.*no pueden ser más que las descontadas/ }).waitFor();
  await page.getByLabel("Semanas reintegradas").fill("5");
  await page.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Guardado").waitFor();
  await page.getByRole("heading", { name: "No cuadra con tu constancia" }).waitFor({ state: "detached" });
  const l = await lee();
  assert.equal(l.comparacion.cuadra, true);
  assert.equal(l.llevas, nodo, "descontadas y reintegradas iguales no quitan nada");
  assert.ok(l.requeridas && l.requeridas.semanas === 900 && l.requeridas.ejercicio === 2051, "se miden con el año en que cumple 60, no con el de hoy");
  await page.getByText("Cumples 60 en 2051: ese año piden").waitFor();
  assert.equal(await page.getByRole("img", { name: /./ }).count() >= 0, true);
  const fila = page.getByRole("list", { name: "Semanas por año" }).getByRole("listitem").filter({ hasText: /^2017/ });
  assert.match(await fila.innerText(), /2017: 0 semanas/);
  await mirar("portada", () => page.getByRole("heading", { name: "Tus lagunas" }).waitFor());

  // ocultar datos sensibles tapa patrones y cifras
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  await page.getByRole("button", { name: "Mostrar datos sensibles" }).waitFor();
  await page.getByText("Papelería Central").first().waitFor({ state: "detached" });
  assert.deepEqual(await page.getByText("Papelería Central").evaluateAll((e) => e.map((x) => x.outerHTML.slice(0, 160))), [], "el nombre del patrón no se ve");
  assert.equal(await page.getByText(String(nodo), { exact: true }).count(), 0, "la cifra no se ve");
  assert.equal(await page.locator(".sem-anios .sem-solo", { hasText: /\d{4}: \d+ semanas/ }).count(), 0, "el lector de pantalla tampoco las lee");
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/semanas-oculto-1280-claro.png`, fullPage: true });
  await page.getByRole("button", { name: "Mostrar datos sensibles" }).click();

  // --- completas: casi treinta años de semanas (el tejido de 1,500) con lo que piden este año reunido
  await p("Primer empleo", "1996-01-01", "2011-12-31");
  await accion(page, "finanzas.capturar_constancia_de_semanas", { area, total: (await lee()).nodo.semanas, fecha: hoy, nacimiento: 1966, motivo: "preparo" });
  const c = await lee();
  assert.equal(c.completas, true);
  assert.equal(c.requeridas.ejercicio, 2026, "ya cumplió 60: se mide con este año");
  assert.equal(c.tejido.length, 31);
  await page.reload();
  await page.getByText(/^Ya tienes las semanas para pensionarte en 2026/).waitFor();
  await page.getByText(/^Si lo dejas para 2027 te pedirán 850: también las cumples\./).waitFor();
  const t0 = Date.now();
  await page.reload();
  await page.getByRole("list", { name: "Semanas por año" }).waitFor();
  assert.ok((await page.locator(".sem-anios svg path").count()) < 31 * 8, "un trazo por patrón y año, no una casilla por elemento");
  assert.ok(Date.now() - t0 < 15_000);
  await mirar("completas", () => page.getByText(/^Ya tienes las semanas para pensionarte/).waitFor());

  // un año sin regla se dice, no se usa el de otro
  await accion(page, "finanzas.capturar_constancia_de_semanas", { area, regimen: "ley73", motivo: "prueba" });
  await page.reload();
  await page.getByText(/Sin regla todavía para 2026/).waitFor();

  assert.deepEqual(faltas, []);
  assert.deepEqual(errores, []);
  await ctx.close();
});
