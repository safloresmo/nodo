import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const CAPTURAS = process.env.CAPTURAS ?? "";
const sinDesborde = async (page: Page) => {
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(ancho[0]! <= ancho[1]!, `la página no se sale de la pantalla (${ancho})`);
};
/** Pega texto en un campo como lo haría el teléfono. */
const pegar = (campo: Locator, texto: string) =>
  campo.evaluate((el, t) => {
    const dt = new DataTransfer();
    dt.setData("text", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, texto);
/** Una persona con el Recetario agregado; devuelve su página y el área. */
async function persona(prefijo: string, opciones: object = TELEFONO) {
  const contexto = await entorno.contexto(opciones);
  // lo nuevo ya visto: si no, a veces sale «Nodo se actualizó» (unos 90 px) sobre la lista y mueve todo lo medido
  await contexto.addInitScript(() => localStorage.setItem("nodo.novedades.vista", "100000"));
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo(prefijo));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "recetario.agregar_recetario", { espacio: await espacioPersonal(page) });
  return { contexto, page, area };
}
const subir = (page: Page, nombre: string, extra: object = {}) => accion<{ id: string }>(page, "recetario.subir_receta", { nombre, tipo_comida: "comida", ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "arroz" }], pasos: ["Cocer el arroz."], ...extra });

test("agregar el Recetario abre «Recetas» solo para ver; crear escribiendo, ver la ficha, escalar y guardar", async () => {
  const contexto = await entorno.contexto(TELEFONO);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("receta"));
  await page.waitForURL("**/");
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  const ficha = page.getByRole("dialog", { name: "Nueva área" });
  await ficha.getByRole("radio", { name: "Recetario (público)" }).check();
  await ficha.getByText("se verá como autor").waitFor();
  await ficha.getByRole("button", { name: "Agregar", exact: true }).click();
  await page.waitForURL(/\/a\/[^/]+\/recetario\/recetas$/);

  // «Recetas» es solo para ver: sin botón de crear, y tres pestañas con su dirección
  const tabs = page.getByRole("navigation", { name: "Recetario" });
  await tabs.getByRole("link", { name: "Crear" }).waitFor();
  assert.deepEqual(await tabs.getByRole("link").allInnerTexts(), ["Recetas", "Crear", "Mías"]);
  assert.equal(await page.getByRole("button", { name: /Subir receta|Crear/ }).count(), 0);
  await tabs.getByRole("link", { name: "Crear" }).click();
  await page.waitForURL(/\/recetario\/crear$/);

  // paso 1
  await page.getByLabel(/^Nombre/).fill("Arroz con pollo");
  await page.getByRole("button", { name: "Cena" }).click();
  await page.getByRole("button", { name: "Una porción más" }).click();
  await page.getByRole("button", { name: "45 min" }).click();
  await page.getByRole("button", { name: "Siguiente" }).click();
  // paso 2: se escribe y Enter lo añade, ya entendido
  const campo = page.getByLabel("Añadir un ingrediente");
  await campo.fill("2 tazas de arroz");
  await campo.press("Enter");
  await page.getByRole("button", { name: "Corregir o quitar: 2 tazas de arroz" }).waitFor();
  assert.equal(await campo.evaluate((e) => document.activeElement === e), true, "el foco queda listo para el siguiente");
  await campo.type("400g de pollo");
  await campo.press("Enter");
  await pegar(campo, "• 3 dientes de ajo\n- sal al gusto\n1/2 cebolla");
  await page.getByRole("button", { name: "Corregir o quitar: sal, al gusto" }).waitFor();
  await page.getByRole("button", { name: "Corregir o quitar: 1/2 cebolla" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Corregir o quitar/ }).count(), 5);
  // se corrige y se reordena
  await page.getByRole("button", { name: "Corregir o quitar: 400 g de pollo" }).click();
  await page.getByLabel("Corregir: 400 g de pollo").fill("500 g de pollo");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.getByRole("button", { name: "Bajar: 500 g de pollo" }).click();
  assert.equal(await page.getByRole("button", { name: /^Corregir o quitar/ }).first().innerText(), "2 tazas de arroz");
  await page.getByRole("button", { name: "Siguiente" }).click();
  // paso 3: pegar pasos con numeración
  await pegar(page.getByLabel("Añadir un paso"), "1. Dora el pollo.\n2) Agrega el arroz y 2 tazas de agua.\n- Tapa y cocina 20 minutos.");
  await page.getByRole("button", { name: "Corregir o quitar: Agrega el arroz y 2 tazas de agua." }).waitFor();
  await page.getByText("Así se verá").waitFor();
  await page.getByText("La receta la verá quien tenga el Recetario.").waitFor();
  // doble toque: una sola receta
  const publicar = page.getByRole("button", { name: "Publicar" });
  await publicar.dblclick();
  await page.waitForURL(/\/recetario\/receta\/[^/]+$/);

  const receta = page.getByRole("article");
  await receta.getByRole("heading", { name: "Arroz con pollo" }).waitFor();
  await receta.getByText("2 tazas de arroz", { exact: true }).waitFor();
  await receta.getByText("500 g de pollo", { exact: true }).waitFor();
  await receta.getByText("sal, al gusto", { exact: true }).waitFor();
  await receta.getByText("45 min", { exact: true }).waitFor();
  await receta.getByText("Cena", { exact: true }).waitFor();
  assert.equal(await receta.getByRole("button", { name: "Reportar" }).count(), 0);
  await receta.getByRole("button", { name: "Una porción más" }).click();
  await receta.getByText("2 1/2 tazas de arroz", { exact: true }).waitFor();
  await receta.getByRole("button", { name: "Guardar", exact: true }).click();
  await receta.getByRole("button", { name: "Guardada" }).waitFor();
  const mias = await accion<{ recetas: { nombre: string }[] }>(page, "recetario.buscar_recetas", { pestana: "mias", texto: "Arroz con pollo" });
  assert.equal(mias.recetas.length, 1, "doble toque no publica dos veces");
  await sinDesborde(page);
  await contexto.close();
});

