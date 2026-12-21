import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const NOMBRES = ["7-ideas", "herramientas", "firmware-demo", "torre-linux", "panel", "panel-widget", "Juego", "JG", "tema-oscuro", "portafolio"];

test("en un teléfono, 40 proyectos importados: tarjetas por etapa, plegados los que no corren, buscador, ficha y fijados", async () => {
  const contexto = await entorno.contexto(movil);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("port"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area, colecciones } = await accion<{ area: string; colecciones: Record<string, string> }>(page, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo: "mis proyectos" });
  // como los dejó la importación: solo nombre y etapa, sin tareas ni descripción ni imagen
  const nombres = [...NOMBRES, ...Array.from({ length: 30 }, (_, i) => `proyecto-${String(i).padStart(2, "0")}`)];
  const etapa = (i: number) => (i < 3 ? "Lanzado" : i < 10 ? "En pausa" : "Construcción");
  await accion(page, "nucleo.crear_registros", { coleccion: colecciones.proyectos, registros: nombres.map((n, i) => ({ datos: { nombre: n, etapa: etapa(i) } })), motivo: "importados" });

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Proyectos", exact: true });
  await panel.waitFor();
  const grupo = (nombre: RegExp) => panel.getByRole("button", { name: nombre });
  await grupo(/^En curso 30$/).waitFor();
  assert.equal(await grupo(/^En pausa 7$/).getAttribute("aria-expanded"), "false");
  assert.equal(await grupo(/^Lanzados 3$/).getAttribute("aria-expanded"), "false");
  assert.equal(await grupo(/^En curso/).getAttribute("aria-expanded"), "true");

  // el nombre se lee sin guiones; el dato queda como estaba
  assert.equal(await panel.getByRole("button", { name: /^7 ideas/ }).count(), 0, "7-ideas es de los lanzados: plegado");
  assert.equal(await panel.locator(".proy-tarjeta").count(), 8, "de los 30 en curso se ven 8 y el resto se abre con un toque");
  await panel.getByRole("button", { name: /^Ver los 22 que faltan/ }).click();
  assert.equal(await panel.locator(".proy-tarjeta").count(), 30);

  // sin tareas, hitos ni notas, el tablero de ceros no se muestra y se dice qué falta
  await panel.getByText("Abre un proyecto para añadirle tareas e hitos").waitFor();
  assert.equal(await page.getByText("Dormidos").count(), 0);
  assert.equal(await page.getByText(/^Atrasadas$/).count(), 0);

  // buscar abre lo plegado y no distingue guiones ni mayúsculas
  await panel.getByLabel("Buscar un proyecto").fill("7 ide");
  await panel.getByRole("button", { name: /^7 ideas/ }).waitFor();
  assert.equal(await panel.locator(".proy-tarjeta").count(), 1);
  assert.equal((await accion<{ registros: { datos: { nombre: string } }[] }>(page, "nucleo.leer_registros", { coleccion: colecciones.proyectos })).registros.some((r) => r.datos.nombre === "7-ideas"), true, "el dato no cambió");

  // la ficha: sin actividad inventada; descripción, enlace y portada
  await panel.getByRole("button", { name: /^7 ideas/ }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByText("Última actividad: sin anotar").waitFor();
  await ficha.getByLabel("Descripción").fill("Ideas sueltas para probar");
  await ficha.getByLabel("Repositorio o sitio").fill("https://github.com/ejemplo/ideas");
  await ficha.getByLabel("Portada").fill("https://cdn.ejemplo.com/ideas.png");
  const m = await page.evaluate(() => ({
    campos: [...document.querySelectorAll<HTMLElement>("dialog[open] input")].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length,
    chicos: [...document.querySelectorAll<HTMLElement>("dialog[open] .boton, dialog[open] input, dialog[open] a")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? e.tagName).slice(0, 20)),
    ancho: document.documentElement.scrollWidth,
    ventana: window.innerWidth,
  }));
  assert.deepEqual([m.campos, m.chicos], [0, []]);
  assert.ok(m.ancho <= m.ventana);
  await ficha.getByRole("button", { name: "Guardar", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Guardado").waitFor();
  const guardado = (await accion<{ registros: { datos: Record<string, unknown> }[] }>(page, "nucleo.leer_registros", { coleccion: colecciones.proyectos })).registros.find((r) => r.datos.nombre === "7-ideas")!.datos;
  assert.deepEqual([guardado.descripcion, guardado.enlace, guardado.portada], ["Ideas sueltas para probar", "https://github.com/ejemplo/ideas", "https://cdn.ejemplo.com/ideas.png"]);
  // etapa con un toque
  await ficha.getByRole("button", { name: "Pruebas", exact: true }).click();
  await ficha.getByRole("button", { name: "Pruebas", exact: true, pressed: true }).waitFor();

  // fijar: sale primero, en su propio grupo
  await ficha.getByRole("button", { name: "Fijar arriba", exact: true }).click();
  await ficha.getByRole("button", { name: "Quitar de fijados" }).waitFor();
  await ficha.getByRole("button", { name: "Cerrar" }).click();
  await panel.getByLabel("Buscar un proyecto").fill("");
  await grupo(/^Fijados 1$/).waitFor();
  assert.equal(await panel.locator(".proy-tarjeta").first().innerText().then((t) => t.split("\n")[0]), "7 ideas");
  assert.equal(await panel.locator(".proy-tarjeta").count(), 1 + 30, "el fijado y los 30 en curso que ya se habían abierto");

  // un proyecto nuevo desde el botón: abre su ficha
  await panel.getByRole("button", { name: "Nuevo proyecto", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("mi-idea-nueva");
  await page.getByRole("dialog").getByRole("button", { name: "Crear", exact: true }).click();
  await page.getByRole("dialog").getByRole("heading", { name: /mi idea nueva/ }).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();

  const m2 = await page.evaluate(() => ({ ancho: document.documentElement.scrollWidth, ventana: window.innerWidth, chicos: [...document.querySelectorAll<HTMLElement>(".proy-rapido button, .proy-rapido input")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 44).length }));
  assert.ok(m2.ancho <= m2.ventana);
  assert.equal(m2.chicos, 0);
  await contexto.close();
});
