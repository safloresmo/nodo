import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { fotoDePrueba } from "./fotos-de-prueba.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const VISTAS = [
  ["390", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ["1280", { viewport: { width: 1280, height: 800 } }],
] as const;
const sinDesborde = async (page: Page) => {
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(ancho[0]! <= ancho[1]!, `la página no se sale de la pantalla (${ancho})`);
};
async function persona(prefijo: string, opciones: object) {
  const contexto = await entorno.contexto(opciones);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo(prefijo));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "recetario.agregar_recetario", { espacio: await espacioPersonal(page) });
  return { contexto, page, area };
}
const chilaquiles = { nombre: "Chilaquiles verdes", tipo_comida: "comida", porciones: 4, minutos_coccion: 25, ingredientes: [{ cantidad: 500, unidad: "g", nombre: "Tortillas" }, { cantidad: 4, unidad: "pieza", nombre: "Huevos" }, { cantidad: 2, unidad: "pieza", nombre: "Chile serrano" }, { cantidad: 1, unidad: "rama", nombre: "Epazote" }], pasos: ["Hierve y licúa.", "Baña las tortillas."] };

for (const [ancho, vista] of VISTAS) {
  for (const esquema of ["light", "dark"] as const) {
    test(`costo de cocinar en la ficha y la lista (${ancho} px, ${esquema})`, async () => {
      const { contexto, page, area } = await persona(`costo${ancho}${esquema}`, { ...vista, colorScheme: esquema });
      const r = await accion<{ id: string }>(page, "recetario.subir_receta", chilaquiles);
      await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}`);
      const ficha = page.getByRole("article");
      await ficha.getByRole("heading", { name: "Lo que cuesta" }).waitFor();
      await ficha.getByText("Todavía no hay precios").waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/costo-sin-precios-${ancho}-${esquema}.png`, fullPage: true });

      // poner un precio desde la hoja: por kilo, para una receta en gramos
      await ficha.getByRole("button", { name: "Poner precio a «Tortillas»" }).click();
      const hoja = page.getByRole("dialog", { name: "Precio de tortillas" });
      await hoja.getByLabel("Cuánto cuesta").fill("24");
      await hoja.getByText("En esta receta").waitFor();
      await hoja.getByText("$12", { exact: true }).waitFor();
      await hoja.getByText("$3", { exact: true }).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/costo-precio-${ancho}-${esquema}.png` });
      await hoja.getByRole("button", { name: "Guardar precio" }).click();
      await ficha.getByText("$24 el kilo. Lo anotaste el", { exact: false }).waitFor();
      await ficha.getByText("al menos", { exact: false }).first().waitFor();
      await ficha.getByText(/Con 1 de 4 precios/).first().waitFor();
      await ficha.getByText(/Faltan el precio de huevos, chile serrano y epazote/).waitFor();

      // más porciones, más total
      await ficha.getByRole("button", { name: "Una porción más" }).click();
      await ficha.getByRole("button", { name: "Cambiar el precio de «Tortillas»: $15" }).waitFor();

      // una presentación que no es la de la receta: piezas contra kilo
      await accion(page, "recetario.poner_precio", { ingrediente: "chile serrano", precio: 50, por: "kilo" });
      await page.reload();
      await ficha.getByText("Tu precio no se puede pasar a lo que usa la receta").waitFor();
      await accion(page, "recetario.poner_precio", { ingrediente: "chile serrano", precio: 3, por: "pieza" });
      await accion(page, "recetario.poner_precio", { ingrediente: "huevos", precio: 48, por: "docena" });
      await page.reload();
      await ficha.getByText(/Faltan?  ?el precio de epazote/).waitFor();
      await ficha.getByRole("button", { name: "Poner precio a «Epazote»" }).click();
      const hojaEpazote = page.getByRole("dialog", { name: "Precio de epazote" });
      await hojaEpazote.getByLabel("Por").selectOption({ label: "Por rama" });
      // «No contarlo»: se excluye y se dice, y ya no falta nada
      await hojaEpazote.getByRole("button", { name: "No contarlo: ya lo tengo o es muy poco" }).click();
      await ficha.getByText("No se cuenta: ya lo tienes o es muy poco").waitFor();
      await ficha.getByText("Costo total").waitFor();
      await ficha.getByText(/No cuentas epazote/).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/costo-ficha-${ancho}-${esquema}.png`, fullPage: true });
      await sinDesborde(page);

      // ocultar datos tapa los montos
      await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
      assert.equal(await ficha.getByText(/\$\d/).count(), 0, "con los datos ocultos no queda ningún monto");
      await page.getByRole("button", { name: /Mostrar datos/ }).click();

      // la lista: costo en la tarjeta y el filtro solo cuenta las que tienen todos sus precios
      await page.goto(`${entorno.url}/a/${area}/recetario/recetas`);
      await page.getByText(/^\$\d+(\.\d\d)? por porción$/).first().waitFor();
      await page.getByRole("button", { name: "Hasta $25 por porción" }).click();
      await page.getByRole("link", { name: /Chilaquiles verdes/ }).first().waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/costo-lista-${ancho}-${esquema}.png`, fullPage: true });
      await accion(page, "recetario.no_contar", { receta: r.id, ingrediente: "epazote", contar: true });
      await page.reload();
      await page.getByRole("button", { name: "Hasta $25 por porción" }).click();
      await page.getByText("Ninguna receta cuesta hasta $25 por porción con tus precios").waitFor();
      await contexto.close();
    });
  }
}

test("los precios son de cada quien: otra persona ve la misma receta sin ninguno", async () => {
  const ana = await persona("costoana", VISTAS[0][1]);
  const receta = await accion<{ id: string }>(ana.page, "recetario.subir_receta", chilaquiles);
  await accion(ana.page, "recetario.poner_precio", { ingrediente: "tortillas", precio: 24, por: "kilo" });
  const beto = await persona("costobeto", VISTAS[0][1]);
  await beto.page.goto(`${entorno.url}/a/${beto.area}/recetario/receta/${receta.id}`);
  const ficha = beto.page.getByRole("article");
  await ficha.getByText("Todavía no hay precios").waitFor();
  assert.equal(await ficha.getByText(/\$\d/).count(), 0);
  await beto.page.goto(`${entorno.url}/a/${beto.area}/recetario/recetas`);
  await beto.page.getByText("Sin precios todavía").first().waitFor();
  await ana.contexto.close();
  await beto.contexto.close();
});

// la ficha y la lista como en la maqueta: foto o sin foto, corta o larga, de teléfono a pantalla grande
const ANCHOS = [[390, 844], [768, 1024], [1280, 800], [1840, 1000]] as const;
const larga = {
  nombre: "Pozole rojo de la casa con todo",
  tipo_comida: "comida",
  porciones: 8,
  minutos_preparacion: 40,
  minutos_coccion: 120,
  cocina: "mexicana",
  fuente_nombre: "Recetas de abuela",
  fuente_licencia: "CC BY 4.0",
  ingredientes: Array.from({ length: 15 }, (_, n) => ({ cantidad: n + 1, unidad: n % 3 === 0 ? "g" : n % 3 === 1 ? "pieza" : "taza", nombre: `Ingrediente número ${n + 1} con un nombre bastante largo` })),
  pasos: Array.from({ length: 12 }, (_, n) => `Paso ${n + 1}: mezcla, deja reposar y revisa que todo quede parejo antes de pasar al siguiente, sin prisa y con cuidado.`),
};
const corta = { nombre: "Agua de limón", tipo_comida: "bebida", ingredientes: [{ cantidad: 4, unidad: "pieza", nombre: "Limones" }, { nombre: "Azúcar" }], pasos: ["Exprime y mezcla."] };

test("la ficha y la lista llenan la pantalla como la maqueta, con y sin foto, corta y larga", async () => {
  for (const esquema of ["light", "dark"] as const) {
    for (const [w, h] of ANCHOS) {
      const { contexto, page, area } = await persona(`diseno${w}${esquema}`, { viewport: { width: w, height: h }, isMobile: w < 700, hasTouch: w < 700, colorScheme: esquema });
      const ids: Record<string, string> = {};
      for (const [clave, datos] of Object.entries({ larga, corta })) ids[clave] = (await accion<{ id: string }>(page, "recetario.subir_receta", datos)).id;
      const estado = await page.evaluate(async ([id, datos]) => (await fetch(`/api/receta/${id}/foto`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png" }, body: Uint8Array.from(atob(datos as string), (c) => c.charCodeAt(0)) })).status, [ids.larga!, fotoDePrueba([200, 110, 80], [40, 90, 130], 1200, 800).toString("base64")]);
      assert.equal(estado, 204);
      await accion(page, "recetario.poner_precio", { ingrediente: "ingrediente número 1 con un nombre bastante largo", precio: 30, por: "kilo" });
      for (const [clave, conFoto] of [["larga", true], ["corta", false]] as const) {
        await page.goto(`${entorno.url}/a/${area}/recetario/receta/${ids[clave]}`);
        const ficha = page.getByRole("article");
        await ficha.getByRole("heading", { level: 1 }).waitFor();
        await ficha.getByText("Lo que cuesta").waitFor();
        await sinDesborde(page);
        const caja = async (sel: string) => (await ficha.locator(sel).first().boundingBox())!;
        const art = (await ficha.boundingBox())!;
        if (w >= 1280) assert.ok(art.width > w * 0.8, `la ficha usa el ancho (${art.width} de ${w})`);
        const hero = await caja(".rec-hero");
        if (conFoto && w >= 900) {
          const foto = await caja(".rec-foto");
          const datos = await caja(".rec-hero-datos");
          assert.ok(foto.x < datos.x && Math.abs(foto.y - datos.y) < 30, "foto a la izquierda y datos a la derecha");
        }
        if (!conFoto) assert.ok(hero.height < (w >= 900 ? 560 : 640), `sin foto no queda un bloque enorme (${hero.height})`);
        if (w >= 900) {
          const [ing, cuesta] = [await caja(".rec-cuerpo > section"), await caja(".rec-pila > section")];
          assert.ok(cuesta.x > ing.x + ing.width - 2 && Math.abs(cuesta.y - ing.y) < 4, "dos columnas: ingredientes y, al lado, el costo");
        }
        // todos los botones de la ficha son de 44 px y entre los de precio sobran 8 px
        const botones = await ficha.locator(".rec-precio-accion, .rec-precio-boton").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => ({ y: r.y, h: r.height, w: r.width })));
        for (const b of botones) assert.ok(b.h >= 44 && b.w >= 44, `toque de 44 px (${b.w}×${b.h})`);
        for (let n = 1; n < botones.length; n++) assert.ok(botones[n]!.y - (botones[n - 1]!.y + botones[n - 1]!.h) >= 8, "8 px libres entre botones");
        if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/ficha-${clave}-${w}-${esquema}.png`, fullPage: true });
      }
      await page.goto(`${entorno.url}/a/${area}/recetario/recetas`);
      await page.getByRole("link", { name: /Agua de limón|Pozole/ }).first().waitFor();
      await sinDesborde(page);
      if (w >= 1280) {
        const cols = await page.locator(".rec-rejilla").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
        assert.ok(cols >= 4, `tarjetas en ${cols} columnas`);
      }
      const chips = await page.locator(".rec-chips-fila button").evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().y)));
      if (w >= 1280) assert.equal(new Set(chips).size, 1, "todos los filtros en una fila");
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/lista-${w}-${esquema}.png`, fullPage: true });
      await contexto.close();
    }
  }
});
