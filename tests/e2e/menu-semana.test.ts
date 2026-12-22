import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const ESCRITORIO = { viewport: { width: 1440, height: 900 } };
const en = (dias: number) => new Date(Date.now() + dias * 86_400_000).toLocaleDateString("sv");
const subir = (page: Page, nombre: string, ingredientes: { cantidad: number; unidad: string; nombre: string }[]) =>
  accion<{ id: string }>(page, "recetario.subir_receta", { nombre, tipo_comida: "comida", porciones: 4, ingredientes, pasos: ["Cocinar con calma."] });

/** Controles de menos de 44 px de alto en el menú y lo que se sale de la pantalla. */
const medidas = (page: Page) =>
  page.evaluate(() => ({
    chicos: [...document.querySelectorAll<HTMLElement>(".casa-menu .boton")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent),
    ancho: [document.documentElement.scrollWidth, window.innerWidth],
  }));

for (const [pantalla, opciones] of [["390", MOVIL], ["1440", ESCRITORIO]] as const) {
  for (const esquema of ["light", "dark"] as const) {
    test(`menú de la semana a ${pantalla} px (${esquema}): planear con recetas y texto libre, agregar al súper lo que falta y ponerlo desde la ficha`, async () => {
      const marca = `${pantalla}${esquema}`.replace(/\W/g, "");
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      await registrarse(page, usuarioNuevo(`menu${marca}`));
      await page.waitForURL("**/");
      const espacio = await espacioPersonal(page);
      const casa = await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "prueba" });
      const recetario = await accion<{ area: string }>(page, "recetario.agregar_recetario", { espacio });
      // ingredientes poco comunes: la base se comparte con las otras pruebas de este archivo
      const jackfruit = `jackfruit${marca}`;
      const chipotle = `chipotle adobado ${marca}`;
      const berros = `berros${marca}`;
      const tinga = await subir(page, `Tinga de ${jackfruit}`, [{ cantidad: 2, unidad: "taza", nombre: jackfruit }, { cantidad: 1, unidad: "pieza", nombre: chipotle }]);
      const crema = await subir(page, `Crema de ${berros}`, [{ cantidad: 3, unidad: "taza", nombre: berros }, { cantidad: 2, unidad: "pieza", nombre: chipotle }]);
      await accion(page, "casa.ajustar_despensa", { area: casa.area, producto: berros, cantidad: 2, minimo: 1, motivo: "prueba" });
      await accion(page, "casa.anadir_al_super", { area: casa.area, cosa: jackfruit, motivo: "prueba" });

      await page.goto(`/a/${casa.area}`);
      const menu = page.getByRole("region", { name: "Menú de la semana" });
      const aviso = page.locator(".aviso.ver");
      await menu.getByText("Nada planeado").first().waitFor();
      assert.equal(await menu.getByText("Nada planeado").count(), 7, "los siete días vacíos ocupan un renglón cada uno");
      const ver = menu.getByRole("button", { name: /^Ver (los 7|menos) días$/ });
      if (pantalla === "390") {
        // en teléfono solo hoy y mañana; el resto, tras «Ver los 7 días»
        assert.equal(await menu.getByText("Nada planeado").filter({ visible: true }).count(), 2);
        assert.equal(await ver.getAttribute("aria-expanded"), "false");
        assert.ok(((await ver.boundingBox())?.height ?? 0) >= 43.5, "el botón mide 44 px");
        if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-vacio-plegado-${pantalla}-${esquema}.png`, fullPage: true });
        await ver.click();
        assert.equal(await ver.getAttribute("aria-expanded"), "true");
      } else assert.equal(await ver.isVisible(), false, "en escritorio no hay botón");
      assert.equal(await menu.getByText("Nada planeado").filter({ visible: true }).count(), 7);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-vacio-${pantalla}-${esquema}.png`, fullPage: true });

      // hoy: una receta del Recetario, buscada por su nombre
      await menu.getByRole("button", { name: "Agregar al menú: Hoy" }).click();
      const hoja = page.getByRole("dialog", { name: "Agregar al menú: Hoy" });
      await hoja.getByLabel("Qué se cocina").fill(`Tinga de ${jackfruit}`);
      await hoja.getByRole("list", { name: "Recetas que coinciden" }).getByRole("button", { name: `Tinga de ${jackfruit}` }).click();
      assert.equal(await hoja.getByLabel("Porciones (opcional)").inputValue(), "4");
      await hoja.getByLabel("Porciones (opcional)").fill("6");
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-agregar-${pantalla}-${esquema}.png` });
      await hoja.getByRole("button", { name: "Agregar al menú", exact: true }).click();
      await aviso.getByText(`«Tinga de ${jackfruit}» está en el menú`).waitFor();
      await menu.getByRole("link", { name: `Tinga de ${jackfruit}` }).waitFor();
      await menu.getByText("Comida · 6 porciones").waitFor();

      // mañana: otra receta; dentro de dos días: texto libre, de cena, sin receta
      await menu.getByRole("button", { name: "Agregar al menú: Mañana" }).click();
      const otra = page.getByRole("dialog", { name: "Agregar al menú: Mañana" });
      await otra.getByLabel("Qué se cocina").fill(`Crema de ${berros}`);
      await otra.getByRole("list", { name: "Recetas que coinciden" }).getByRole("button", { name: `Crema de ${berros}` }).click();
      await otra.getByRole("button", { name: "Agregar al menú", exact: true }).click();
      await menu.getByRole("link", { name: `Crema de ${berros}` }).waitFor();
      await menu.getByRole("button", { name: /^Agregar al menú: / }).nth(2).click();
      const libre = page.getByRole("dialog", { name: /^Agregar al menú: / });
      await libre.getByLabel("Qué se cocina").fill("Sobras");
      await libre.getByLabel("Momento").selectOption("cena");
      await libre.getByRole("button", { name: "Agregar al menú", exact: true }).click();
      await menu.getByText("Sobras").waitFor();
      await menu.getByText("Cena").waitFor();
      assert.equal(await menu.getByRole("link", { name: "Sobras" }).count(), 0, "el texto libre no es un enlace");
      assert.equal(await menu.getByText("Nada planeado").count(), 4);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-semana-${pantalla}-${esquema}.png`, fullPage: true });
      const medido = await medidas(page);
      if (pantalla === "390") assert.deepEqual(medido.chicos, [], "controles de 44 px");
      assert.ok(medido.ancho[0]! <= medido.ancho[1]!, `la página no se sale de la pantalla (${medido.ancho})`);

      // lo que quedó en el servidor
      const guardado = await accion<{ menu: { fecha: string; momento: string; nombre: string; receta: string | null; porciones: number | null }[]; menu_disponible: boolean }>(page, "casa.resumen_casa", { area: casa.area, campos: ["menu"] });
      assert.equal(guardado.menu_disponible, true);
      assert.deepEqual(guardado.menu.map((m) => [m.fecha, m.momento, m.nombre, m.receta, m.porciones]), [
        [en(0), "comida", `Tinga de ${jackfruit}`, tinga.id, 6],
        [en(1), "comida", `Crema de ${berros}`, crema.id, 4],
        [en(2), "cena", "Sobras", null, null],
      ]);

      // tocar una receta abre su ficha
      await menu.getByRole("link", { name: `Tinga de ${jackfruit}` }).click();
      await page.waitForURL(new RegExp(`/a/${recetario.area}/recetario/receta/${tinga.id}$`));
      await page.getByRole("heading", { name: `Tinga de ${jackfruit}` }).waitFor();
      await page.goBack();

      // lo que falta de toda la semana, junto y elegible
      await menu.getByRole("button", { name: "Agregar al súper lo que falta" }).click();
      const falta = page.getByRole("dialog", { name: "Lo que falta de la semana" });
      await falta.getByText("Revisa las cantidades si un ingrediente se repite.").waitFor();
      await falta.getByRole("heading", { name: `Tinga de ${jackfruit}` }).waitFor();
      await falta.getByRole("heading", { name: `Crema de ${berros}` }).waitFor();
      await falta.getByText("Ya está en tu lista").waitFor();
      await falta.getByText("Tienes en la despensa").waitFor();
      assert.equal(await falta.getByRole("checkbox", { name: new RegExp(jackfruit) }).isChecked(), false);
      assert.equal(await falta.getByRole("checkbox", { name: new RegExp(berros) }).isChecked(), false);
      assert.equal(await falta.getByRole("checkbox", { name: new RegExp(chipotle) }).first().isChecked(), true);
      await falta.getByRole("button", { name: "Agregar 2 al súper" }).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-al-super-${pantalla}-${esquema}.png` });
      await falta.getByRole("button", { name: "Agregar 2 al súper" }).click();
      // el chipotle va en las dos recetas: la segunda no lo repite
      await falta.getByText("Se agregaron 1 a tu lista del súper.").waitFor();
      await falta.getByRole("button", { name: "Listo" }).click();
      const lista = await accion<{ super: { pendientes: { cosa: string }[] } }>(page, "casa.resumen_casa", { area: casa.area, campos: ["super"] });
      assert.deepEqual(lista.super.pendientes.map((p) => p.cosa).sort(), [chipotle, jackfruit].sort());

      // quitar uno
      await menu.getByRole("button", { name: "Quitar del menú: Sobras" }).click();
      await aviso.getByText("«Sobras» salió del menú").waitFor();
      if (pantalla === "390") await ver.click(); // la página se recargó al volver de la ficha: vuelve plegado
      await menu.getByText("Nada planeado").nth(4).waitFor();

      // desde la ficha de una receta: otro día y otro momento
      await page.goto(`/a/${recetario.area}/recetario/receta/${crema.id}`);
      await page.getByRole("heading", { name: `Crema de ${berros}` }).waitFor();
      await page.getByRole("button", { name: "Poner en el menú" }).click();
      const ficha = page.getByRole("dialog", { name: "Poner en el menú" });
      await ficha.getByLabel("Día").selectOption(en(3));
      await ficha.getByLabel("Momento").selectOption("cena");
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-desde-ficha-${pantalla}-${esquema}.png` });
      await ficha.getByRole("button", { name: "Poner en el menú" }).click();
      await aviso.getByText(`«Crema de ${berros}» está en el menú`).waitFor();
      const despues = await accion<{ menu: { fecha: string; momento: string; nombre: string }[] }>(page, "casa.resumen_casa", { area: casa.area, campos: ["menu"] });
      assert.ok(despues.menu.some((m) => m.fecha === en(3) && m.momento === "cena" && m.nombre === `Crema de ${berros}`));
      await contexto.close();
    });
  }
}

