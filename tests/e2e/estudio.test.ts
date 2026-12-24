import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, captura, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const motivo = "prueba";
const LARGOS = [
  "Cien años de soledad",
  "Una historia verdaderamente larga de un libro con un título que no cabe en ningún lomo del estante ni en una línea",
  "Pedro Páramo",
  "El laberinto de la soledad: ensayo sobre el carácter del mexicano contemporáneo",
  "Rayuela",
  "Don Quijote de la Mancha",
];

async function area(page: Page, libros = 0, nombres: string[] = LARGOS): Promise<string> {
  await registrarse(page, usuarioNuevo("estudio"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "estudio.crear_estudio", { espacio: await espacioPersonal(page), nombre: "Estudio", motivo });
  for (let i = 0; i < libros; i++) {
    const titulo = i < nombres.length ? nombres[i]! : `Libro número ${i + 1}`;
    await accion(page, "estudio.definir_libro", { area, titulo, autor: i % 3 === 0 ? "Un autor con un nombre bastante largo para probar" : "Autora", paginas: 80 + ((i * 97) % 700), leidas: i % 4 === 0 ? 0 : undefined, estado: i < 2 ? "Leyendo" : i % 5 === 0 ? "Leído" : "Por leer", motivo });
  }
  return area;
}

const lomo = (page: Page, texto: string) => page.locator(".e-lomo", { hasText: texto.slice(0, 20) }).first();

test("«Leí 20 páginas» en un toque cuenta, colorea el lomo y dice cuándo se acaba", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const a = await area(page);
  await accion(page, "estudio.definir_libro", { area: a, titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, estado: "Leyendo", motivo });
  await accion(page, "estudio.leer_paginas", { area: a, libro: "Pedro Páramo", paginas: 20, fecha: "2026-12-18", motivo });
  await accion(page, "estudio.leer_paginas", { area: a, libro: "Pedro Páramo", paginas: 20, fecha: "2026-12-19", motivo });
  await page.goto(`/a/${a}`);
  await page.getByRole("heading", { name: "Pedro Páramo", level: 2 }).waitFor();
  const alto = () => lomo(page, "Pedro Páramo").evaluate((e) => getComputedStyle(e).getPropertyValue("--leido"));
  assert.equal(await alto(), "27%");
  await page.getByRole("button", { name: "Leí 20 páginas" }).click();
  await page.getByText(/A este ritmo lo acabas el/).first().waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLElement>(".e-lomo")?.style.getPropertyValue("--leido") === "41%");
  assert.equal(await alto(), "41%");
  const r = await accion<{ libros: { leidas: number; ritmo: { termina: string } }[] }>(page, "estudio.resumen_estudio", { area: a });
  assert.equal(r.libros[0]!.leidas, 60);
  assert.ok(r.libros[0]!.ritmo.termina);
  await captura(page, "estudio-leyendo-1280-claro");
  await contexto.close();
});

test("el área de la plantilla de antes ofrece activar el librero y, al activarlo, no pierde nada", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("estudiovieja"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area: a } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio, nombre: "Mi estudio", modulo: "estudio", motivo });
  const col = async (clave: string, nombre: string, campos: Record<string, unknown>) => (await accion<{ coleccion: string }>(page, "nucleo.crear_coleccion", { area: a, clave, nombre, campos, motivo })).coleccion;
  const materias = await col("materias", "Materias", { materia: { tipo: "texto", etiqueta: "Materia o curso", requerido: true }, profesor: { tipo: "texto", etiqueta: "Profesor o plataforma" }, avance: { tipo: "entero", etiqueta: "Avance (%)", minimo: 0, maximo: 100 }, calificacion: { tipo: "numero", etiqueta: "Calificación", minimo: 0, maximo: 100 } });
  await col("entregas", "Entregas y exámenes", { entrega: { tipo: "texto", requerido: true }, materia: { tipo: "relacion", coleccion: "materias", requerido: true }, fecha: { tipo: "fecha", requerido: true }, tipo: { tipo: "texto", opciones: ["Tarea", "Proyecto", "Lectura", "Examen"], requerido: true }, hecha: { tipo: "booleano" } });
  await col("apuntes", "Apuntes", { titulo: { tipo: "texto", requerido: true }, materia: { tipo: "relacion", coleccion: "materias" }, fecha: { tipo: "fecha" }, resumen: { tipo: "texto" }, enlace: { tipo: "enlace" } });
  await col("sesiones", "Sesiones de estudio", { fecha: { tipo: "fecha", requerido: true }, materia: { tipo: "relacion", coleccion: "materias", requerido: true }, minutos: { tipo: "entero", requerido: true, minimo: 1, maximo: 720 }, tema: { tipo: "texto" } });
  const m = await accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion: materias, datos: { materia: "Cálculo", avance: 40 }, motivo });
  await accion(page, "nucleo.crear_tablero", { area: a, nombre: "Semestre", definicion: { bloques: [{ id: "mis-materias", tipo: "lista", ancho: 12, opciones: { coleccion: "materias", campos: ["materia", "avance"] } }] }, motivo });

  await page.goto(`/a/${a}`);
  await page.getByRole("heading", { name: "Estudio, con tu librero" }).waitFor();
  await page.getByText("Cálculo").first().waitFor();
  await captura(page, "estudio-activar-1280-claro");
  await page.getByRole("button", { name: "Activar" }).click();
  await page.getByRole("heading", { name: "Cursos y materias" }).waitFor();
  await page.getByText("Cálculo").first().waitFor();
  assert.equal(await page.getByText("40% de avance").count() > 0, true);
  const despues = await accion<{ materias: { id: string; avance: number }[] }>(page, "estudio.resumen_estudio", { area: a });
  assert.deepEqual(despues.materias.map((x) => [x.id, x.avance]), [[m.registro, 40]]);
  await contexto.close();
});