test("las pestañas tienen dirección: atrás, recargar y la lista conserva su posición al volver de una ficha", async () => {
  const { contexto, page, area } = await persona("pestanas");
  for (let n = 0; n < 8; n++) await subir(page, `Receta de pestañas ${n}`, { tipo_comida: n % 2 ? "cena" : "comida" });
  await page.goto(`${entorno.url}/a/${area}`);
  await page.waitForURL(/\/recetario\/recetas$/);
  const tabs = page.getByRole("navigation", { name: "Recetario" });
  await tabs.getByRole("link", { name: "Mías" }).click();
  await page.waitForURL(/\/recetario\/mias$/);
  await page.goBack();
  await page.waitForURL(/\/recetario\/recetas$/);
  await page.reload();
  await page.getByRole("link", { name: /Receta de pestañas 3/ }).waitFor();
  assert.equal(await tabs.getByRole("link", { name: "Recetas" }).getAttribute("aria-current"), "page");

  // la posición: se baja, se abre una ficha y al volver la lista sigue ahí
  const tarjeta = page.getByRole("link", { name: /Receta de pestañas 0/ });
  await tarjeta.scrollIntoViewIfNeeded();
  const antes = await page.evaluate(() => scrollY);
  assert.ok(antes > 200, `la lista es larga (${antes})`);
  await tarjeta.click();
  await page.waitForURL(/\/recetario\/receta\/[^/]+$/);
  await page.getByRole("heading", { name: "Receta de pestañas 0" }).waitFor();
  await page.getByRole("button", { name: "Volver a las recetas" }).click();
  await page.waitForURL(/\/recetario\/recetas$/);
  await page.getByRole("link", { name: /Receta de pestañas 0/ }).waitFor();
  await page.waitForFunction((y) => Math.abs(scrollY - y) < 40, antes);
  await contexto.close();
});