test("una Casa que ya existía: avisa que falta el menú y «Activar menú» lo crea sin tocar lo demás", async () => {
  const contexto = await entorno.contexto({ ...MOVIL, colorScheme: "light" });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("menuvieja"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const casa = await accion<{ area: string }>(page, "nucleo.crear_area_desde_plantilla", { espacio, plantilla: "casa", nombre: "Casa", ejemplos: false, motivo: "prueba" });
  await accion(page, "casa.convertir_area", { area: casa.area, motivo: "prueba" });
  await accion(page, "casa.anadir_al_super", { area: casa.area, cosa: "guayaba de prueba", motivo: "prueba" });
  await page.goto(`/a/${casa.area}`);
  const menu = page.getByRole("region", { name: "Menú de la semana" });
  await menu.getByText("todavía no lo tiene").waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/menu-sin-coleccion.png`, fullPage: true });
  await menu.getByRole("button", { name: "Activar menú" }).click();
  await page.locator(".aviso.ver").getByText("Menú activado").waitFor();
  await menu.getByText("Nada planeado").first().waitFor();
  assert.equal(await menu.getByText("Nada planeado").count(), 7);
  assert.equal(await menu.getByText("Nada planeado").filter({ visible: true }).count(), 2);
  await menu.getByRole("button", { name: "Ver los 7 días" }).click();
  assert.equal(await menu.getByText("Nada planeado").filter({ visible: true }).count(), 7);
  const lista = await accion<{ super: { pendientes: { cosa: string }[] } }>(page, "casa.resumen_casa", { area: casa.area, campos: ["super"] });
  assert.deepEqual(lista.super.pendientes.map((p) => p.cosa), ["guayaba de prueba"]);
  await contexto.close();
});
