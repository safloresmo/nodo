import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const COMPUTADORA = { viewport: { width: 1280, height: 900 } };
const carta = (page: Page, nombre: string) => page.getByRole("region", { name: `${nombre}, de un vistazo` });

async function captura(page: Page, nombre: string) {
  if (!CAPTURAS) return;
  mkdirSync(CAPTURAS, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${CAPTURAS}/${nombre}.png`, fullPage: true });
}

/** Los nombres de área que la persona ve como áreas: la barra en computadora, la hoja «Áreas» en el teléfono. */
async function comoAreas(page: Page, movil: boolean): Promise<string[]> {
  if (!movil) return page.getByRole("navigation", { name: "Áreas" }).locator(".areas-visibles a, .fila-mas a").evaluateAll((as) => as.map((a) => a.childNodes[0]?.textContent?.trim() ?? ""));
  await page.locator("nav.abajo").getByRole("button", { name: "Áreas" }).click();
  const hoja = page.getByRole("dialog", { name: "Áreas" });
  await hoja.waitFor();
  const nombres = await hoja.locator("ul a").evaluateAll((as) => as.map((a) => a.childNodes[0]?.textContent?.trim() ?? ""));
  await page.keyboard.press("Escape");
  await hoja.waitFor({ state: "hidden" });
  return nombres;
}

async function sembrar(page: Page, conFinanzas: boolean) {
  const espacio = await espacioPersonal(page);
  const crear = async (id: string, nombre: string) => (await accion<{ area: string; colecciones: Record<string, string> }>(page, id, { espacio, nombre, motivo: "prueba" }));
  const finanzas = conFinanzas ? await crear("finanzas.crear_finanzas", "Finanzas") : null;
  const impuestos = await crear("impuestos.crear_impuestos", "Impuestos");
  const casa = await crear("casa.crear_casa", "Casa");
  await accion(page, "impuestos.registrar_deduccion", { area: impuestos.area, concepto: "Consulta", monto: "1250.00", fecha: "2026-03-01", entra_al_tope: true, motivo: "deducción" });
  return { espacio, finanzas, impuestos, casa };
}

for (const [dispositivo, ajustes, movil] of [["390", TELEFONO, true], ["1280", COMPUTADORA, false]] as const) {
  for (const [tema, esquema] of [["claro", "light"], ["oscuro", "dark"]] as const) {
    test(`Impuestos vive dentro de Finanzas (${dispositivo}, ${tema})`, async () => {
      const contexto = await entorno.contexto({ ...ajustes, colorScheme: esquema });
      const page = await contexto.newPage();
      await registrarse(page, usuarioNuevo("imfin"));
      await page.getByRole("heading", { name: "Inicio" }).waitFor();
      const { finanzas, impuestos } = await sembrar(page, true);

      // Inicio: sin tarjeta de Impuestos; su renglón vive en la de Finanzas
      await page.goto("/");
      await carta(page, "Finanzas").waitFor();
      await carta(page, "Casa").waitFor();
      const renglon = carta(page, "Finanzas").getByRole("link", { name: /Todavía sin estimado/ });
      await renglon.waitFor();
      assert.equal(await carta(page, "Impuestos").count(), 0);
      assert.equal(await renglon.getAttribute("href"), `/a/${impuestos.area}`);
      assert.deepEqual(await comoAreas(page, movil), ["Finanzas", "Casa"]);
      await captura(page, `inicio-${dispositivo}-${tema}`);

      // con «ocultar importes» el saldo se tapa y el enlace sigue
      await page.route("**/acciones/impuestos.resumen_impuestos", (r) =>
        r.fulfill({ contentType: "application/json", body: JSON.stringify({ ejercicio: 2026, ingresos: { gravado: "0.00" }, deducciones: { registradas: 1, aplicado: "0.00" }, estimado: { faltan: [], saldo: { impuesto: "9000.00", retenido: "10500.00", pagos: "0.00", neto: "-1500.00", sentido: "a_favor" } } }) }),
      );
      await page.evaluate(() => localStorage.setItem("nodo.oculto", "1"));
      await page.reload();
      const tapado = carta(page, "Finanzas").getByRole("link", { name: /Saldo a favor \(estimado\)/ });
      await tapado.waitFor();
      assert.ok(!/1,500/.test(await tapado.innerText()), "el saldo se ve con los importes ocultos");
      await page.evaluate(() => localStorage.removeItem("nodo.oculto"));
      await page.reload();
      await carta(page, "Finanzas").getByRole("link", { name: /Saldo a favor \(estimado\) \$1,500\.00/ }).waitFor();
      await captura(page, `inicio-saldo-${dispositivo}-${tema}`);
      await page.unroute("**/acciones/impuestos.resumen_impuestos");

      // la página: sigue en Finanzas, con su título y su menú («Impuestos» marcado), y las secciones de Impuestos en su propia fila
      await carta(page, "Finanzas").getByRole("link", { name: /Saldo a favor|Todavía sin estimado/ }).click();
      await page.waitForURL(`**/a/${impuestos.area}`);
      await page.getByRole("heading", { level: 1, name: "Finanzas" }).waitFor();
      const deFinanzas = page.getByRole("navigation", { name: "Tableros" });
      await deFinanzas.getByRole("link", { name: "Inversiones" }).waitFor();
      assert.equal(await deFinanzas.locator('[aria-current="page"]').innerText(), "Impuestos");
      const pestanas = page.getByRole("navigation", { name: "Impuestos" });
      assert.equal(await pestanas.locator('[aria-current="page"]').innerText(), "Este año");
      await pestanas.getByRole("link", { name: "Documentos" }).click();
      await page.waitForURL(`**/a/${impuestos.area}/*`);
      await page.getByRole("heading", { level: 1, name: "Finanzas" }).waitFor();
      assert.equal(await pestanas.locator('[aria-current="page"]').innerText(), "Documentos");
      await pestanas.getByRole("link", { name: "Este año" }).click();
      assert.equal(await page.locator(".marco").getAttribute("data-area"), "finanzas");
      await page.getByRole("region", { name: "Estimado de impuestos" }).waitFor();
      await page.getByRole("navigation", { name: "Tableros" }).waitFor();
      await page.locator("summary[aria-label='Más opciones del área']").click();
      await page.getByRole("button", { name: "Poner al día los tableros" }).waitFor();
      await page.getByRole("link", { name: "Notas", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      if (movil) {
        assert.equal(await page.locator("nav.abajo").getByRole("button", { name: "Áreas" }).getAttribute("aria-current"), "page");
        const cortos = await pestanas.locator("a").evaluateAll((as) => as.map((a) => Math.round(a.getBoundingClientRect().height)).filter((h) => h < 44));
        assert.deepEqual(cortos, [], "pestañas de menos de 44 px");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "la página se sale de la pantalla");
        const [arriba, abajo] = [(await deFinanzas.boundingBox())!, (await pestanas.boundingBox())!];
        assert.ok(abajo.y + abajo.height < 844 / 3, "los dos menús ocupan más de un tercio de la pantalla");
        assert.ok(arriba.height < 60 && abajo.height < 60, "cada menú cabe en una fila");
      } else {
        assert.equal(await page.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Finanzas" }).getAttribute("aria-current"), "page");
        assert.equal(await page.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Impuestos" }).count(), 0);
      }
      await captura(page, `pagina-${dispositivo}-${tema}`);

      // desde la portada de Finanzas hay una pestaña, junto a sus tableros
      await page.goto(`/a/${finanzas!.area}`);
      await page.getByRole("navigation", { name: "Tableros" }).getByRole("link", { name: "Impuestos" }).click();
      await page.waitForURL(`**/a/${impuestos.area}`);

      // otras páginas de Finanzas la llevan a Impuestos y el regreso va a Finanzas
      await page.goto(`/a/${finanzas!.area}/finanzas/proyecciones`);
      const menu = page.getByRole("navigation", { name: "Finanzas" });
      if (movil) assert.ok((await menu.boundingBox())!.height < 60, "el menú de Finanzas ocupa más de una fila");
      await captura(page, `menu-${dispositivo}-${tema}`);
      await menu.getByRole("link", { name: "Impuestos" }).click();
      await page.waitForURL(`**/a/${impuestos.area}`);
      // de Impuestos se sigue a cualquier otra pestaña de Finanzas, sin regresar antes
      await page.getByRole("navigation", { name: "Tableros" }).getByRole("link", { name: "Deudas" }).click();
      await page.waitForURL(`**/a/${finanzas!.area}/*`);

      // el buscador sigue encontrando «Impuestos»
      await page.keyboard.press("Control+k");
      const buscador = page.getByRole("dialog", { name: /Buscar/ });
      await buscador.getByRole("combobox").fill("Impuestos");
      await buscador.getByRole("option", { name: /Impuestos/ }).first().waitFor();
      await contexto.close();
    });
  }
}

test("el orden que se guarda al reordenar sigue incluyendo a Impuestos", async () => {
  const contexto = await entorno.contexto(COMPUTADORA);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("imorden"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { finanzas, impuestos, casa } = await sembrar(page, true);
  const guardado = async () => (await accion<{ areas: { area: string }[] }>(page, "nucleo.listar_areas", {})).areas.map((a) => a.area);
  const antes = await guardado();
  assert.equal(antes.length, 3);
  await page.goto("/");
  const barra = page.getByRole("navigation", { name: "Áreas" });
  await barra.getByRole("link", { name: "Finanzas" }).focus();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  let despues = antes;
  for (let i = 0; i < 40 && JSON.stringify(despues) === JSON.stringify(antes); i++) {
    await page.waitForTimeout(150);
    despues = await guardado();
  }
  assert.notDeepEqual(despues, antes, "el orden no se guardó");
  assert.deepEqual([...despues].sort(), [finanzas!.area, impuestos.area, casa.area].sort());
  assert.ok(await comoAreas(page, false).then((n) => !n.includes("Impuestos")));
  await contexto.close();
});

for (const [dispositivo, ajustes, movil] of [["390", TELEFONO, true], ["1280", COMPUTADORA, false]] as const) {
  test(`quien solo tiene Impuestos lo sigue viendo como área (${dispositivo})`, async () => {
    const ctxAna = await entorno.contexto(COMPUTADORA);
    const ana = await ctxAna.newPage();
    await registrarse(ana, usuarioNuevo("anaimp"));
    await ana.getByRole("heading", { name: "Inicio" }).waitFor();
    const { impuestos } = await sembrar(ana, true);

    const ctx = await entorno.contexto({ ...ajustes, colorScheme: "dark" });
    const beto = await ctx.newPage();
    const usuarioBeto = usuarioNuevo("betoimp");
    await registrarse(beto, usuarioBeto);
    await beto.getByRole("heading", { name: "Inicio" }).waitFor();
    await accion(ana, "nucleo.invitar_a_area", { usuario: usuarioBeto, area: impuestos.area, nivel: "leer", motivo: "prueba" });
    const { invitaciones } = await accion<{ invitaciones: { invitacion: string }[] }>(beto, "nucleo.mis_invitaciones", {});
    await accion(beto, "nucleo.responder_invitacion", { invitacion: invitaciones[0]!.invitacion, respuesta: "aceptar" });

    await beto.goto("/");
    await carta(beto, "Impuestos").getByText("1 registrada").waitFor();
    await carta(beto, "Impuestos").getByText("Todavía sin estimado").waitFor();
    assert.equal(await carta(beto, "Finanzas").count(), 0);
    assert.deepEqual(await comoAreas(beto, movil), ["Impuestos"]);
    await beto.goto(`/a/${impuestos.area}`);
    await beto.getByRole("heading", { level: 1, name: "Impuestos" }).waitFor();
    assert.equal(await beto.getByRole("navigation", { name: "Finanzas" }).count(), 0);
    assert.equal(await beto.locator(".marco").getAttribute("data-area"), null);
    await captura(beto, `solo-impuestos-${dispositivo}`);
    await ctx.close();
    await ctxAna.close();
  });
}

test("si la lectura de Impuestos falla, la tarjeta de Finanzas carga igual y deja el enlace", async () => {
  const contexto = await entorno.contexto(COMPUTADORA);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("imfalla"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { impuestos } = await sembrar(page, true);
  await page.route("**/acciones/impuestos.resumen_impuestos", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "interno", mensaje: "falló" }) }));
  await page.goto("/");
  const finanzas = carta(page, "Finanzas");
  await finanzas.getByText("Agrega una cuenta y registra tu primer movimiento.").waitFor();
  assert.equal(await finanzas.getByRole("link", { name: "Ver Impuestos" }).getAttribute("href"), `/a/${impuestos.area}`);
  assert.equal(await finanzas.getByText("No se pudo leer esta área ahora.").count(), 0);
  await contexto.close();
});