test("«Recetas»: chips por tipo de comida, guardar desde la tarjeta sin abrirla, y «Mías» con guardadas y subidas", async () => {
  const { contexto, page, area } = await persona("chips");
  await subir(page, "Sopa de chips", { tipo_comida: "cena" });
  await subir(page, "Pastel de chips", { tipo_comida: "postre" });
  await page.goto(`${entorno.url}/a/${area}/recetario/recetas`);
  await page.getByRole("link", { name: /Sopa de chips/ }).waitFor();
  await page.getByRole("button", { name: "Postre", exact: true }).click();
  await page.getByRole("link", { name: /Sopa de chips/ }).waitFor({ state: "detached" });
  await page.getByRole("link", { name: /Pastel de chips/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Postre", exact: true }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "Todas", exact: true }).click();
  await page.getByRole("button", { name: "Guardar «Sopa de chips»" }).click();
  await page.getByRole("button", { name: "Quitar «Sopa de chips» de guardadas" }).waitFor();
  assert.match(page.url(), /\/recetario\/recetas$/, "guardar no abre la ficha");

  await page.getByRole("navigation", { name: "Recetario" }).getByRole("link", { name: "Mías" }).click();
  const guardadas = page.getByRole("region", { name: "Guardadas" });
  await guardadas.getByRole("link", { name: /Sopa de chips/ }).waitFor();
  const subidas = page.getByRole("region", { name: "Subidas por mí" });
  await subidas.getByRole("link", { name: /Pastel de chips/ }).waitFor();
  await contexto.close();

  const nueva = await persona("vacia");
  await nueva.page.goto(`${entorno.url}/a/${nueva.area}/recetario/mias`);
  await nueva.page.getByText("Todavía no guardas ninguna receta.").waitFor();
  await nueva.page.getByRole("link", { name: "Crear una receta" }).click();
  await nueva.page.waitForURL(/\/recetario\/crear$/);
  await nueva.contexto.close();
});

test("el borrador sobrevive a recargar, no guarda la foto, ofrece seguir o empezar de nuevo y se borra al publicar", async () => {
  const { contexto, page, area } = await persona("borrador");
  await page.goto(`${entorno.url}/a/${area}/recetario/crear`);
  await page.getByLabel(/^Nombre/).fill("Receta a medias");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByLabel("Añadir un ingrediente").fill("2 huevos");
  await page.getByLabel("Añadir un ingrediente").press("Enter");
  await page.getByRole("button", { name: "Corregir o quitar: 2 huevos" }).waitFor();
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByText("Tienes una receta a medias").waitFor();
  await page.getByText("La foto no se guarda en el borrador").waitFor();
  await page.getByRole("button", { name: "Seguir con tu borrador" }).click();
  // vuelve al paso donde se quedó
  await page.getByRole("button", { name: "Corregir o quitar: 2 huevos" }).waitFor();
  await page.getByRole("button", { name: "Lo básico" }).click();
  assert.equal(await page.getByLabel(/^Nombre/).inputValue(), "Receta a medias");
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByRole("button", { name: "Empezar de nuevo" }).click();
  assert.equal(await page.getByLabel(/^Nombre/).inputValue(), "");
  await page.getByLabel(/^Nombre/).fill("Receta publicada");
  await page.getByRole("button", { name: "Siguiente" }).click();
  // lo que quedó escrito sin pulsar «Añadir» también cuenta, al seguir y al publicar
  await page.getByLabel("Añadir un ingrediente").fill("sal");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByLabel("Añadir un paso").fill("Mezclar.");
  await page.getByRole("button", { name: "Publicar" }).click();
  await page.waitForURL(/\/recetario\/receta\//);
  await page.getByText("Mezclar.").waitFor();
  await page.getByText("sal", { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("nodo.recetario.borrador.")).length), 0, "publicar borra el borrador");
  await contexto.close();
});

test("errores junto al dato y de vuelta a su paso; lo que no cabe avisa", async () => {
  const { contexto, page, area } = await persona("errores");
  await page.goto(`${entorno.url}/a/${area}/recetario/crear`);
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByText("Escribe el nombre de la receta.").waitFor();
  await page.getByLabel(/^Nombre/).fill("Receta con errores");
  await page.getByRole("button", { name: "Siguiente" }).click();
  const campo = page.getByLabel("Añadir un ingrediente");
  await pegar(campo, Array.from({ length: 61 }, (_, n) => `${n + 1} g de x${n}`).join("\n"));
  await page.getByText(/Caben 60 y ya hay 0: este texto trae 61/).waitFor();
  assert.equal(await page.getByRole("button", { name: /^Corregir o quitar/ }).count(), 0, "no se cortó en silencio");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByText("Añade al menos un ingrediente.").waitFor();
  await page.getByRole("button", { name: "Pasos", exact: false }).last().click();
  await page.getByRole("button", { name: "Publicar" }).click();
  await page.getByText("Añade al menos un ingrediente.").waitFor();
  assert.equal(await page.getByRole("heading", { name: /^Ingredientes/ }).count(), 1, "lleva al paso del error");
  await contexto.close();
});

test("pegar una receta completa se separa en el dispositivo y nunca publica sola", async () => {
  const { contexto, page, area } = await persona("pegada");
  const peticiones: string[] = [];
  page.on("request", (r) => r.method() === "POST" && peticiones.push(r.url()));
  await page.goto(`${entorno.url}/a/${area}/recetario/crear`);
  await page.getByRole("button", { name: "Pegar una receta completa" }).click();
  const dlg = page.getByRole("dialog", { name: "Pegar una receta completa" });
  await dlg.getByLabel("Texto de la receta").fill("Sopa de fideo pegada\nRinde: 6 porciones\nTiempo de cocción: 30 min\n\nIngredientes\n1 paquete de fideo\n2 jitomates\nsal al gusto\n\nPreparación\n1. Licúa los jitomates.\n2. Fríe el fideo.\n3. Agrega el caldo y cocina 10 minutos.");
  const antes = peticiones.length;
  await dlg.getByRole("button", { name: "Separar la receta" }).click();
  await dlg.getByText(/3 ingredientes y 3 pasos, 6 porciones/).waitFor();
  assert.equal(peticiones.length, antes, "no se manda a ningún servicio");
  await dlg.getByRole("button", { name: "Revisar en los pasos" }).click();
  assert.equal(await page.getByLabel(/^Nombre/).inputValue(), "Sopa de fideo pegada");
  await page.getByRole("button", { name: "30 min" }).waitFor();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Corregir o quitar: 1 paquete de fideo" }).waitFor();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Corregir o quitar: Fríe el fideo." }).waitFor();
  assert.equal((await accion<{ recetas: unknown[] }>(page, "recetario.buscar_recetas", { pestana: "mias" })).recetas.length, 0, "no publicó");
  await page.getByRole("button", { name: "Pegar una receta completa" }).click();
  await page.getByRole("dialog").getByLabel("Texto de la receta").fill("Solo un título");
  await page.getByRole("button", { name: "Separar la receta" }).click();
  await page.getByText(/Falta los ingredientes, los pasos/).waitFor();
  await contexto.close();
});