test("añadir un libro: si Open Library no puede, se añade a mano y queda en el librero", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const a = await area(page);
  await page.goto(`/a/${a}`);
  await page.getByRole("heading", { name: "Tu librero está vacío" }).waitFor();
  await captura(page, "estudio-vacio-1280-claro");
  await page.getByRole("button", { name: "Añadir libro" }).first().click();
  await page.getByLabel(/Buscar por ISBN/).fill("123456789012");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByText(/no es válido/).waitFor();
  await page.getByLabel("Título", { exact: true }).fill("Rayuela");
  await page.getByLabel("Páginas", { exact: true }).fill("600");
  await page.getByRole("button", { name: "Poner en el librero" }).click();
  await lomo(page, "Rayuela").waitFor();
  await contexto.close();
});

for (const [nombre, opciones] of [["390", TELEFONO], ["1280", ESCRITORIO]] as const) {
  for (const tema of ["claro", "oscuro"] as const) {
    test(`a ${nombre} en ${tema}: vacía, con uno, con veinte y con nombres largos nada se sale ni se encima`, { timeout: 90_000 }, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: tema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const telefono = nombre === "390";
      const revisar = async (donde: string) => assert.deepEqual(await revisarPantalla(page, { telefono }), [], donde);

      const a = await area(page);
      await page.goto(`/a/${a}`);
      await page.getByRole("heading", { name: "Tu librero está vacío" }).waitFor();
      await revisar("vacía");
      await captura(page, `estudio-vacia-${nombre}-${tema}`);

      await accion(page, "estudio.definir_libro", { area: a, titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, estado: "Leyendo", motivo });
      for (const [d, p] of [["2026-12-19", 20], ["2026-12-20", 20], ["2026-12-21", 24]] as const) await accion(page, "estudio.leer_paginas", { area: a, libro: "Pedro Páramo", paginas: p, fecha: d, motivo });
      await accion(page, "estudio.guardar_frase", { area: a, libro: "Pedro Páramo", texto: "Vine a Comala porque me dijeron que acá vivía mi padre, un tal Pedro Páramo.", pagina: 7, motivo });
      await accion(page, "estudio.definir_materia", { area: a, nombre: "Curso de TypeScript con un nombre muy largo para probar el desborde de la tarjeta", tipo: "Curso", motivo });
      await accion(page, "estudio.anadir_lecciones", { area: a, materia: "Curso de TypeScript con un nombre muy largo para probar el desborde de la tarjeta", titulos: ["Tipos básicos y su inferencia en funciones y objetos", "Genéricos", "Módulos"], motivo });
      await accion(page, "estudio.anotar_entrega", { area: a, materia: "Curso de TypeScript con un nombre muy largo para probar el desborde de la tarjeta", entrega: "Examen final con un nombre bastante largo del módulo tres", fecha: "2026-12-30", tipo: "Examen", motivo });
      await accion(page, "estudio.anotar_estudio", { area: a, materia: "Curso de TypeScript con un nombre muy largo para probar el desborde de la tarjeta", minutos: 90, fecha: "2026-12-21", motivo });
      await page.reload();
      await page.getByRole("heading", { name: "Tu librero", level: 2 }).waitFor();
      await revisar("con uno");
      await captura(page, `estudio-uno-${nombre}-${tema}`);

      for (let i = 1; i < 20; i++) {
        const titulo = i < LARGOS.length ? LARGOS[i]! : `Libro número ${i + 1}`;
        await accion(page, "estudio.definir_libro", { area: a, titulo, autor: "Autora", paginas: 60 + ((i * 131) % 900), estado: i === 1 ? "Leyendo" : i % 5 === 0 ? "Leído" : "Por leer", motivo });
      }
      await page.reload();
      await page.getByRole("heading", { name: "Tu librero", level: 2 }).waitFor();
      assert.equal(await page.locator(".e-lomo").count(), 20);
      await revisar("con veinte");
      await captura(page, `estudio-veinte-${nombre}-${tema}`);

      await lomo(page, "Una historia verdaderamente").click();
      await page.locator("dialog[open] h2.ficha-titulo").waitFor();
      await revisar("la hoja de un libro de nombre largo");
      await captura(page, `estudio-hoja-${nombre}-${tema}`, { fullPage: false });
      await page.keyboard.press("Escape");
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}
