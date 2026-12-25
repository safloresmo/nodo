import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Repaso visual de Trabajo, Impuestos, Proyectos, Estudio y Salud: filas parejas y nada que quede a medias.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const motivo = "prueba";
const TELEFONO = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 860 } } as const;

async function cuenta(opciones: typeof TELEFONO | typeof ESCRITORIO, prefijo: string) {
  const ctx = await entorno.contexto(opciones);
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo(prefijo));
  await page.waitForURL("**/");
  return { ctx, page, espacio: await espacioPersonal(page) };
}

test("Proyectos: en el teléfono las tarjetas de una misma fila miden lo mismo", async () => {
  const { ctx, page, espacio } = await cuenta(TELEFONO, "proy");
  const { area } = await accion<{ area: string }>(page, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo });
  await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "Tienda en línea con un nombre bastante largo para probar el recorte", etapa: "Diseño", motivo });
  await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "Una idea", etapa: "Diseño", motivo });
  await page.goto(`/a/${area}`);
  await page.locator(".proy-tarjeta").first().waitFor();
  const alturas = await page.locator(".proy-tarjeta").evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().height)));
  assert.equal(alturas.length, 2);
  assert.equal(alturas[0], alturas[1], `las tarjetas de la fila miden ${alturas.join(" y ")}`);
  await ctx.close();
});

test("Estudio: «Lo que viene» y «Cursos y materias» miden lo mismo y el pie no pega con lo que sigue", async () => {
  const { ctx, page, espacio } = await cuenta(ESCRITORIO, "estud");
  const { area } = await accion<{ area: string }>(page, "estudio.crear_estudio", { espacio, nombre: "Estudio", motivo });
  for (const m of ["Cálculo", "Historia", "Inglés", "Programación"]) await accion(page, "estudio.definir_materia", { area, nombre: m, tipo: "Materia", motivo });
  await accion(page, "estudio.anotar_entrega", { area, materia: "Cálculo", entrega: "Examen", fecha: new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv"), tipo: "Examen", motivo });
  await page.goto(`/a/${area}`);
  const hoja = (t: string) => page.locator("section", { has: page.getByRole("heading", { name: t, exact: true }) }).first();
  await hoja("Cursos y materias").waitFor();
  const [a, b] = await Promise.all([hoja("Lo que viene"), hoja("Cursos y materias")].map((h) => h.evaluate((e) => Math.round(e.getBoundingClientRect().height))));
  assert.equal(a, b, `«Lo que viene» mide ${a} y «Cursos y materias» ${b}`);
  const hueco = await page.locator(".e-portada > .pie-pagina").evaluate((p) => {
    const sig = p.parentElement!.nextElementSibling ?? p.parentElement!.parentElement!.nextElementSibling;
    return sig ? Math.round(sig.getBoundingClientRect().top - p.getBoundingClientRect().bottom) : 99;
  });
  assert.ok(hueco >= 8, `el pie queda a ${hueco}px de lo que sigue`);
  await ctx.close();
});

test("Estudio, Lecturas: las filas de la lista centran su texto en vez de pegarlo al renglón", async () => {
  const { ctx, page, espacio } = await cuenta(TELEFONO, "lect");
  const { area } = await accion<{ area: string }>(page, "estudio.crear_estudio", { espacio, nombre: "Estudio", motivo });
  await accion(page, "estudio.definir_libro", { area, titulo: "Una historia verdaderamente larga de un libro con un título que no cabe en ningún lomo", autor: "Autora", paginas: 177, estado: "Leyendo", motivo });
  await page.goto(`/a/${area}`);
  await page.locator("nav[aria-label='Tableros']").getByRole("link", { name: "Lecturas" }).click();
  const fila = page.locator(".fila-lista").first();
  await fila.waitFor();
  assert.equal(await fila.evaluate((e) => getComputedStyle(e).alignContent), "center");
  await ctx.close();
});

test("Impuestos, Cotejo: en el teléfono «Dónde se bajan» ocupa todo el ancho", async () => {
  const { ctx, page, espacio } = await cuenta(TELEFONO, "cot");
  const { area } = await accion<{ area: string }>(page, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo });
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Cotejo", exact: true }).click();
  const hoja = (t: string) => page.locator(".hoja", { has: page.getByRole("heading", { name: t }) }).last();
  await hoja("Dónde se bajan").waitFor();
  const [a, b] = await Promise.all([hoja("Dónde se bajan"), hoja("Lo que Nodo no hace")].map((h) => h.evaluate((e) => Math.round(e.getBoundingClientRect().width))));
  assert.equal(a, b, `«Dónde se bajan» mide ${a} de ancho y «Lo que Nodo no hace» ${b}`);
  await ctx.close();
});

test("Trabajo: el botón de festivos no se estira por toda la hoja", async () => {
  const { ctx, page, espacio } = await cuenta(ESCRITORIO, "trab");
  const { area } = await accion<{ area: string }>(page, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos"], motivo });
  await accion(page, "trabajo.definir_empleo", { area, nombre: "Oficina", moneda: "MXN", periodo_pago: "Quincenal", motivo });
  await page.goto(`/a/${area}`);
  const boton = page.getByRole("button", { name: "Ver festivos oficiales" });
  await boton.waitFor();
  const [b, h] = await Promise.all([boton.evaluate((e) => e.getBoundingClientRect().width), page.locator(".trabajo-festivos").evaluate((e) => e.getBoundingClientRect().width)]);
  assert.ok(b < h / 2, `el botón mide ${Math.round(b)} de ${Math.round(h)}`);
  await ctx.close();
});

test("Salud: la pastilla de Medicinas no va en un círculo teñido y las fichas de Entrenos van parejas en el teléfono", async () => {
  const { ctx, page, espacio } = await cuenta(TELEFONO, "sal");
  const { area } = await accion<{ area: string }>(page, "salud.crear_salud", { espacio, nombre: "Salud", motivo });
  await page.goto(`/a/${area}`);
  const pastilla = page.locator(".sal-pastilla");
  await pastilla.waitFor();
  assert.equal(await pastilla.evaluate((e) => getComputedStyle(e).backgroundColor), "rgba(0, 0, 0, 0)");
  await page.getByRole("link", { name: "Entrenos", exact: true }).click();
  const fichas = page.locator(".sal-fichas").first().locator("li");
  await fichas.first().waitFor();
  const anchos = await fichas.evaluateAll((e) => e.map((x) => Math.round(x.getBoundingClientRect().width)));
  assert.equal(anchos[0], anchos[1], `las fichas miden ${anchos.join(", ")}`);
  await ctx.close();
});