test("editar carga todo y no pierde lo que no se toca; Editar y Archivar solo de quien la subió, en ⋯", async () => {
  const { contexto, page, area } = await persona("editar");
  const r = await subir(page, "Receta por editar", { cocina: "mexicana", dificultad: "media", etiquetas: ["rápida", "casera"], minutos_preparacion: 10, minutos_coccion: 25, porciones: 6, fuente_nombre: "Mi abuela", fuente_licencia: "CC0", ingredientes: [{ cantidad: 4, unidad: "pieza", nombre: "tortilla" }, { nombre: "sal" }], pasos: ["Uno.", "Dos."] });
  const ajena = await subir(page, "Receta ajena");
  await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}`);
  await page.getByRole("heading", { name: "Receta por editar" }).waitFor();
  await page.getByText("35 min", { exact: true }).waitFor();
  await page.getByText("Comida · mexicana", { exact: true }).waitFor();
  await page.getByLabel("Más acciones de la receta").click();
  await page.getByRole("link", { name: "Editar" }).click();
  await page.waitForURL(/\/editar$/);
  await page.getByLabel(/^Nombre/).fill("Receta editada");
  await page.getByRole("button", { name: "Pasos", exact: false }).last().click();
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await page.waitForURL(/\/recetario\/receta\/[^/]+$/);
  const v = await accion<any>(page, "recetario.ver_receta", { receta: r.id });
  assert.equal(v.nombre, "Receta editada");
  assert.deepEqual([v.minutos_preparacion, v.minutos_coccion, v.porciones, v.dificultad, v.cocina, v.etiquetas, v.fuente_nombre, v.fuente_licencia], [10, 25, 6, "media", "mexicana", ["rápida", "casera"], "Mi abuela", "CC0"]);
  assert.deepEqual(v.ingredientes.map((i: any) => [i.cantidad, i.unidad, i.nombre]), [[4, "pieza", "tortilla"], [null, null, "sal"]], "la unidad guardada no cambia si no se toca");
  assert.deepEqual(v.pasos, ["Uno.", "Dos."]);
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByLabel("Más acciones de la receta").click();
  await page.getByRole("button", { name: "Archivar" }).click();
  await page.getByRole("button", { name: "Archivar receta" }).click();
  await page.waitForURL(/\/recetario\/recetas$/);
  await contexto.close();

  // otra persona: ni Editar ni Archivar, solo Reportar
  const otra = await persona("ajena");
  await otra.page.goto(`${entorno.url}/a/${otra.area}/recetario/receta/${ajena.id}`);
  await otra.page.getByRole("heading", { name: "Receta ajena" }).waitFor();
  await otra.page.getByLabel("Más acciones de la receta").click();
  await otra.page.getByRole("button", { name: "Reportar" }).waitFor();
  assert.equal(await otra.page.getByRole("link", { name: "Editar" }).count() + (await otra.page.getByRole("button", { name: "Archivar" }).count()), 0);
  await otra.contexto.close();
});

test("Agregar al súper: ¿Qué te falta?, con lista y despensa de Casa, sin duplicar, y sin Casa explica qué hacer", async () => {
  const { contexto, page, area } = await persona("super");
  const espacio = await espacioPersonal(page);
  const casa = await accion<{ area: string }>(page, "nucleo.crear_area_desde_plantilla", { espacio, plantilla: "casa", nombre: "Casa", ejemplos: false, motivo: "prueba" });
  await accion(page, "casa.convertir_area", { area: casa.area, motivo: "prueba" });
  await accion(page, "casa.ajustar_despensa", { area: casa.area, producto: "arroz", cantidad: 3, minimo: 1, motivo: "prueba" });
  await accion(page, "casa.anadir_al_super", { area: casa.area, cosa: "ajo", motivo: "prueba" });
  const r = await subir(page, "Receta del súper", { ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "arroz" }, { cantidad: 3, unidad: "diente", nombre: "ajo" }, { cantidad: 400, unidad: "g", nombre: "papa" }, { cantidad: 4, unidad: "pieza", nombre: "tortilla" }, { nombre: "ajo en polvo" }] });
  await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}`);
  await page.getByRole("heading", { name: "Receta del súper" }).waitFor();
  // las casillas de la ficha son solo para tachar
  await page.getByText("Las casillas son para ir tachando mientras cocinas.").waitFor();
  await page.getByRole("button", { name: "Agregar al súper" }).click();
  const dlg = page.getByRole("dialog", { name: "¿Qué te falta?" });
  await dlg.getByText("Ya está en tu lista").waitFor();
  await dlg.getByText("Tienes en la despensa").waitFor();
  assert.equal(await dlg.getByRole("checkbox", { name: /2 tazas de arroz/ }).isChecked(), false);
  assert.equal(await dlg.getByRole("checkbox", { name: /3 dientes de ajo/ }).isChecked(), false);
  assert.equal(await dlg.getByRole("checkbox", { name: /ajo en polvo/ }).isChecked(), true, "«ajo en polvo» no se confunde con «ajo»");
  await dlg.getByRole("button", { name: "Agregar 3 al súper" }).waitFor();
  if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/al-super.png` });
  await dlg.getByRole("checkbox", { name: /400 g de papa/ }).uncheck();
  await dlg.getByRole("button", { name: "Agregar 2 al súper" }).click();
  await dlg.getByText("Se agregaron 2 a tu lista del súper.").waitFor();
  await dlg.getByRole("link", { name: "Ver lista" }).click();
  await page.waitForURL(new RegExp(`/a/${casa.area}$`));
  const lista = page.locator(".casa-super");
  await lista.getByText("tortilla", { exact: true }).waitFor();
  await lista.getByText(/Para «Receta del súper»/).first().waitFor();
  assert.equal(await lista.getByText("papa", { exact: true }).count(), 0, "lo desmarcado no se agregó");

  // repetir no duplica
  await page.goBack();
  await page.getByRole("button", { name: "Agregar al súper" }).click();
  await dlg.getByRole("button", { name: "Marcar todo" }).click();
  await dlg.getByRole("button", { name: "Agregar 5 al súper" }).click();
  await dlg.getByText(/Se agregaron 2 a tu lista del súper/).waitFor();
  const n = await accion<{ super: { pendientes: { cosa: string }[] } }>(page, "casa.resumen_casa", { area: casa.area, campos: ["super"] });
  assert.deepEqual(n.super.pendientes.map((p) => p.cosa).sort(), ["ajo", "ajo en polvo", "arroz", "papa", "tortilla"]);
  await dlg.getByRole("button", { name: "Listo" }).click();
  await contexto.close();

  // sin Casa: el botón sigue ahí y explica
  const sin = await persona("sincasa");
  const x = await subir(sin.page, "Receta sin casa");
  await sin.page.goto(`${entorno.url}/a/${sin.area}/recetario/receta/${x.id}`);
  await sin.page.getByRole("button", { name: "Agregar al súper" }).click();
  const aviso = sin.page.getByRole("dialog", { name: "Falta tu lista del súper" });
  await aviso.getByText("todavía no tienes una").waitFor();
  await aviso.getByRole("button", { name: "Crear mi Casa" }).waitFor();
  await sin.contexto.close();
});

test("Cocinar: un paso a la vez, a pantalla completa, con ingredientes, Escape y atrás", async () => {
  const { contexto, page, area } = await persona("cocinar");
  await page.addInitScript(() => {
    (window as any).__candados = 0;
    Object.defineProperty(navigator, "wakeLock", { value: { request: async () => ((window as any).__candados++, { release: async () => {} }) }, configurable: true });
  });
  const r = await subir(page, "Receta para cocinar", { pasos: ["Primero esto.", "Luego aquello.", "Al final, sirve."] });
  await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}`);
  await page.getByRole("link", { name: "Cocinar", exact: true }).click();
  await page.waitForURL(/\/cocinar$/);
  const dlg = page.getByRole("dialog", { name: "Cocinar: Receta para cocinar" });
  await dlg.getByText("Paso 1 de 3").waitFor();
  await dlg.getByText("Primero esto.").waitFor();
  assert.ok((await dlg.boundingBox())!.height >= 800, "a pantalla completa");
  assert.ok((await page.evaluate(() => (window as any).__candados)) >= 1, "pidió mantener la pantalla encendida");
  assert.equal(await dlg.getByRole("button", { name: "Anterior" }).isDisabled(), true);
  await dlg.getByRole("button", { name: "Siguiente" }).click();
  await dlg.getByText("Paso 2 de 3").waitFor();
  await dlg.getByRole("button", { name: "Ver ingredientes" }).click();
  await dlg.getByText("2 tazas de arroz", { exact: true }).waitFor();
  await dlg.getByRole("button", { name: "Volver al paso" }).click();
  await dlg.getByText("Luego aquello.").waitFor();
  await dlg.getByRole("button", { name: "Siguiente" }).click();
  await dlg.getByRole("button", { name: "Terminar" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForURL(/\/receta\/[^/]+$/);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.getByRole("link", { name: "Cocinar", exact: true }).click();
  await page.goBack();
  await page.waitForURL(/\/receta\/[^/]+$/);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Cocinar", "el foco vuelve al botón");
  await contexto.close();
});

test("en el teléfono, la lista de áreas ofrece activar el Recetario con un toque y deja de ofrecerlo", async () => {
  const contexto = await entorno.contexto(TELEFONO);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("activa"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  await page.goto(`/a/${area}`);

  await page.goto("/");
  await page.getByRole("region", { name: "Recetario" }).getByRole("button", { name: "Activar Recetario" }).waitFor();
  await page.getByRole("button", { name: "Áreas" }).click();
  const lista = page.getByRole("dialog", { name: "Áreas" });
  const oferta = lista.getByRole("region", { name: "Recetario" });
  await oferta.getByText("sube las tuyas").waitFor();
  await oferta.getByRole("button", { name: "Activar Recetario" }).click();
  await page.getByRole("link", { name: "Crear", exact: true }).waitFor();
  await page.getByRole("button", { name: "Áreas" }).click();
  await lista.getByRole("link", { name: /Recetario/ }).waitFor();
  assert.equal(await lista.getByRole("button", { name: "Activar Recetario" }).count(), 0);
  await contexto.close();
});

for (const esquema of ["light", "dark"] as const) {
  test(`en un teléfono (${esquema}): lista, filtros, fuente con enlace y frases, crear y cocinar sin desborde`, async () => {
    const { contexto, page, area } = await persona(`fuente${esquema}`, { ...TELEFONO, colorScheme: esquema });
    const fuente = { fuente_nombre: "Recetas de abuela", fuente_url: "https://ejemplo.mx/tacos", fuente_licencia: "CC BY 4.0" };
    const tacos = await subir(page, `Tacos de papa ${esquema}`, { ...fuente, ingredientes: [{ cantidad: 4, unidad: "pieza", nombre: "tortilla de harina" }, { cantidad: 400, unidad: "g", nombre: "papa" }, { cantidad: 3, unidad: "diente", nombre: "ajo" }, { cantidad: 0.5, unidad: "taza", nombre: "leche" }, { cantidad: 2, unidad: "taza", nombre: "arroz" }], pasos: ["Cocer la papa.", "Armar los tacos."], minutos_coccion: 20 });
    await subir(page, `Sopa rápida ${esquema}`, { tipo_comida: "cena", ingredientes: [{ nombre: "agua" }], pasos: ["Hervir."], minutos_coccion: 5 });
    await page.goto(`${entorno.url}/a/${area}`);

    const tarjeta = page.locator(".rec-tarjeta").first();
    await tarjeta.waitFor();
    const caja = async (nombre: string | RegExp, rol: "button" | "link" = "button") => (await page.getByRole(rol, { name: nombre }).first().boundingBox())!;
    const [recetas, crear, mias, filtros, todas] = [await caja("Recetas", "link"), await caja("Crear", "link"), await caja("Mías", "link"), await caja("Filtros"), await caja("Todas")];
    assert.ok(Math.abs(recetas.y - crear.y) < 8 && Math.abs(crear.y - mias.y) < 8, "las tres pestañas van en una fila");
    assert.ok(Math.abs((await page.getByRole("searchbox", { name: "Buscar" }).boundingBox())!.y - filtros.y) < 12, "el buscador y «Filtros» van en una fila");
    for (const c of [recetas, crear, mias, filtros, todas]) assert.ok(c.height >= 44, `controles de 44 px o más (${c.height})`);
    { const y = (await tarjeta.boundingBox())!.y; assert.ok(y <= 360, `la primera tarjeta empieza arriba (${y})`); }
    const chips = (await page.locator(".rec-chips-fila").boundingBox())!;
    assert.ok(chips.x + chips.width <= 390, "los chips deslizan dentro de su fila");
    assert.equal(await page.getByLabel("Orden").count(), 0, "el orden está dentro de Filtros");
    assert.ok((await page.getByRole("button", { name: `Guardar «Tacos de papa ${esquema}»` }).boundingBox())!.height >= 44);
    await sinDesborde(page);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/lista-${esquema}.png` });

    await page.getByRole("button", { name: "Filtros", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Filtros" });
    await dlg.getByLabel("Orden").selectOption("rapidas");
    await dlg.getByLabel("Tiempo total").selectOption("hasta_30");
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/filtros-${esquema}.png` });
    await dlg.getByRole("button", { name: "Ver recetas" }).click();
    await page.getByRole("button", { name: "Filtros (2)" }).waitFor();
    await page.getByRole("button", { name: "Filtros (2)" }).click();
    await dlg.getByRole("button", { name: "Quitar filtros" }).click();
    await dlg.getByRole("button", { name: "Ver recetas" }).click();
    await page.getByRole("button", { name: "Filtros", exact: true }).waitFor();

    await page.getByRole("link", { name: new RegExp(`Tacos de papa ${esquema}`) }).click();
    const receta = page.getByRole("article");
    await receta.getByText("La subiste tú").waitFor();
    const enlace = receta.getByRole("link", { name: /Recetas de abuela/ });
    assert.equal(await enlace.getAttribute("href"), fuente.fuente_url);
    assert.equal(await enlace.getAttribute("target"), "_blank");
    assert.equal(await enlace.getAttribute("rel"), "noreferrer noopener");
    assert.match(await enlace.innerText(), /abre otra pestaña/);
    await receta.getByText("· CC BY 4.0").waitFor();
    for (const frase of ["4 tortillas de harina", "400 g de papa", "3 dientes de ajo", "1/2 taza de leche", "2 tazas de arroz"]) await receta.getByText(frase, { exact: true }).waitFor();
    await sinDesborde(page);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/ficha-${esquema}.png`, fullPage: true });

    await receta.getByRole("link", { name: "Cocinar", exact: true }).click();
    const cocina = page.getByRole("dialog", { name: /Cocinar/ });
    await cocina.getByText("Paso 1 de 2").waitFor();
    await sinDesborde(page);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cocinar-${esquema}.png` });
    await cocina.getByRole("button", { name: "Cerrar" }).click();
    await page.waitForURL(/\/receta\/[^/]+$/);

    await page.goto(`${entorno.url}/a/${area}/recetario/receta/${tacos.id}/editar`);
    await page.getByLabel(/^Nombre/).waitFor();
    await page.getByText("Más detalles").click();
    assert.equal(await page.getByLabel(/^Fuente/).inputValue(), "Recetas de abuela", "la fuente se carga abierta en «Más detalles»");
    await sinDesborde(page);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/crear-1-${esquema}.png`, fullPage: true });
    await page.getByRole("button", { name: "Siguiente" }).click();
    await sinDesborde(page);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/crear-2-${esquema}.png`, fullPage: true });
    await page.getByRole("button", { name: "Siguiente" }).click();
    await sinDesborde(page);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/crear-3-${esquema}.png`, fullPage: true });
    await contexto.close();
  });
}

test("Cocinar: temporizador por paso con reloj falso, sigue al cambiar de paso, pausa y avisa", async () => {
  const { contexto, page, area } = await persona("reloj");
  await page.addInitScript(() => {
    (window as any).__pitidos = 0;
    (window as any).AudioContext = class {
      currentTime = 0;
      destination = {};
      resume = async () => {};
      close = async () => {};
      createGain = () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (x: unknown) => x });
      createOscillator = () => ({ frequency: {}, connect: (x: unknown) => x, start: () => (window as any).__pitidos++, stop() {} });
    };
  });
  const r = await subir(page, "Receta con reloj", { pasos: ["Cuece el arroz 20 minutos.", "Deja reposar de 10 a 15 minutos.", "Sirve caliente."] });
  await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}`);
  const inicio = new Date("2026-12-21T12:00:00");
  await page.clock.install({ time: inicio });
  await page.getByRole("link", { name: "Cocinar", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Cocinar: Receta con reloj" });
  await dlg.getByText("Paso 1 de 3").waitFor();
  // el reloj de la página se detiene: solo avanza con runFor
  await page.clock.pauseAt(new Date(inicio.getTime() + 600_000));
  await dlg.getByRole("button", { name: "Iniciar 20 min" }).click();
  await dlg.getByRole("timer", { name: "Paso 1" }).filter({ hasText: "20:00" }).waitFor();
  await page.clock.runFor(5000);
  await dlg.getByRole("timer", { name: "Paso 1" }).filter({ hasText: "19:55" }).waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/cocinar-reloj.png` });
  // sigue corriendo al cambiar de paso, y un segundo reloj usa el menor del rango
  await dlg.getByRole("button", { name: "Siguiente" }).click();
  await dlg.getByRole("button", { name: "Iniciar 10 min" }).click();
  await dlg.getByRole("button", { name: "Pausar" }).nth(1).click();
  await page.clock.runFor(60000);
  await dlg.getByRole("timer", { name: "Paso 1" }).filter({ hasText: "18:55" }).waitFor();
  await dlg.getByRole("timer", { name: "Paso 2" }).filter({ hasText: "10:00" }).waitFor();
  await dlg.getByRole("button", { name: "Seguir" }).click();
  await dlg.getByRole("button", { name: "Quitar" }).nth(1).click();
  assert.equal(await dlg.getByRole("timer").count(), 1);
  // al terminar el primero: aviso visible y sonido
  await page.clock.runFor(19 * 60000);
  await dlg.getByRole("alert").getByText("Terminó el tiempo del paso 1 (20 min).").waitFor();
  assert.ok((await page.evaluate(() => (window as any).__pitidos)) > 0, "sonó");
  // salir con uno corriendo no pregunta nada
  await dlg.getByRole("button", { name: "Cerrar" }).click();
  await page.waitForURL(/\/receta\/[^/]+$/);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await contexto.close();
});

test("«Con lo que tengo»: ordena por lo que caduca pronto y por lo que ya hay, sin ocultar recetas, y se apaga", async () => {
  const { contexto, page, area } = await persona("encasa", { viewport: { width: 1440, height: 900 } });
  const casa = await accion<{ area: string }>(page, "nucleo.crear_area_desde_plantilla", { espacio: await espacioPersonal(page), plantilla: "casa", nombre: "Casa", ejemplos: false, motivo: "prueba" });
  await accion(page, "casa.convertir_area", { area: casa.area, motivo: "prueba" });
  const en2 = new Date(Date.now() + 2 * 86_400_000);
  const caduca = `${en2.getFullYear()}-${String(en2.getMonth() + 1).padStart(2, "0")}-${String(en2.getDate()).padStart(2, "0")}`;
  await accion(page, "casa.ajustar_despensa", { area: casa.area, producto: "arroz", cantidad: 3, motivo: "prueba" });
  await accion(page, "casa.ajustar_despensa", { area: casa.area, producto: "cajeta", cantidad: 1, caduca, motivo: "prueba" });
  await subir(page, "Arroz solo", { ingredientes: [{ nombre: "arroz" }] });
  await subir(page, "Arroz con papa", { ingredientes: [{ nombre: "arroz" }, { nombre: "papa" }] });
  await subir(page, "Atole", { ingredientes: [{ nombre: "cajeta" }, { nombre: "maíz" }, { nombre: "canela" }] });
  await subir(page, "Nada de casa", { ingredientes: [{ nombre: "trufa" }] });

  await page.goto(`${entorno.url}/a/${area}/recetario/recetas`);
  await page.getByRole("button", { name: "Con lo que tengo" }).click();
  const tarjetas = page.locator(".rec-item");
  await tarjetas.first().waitFor();
  // primero la que usa la cajeta que caduca; luego la mayor proporción; ninguna se oculta (hay además recetas de otras pruebas)
  assert.match((await tarjetas.first().textContent()) ?? "", /Atole.*Tienes 1 de 3.*Usa tu cajeta, caduca/);
  for (const nombre of ["Arroz solo", "Arroz con papa", "Nada de casa"]) assert.equal(await tarjetas.filter({ hasText: nombre }).count(), 1, nombre);
  assert.match((await tarjetas.nth(1).textContent()) ?? "", /Tienes 1 de 1/);
  await page.getByText(/no sirve para alergias/i).waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/con-lo-que-tengo.png` });

  // apagado, la lista vuelve a como estaba: sin frases de la despensa
  await page.getByRole("button", { name: "Con lo que tengo" }).click();
  await page.getByText(/Tienes \d+ de \d+/).first().waitFor({ state: "detached" });
  await contexto.close();
});

for (const [nombre, opciones] of [["390", TELEFONO], ["1280", { viewport: { width: 1280, height: 800 } }]] as const) {
  test(`escalar frijoles de 2 a 3 porciones, piezas sin «×» y la revisión al editar (${nombre} px)`, async () => {
    const { contexto, page, area } = await persona(`revision${nombre}`, opciones);
    const r = await subir(page, "Frijoles refritos", { porciones: 2, ingredientes: [{ cantidad: 0.5, unidad: "pieza", nombre: "cebolla" }, { cantidad: 3, unidad: "diente", nombre: "ajo" }, { cantidad: 1, unidad: "taza", nombre: "frijoles cocidos" }], pasos: ["Sofríe la cebolla con aceite y sal.", "Agrega los frijoles."] });
    await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}`);
    const receta = page.getByRole("article");
    await receta.getByText("1/2 cebolla", { exact: true }).waitFor();
    await receta.getByRole("button", { name: "Una porción más" }).click();
    for (const frase of ["1 cebolla", "5 dientes de ajo", "1 1/2 tazas de frijoles cocidos"]) await receta.getByText(frase, { exact: true }).waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/frijoles-${nombre}.png`, fullPage: true });

    await page.goto(`${entorno.url}/a/${area}/recetario/receta/${r.id}/editar`);
    await page.getByRole("button", { name: "Pasos", exact: false }).last().click();
    await page.getByText(/Los pasos mencionan sal y aceite/).waitFor();
    await page.getByText(/Sin tipo de cocina, tiempos y foto: puedes guardar igual/).waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/revision-${nombre}.png`, fullPage: true });
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await page.waitForURL(/\/recetario\/receta\/[^/]+$/);
    await sinDesborde(page);
    await contexto.close();
  });
}
