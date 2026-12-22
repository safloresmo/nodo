import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const dia = (n: number) => new Intl.DateTimeFormat("en-CA").format(new Date(Date.now() + n * 86_400_000));
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const registros = async (page: Page, coleccion: string) => (await accion(page, "nucleo.leer_registros", { coleccion, limite: 100 })).registros as { datos: Record<string, any> }[];

const VISTAS = [
  { nombre: "movil", ancho: 390, esquema: "light" },
  { nombre: "movil", ancho: 390, esquema: "dark" },
  { nombre: "escritorio", ancho: 1440, esquema: "light" },
  { nombre: "escritorio", ancho: 1440, esquema: "dark" },
] as const;

for (const v of VISTAS) {
  test(`Salud: repetir un entrenamiento, ver el progreso de un ejercicio y comidas recientes (${v.nombre}, ${v.esquema})`, async () => {
    const movil = v.ancho < 600;
    const ctx = await entorno.contexto({ viewport: { width: v.ancho, height: movil ? 844 : 900 }, ...(movil ? { isMobile: true, hasTouch: true } : {}), colorScheme: v.esquema });
    const page = await ctx.newPage();
    const errores: string[] = [];
    page.on("pageerror", (e) => errores.push(e.message));
    await registrarse(page, usuarioNuevo("repetir"));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    const s = (await accion(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" })) as { area: string; colecciones: Record<string, string> };

    const entreno = (fecha: string, actividad: string, tipo: string, ejercicios: unknown[], minutos?: number) =>
      accion(page, "salud.registrar_entreno", { area: s.area, fecha, actividad, tipo, ejercicios, ...(minutos ? { minutos, esfuerzo: 7 } : {}), motivo: "datos de la prueba" });
    const serie = (peso_kg: number, repeticiones: number) => ({ peso_kg, repeticiones });
    await entreno(dia(-16), "Pierna", "Fuerza", [{ nombre: "Sentadilla", series: [serie(80, 5), serie(80, 5)] }]);
    await entreno(dia(-9), "Pierna", "Fuerza", [{ nombre: "Sentadilla", series: [serie(90, 5), serie(90, 5)] }]);
    await entreno(dia(-2), "Pierna", "Fuerza", [{ nombre: "Sentadilla", series: [serie(100, 5), serie(100, 5)] }, { nombre: "Prensa", series: [serie(150, 10)] }], 50);
    await entreno(dia(-4), "Empuje", "Fuerza", [{ nombre: "Press de banca", series: [serie(60, 8), serie(60, 8)] }]);
    await entreno(dia(-1), "Caminata", "Caminata", [], 30);
    const comida = (fecha: string, descripcion: string, calorias: number, proteina: number, carbohidratos: number, grasa: number) =>
      accion(page, "salud.registrar_comidas", { area: s.area, fecha, comidas: [{ momento: "Comida", descripcion, calorias, proteina, carbohidratos, grasa }], motivo: "datos de la prueba" });
    await comida(dia(-1), "Avena con fruta", 400, 20, 50, 10);
    await comida(dia(-3), "Pollo con arroz", 500, 40, 50, 10);
    await comida(dia(-5), "avena con FRUTA", 400, 20, 50, 10);

    await page.goto(`/a/${s.area}/salud/entrenos`);
    await page.getByRole("button", { name: "Repetir Pierna", exact: false }).first().waitFor();

    // ── hoja vacía: «Repetir el último de …» para las 3 actividades más recientes
    await page.getByRole("button", { name: "Registrar entreno" }).click();
    const hoja = page.getByRole("dialog", { name: "Entrenamiento" });
    const ofertas = hoja.getByRole("group", { name: "Repetir un entrenamiento" }).getByRole("button");
    await ofertas.first().waitFor();
    assert.deepEqual(await ofertas.allTextContents(), ["Repetir el último de Caminata", "Repetir el último de Pierna", "Repetir el último de Empuje"]);
    await hoja.getByRole("button", { name: "Repetir el último de Pierna" }).click();
    assert.equal(await hoja.getByLabel("¿Qué hiciste?").inputValue(), "Pierna");
    assert.equal(await hoja.getByLabel("Minutos").inputValue(), "");
    const uno = hoja.getByRole("group", { name: "Ejercicio 1" });
    const dos = hoja.getByRole("group", { name: "Ejercicio 2" });
    assert.equal(await uno.getByLabel("Nombre").inputValue(), "Sentadilla");
    assert.equal(await uno.getByLabel("Kilos de la serie 1").inputValue(), "100");
    assert.equal(await uno.getByLabel("Repeticiones de la serie 2").inputValue(), "5");
    assert.equal(await dos.getByLabel("Nombre").inputValue(), "Prensa");
    assert.equal(await dos.getByLabel("Kilos de la serie 1").inputValue(), "150");
    assert.equal(await hoja.getByRole("group", { name: "Repetir un entrenamiento" }).count(), 0);
    // lo sugerido se distingue de lo hecho y la casilla es táctil
    assert.equal(await uno.getByLabel("Hice la serie 1").isChecked(), false);
    const alto = await uno.getByLabel("Hice la serie 1").evaluate((e) => e.closest("label")!.getBoundingClientRect().height);
    assert.ok(alto >= 44, `la casilla mide ${alto}px`);
    assert.ok(await desborde(page) <= 0, "la hoja de repetir no cabe");
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/repetir-${v.nombre}-${v.esquema}.png` });

    // sin marcar nada no se guarda: un entrenamiento entero que no se hizo
    await hoja.getByRole("button", { name: "Guardar" }).click();
    await hoja.getByRole("alert").getByText(/Marca las series que hiciste/).waitFor();
    assert.equal((await registros(page, s.colecciones.entrenos!)).length, 5);
    // al marcar una serie corre el descanso, y solo se guarda lo marcado
    await uno.getByLabel("Hice la serie 1").check();
    await hoja.getByRole("timer", { name: "Descanso" }).waitFor();
    await hoja.getByRole("button", { name: "Guardar" }).click();
    await page.getByText(/Entrenamiento guardado: 1 ejercicio, 1 series/).waitFor();
    const entrenos = await registros(page, s.colecciones.entrenos!);
    assert.equal(entrenos.length, 6);
    const nuevo = entrenos.find((e) => e.datos.fecha === dia(0))!;
    assert.equal(nuevo.datos.actividad, "Pierna");
    assert.equal(nuevo.datos.minutos ?? null, null);
    assert.equal(nuevo.datos.esfuerzo ?? null, null);
    assert.equal((await registros(page, s.colecciones.ejercicios!)).length, 6);
    assert.equal((await registros(page, s.colecciones.series!)).length, 10);

    // ── desde la lista: «Repetir» llena la hoja; uno importado (sin ejercicios) solo trae actividad y tipo
    await page.getByRole("button", { name: `Repetir Empuje, ${dia(-4)}` }).click();
    const empuje = page.getByRole("dialog", { name: "Entrenamiento" });
    await empuje.getByLabel("Nombre").first().waitFor();
    await page.waitForFunction(() => (document.querySelector("dialog[open] input[aria-label='Kilos de la serie 1']") as HTMLInputElement | null)?.value === "60");
    assert.equal(await empuje.getByLabel("¿Qué hiciste?").inputValue(), "Empuje");
    assert.equal(await empuje.getByLabel("Nombre").first().inputValue(), "Press de banca");
    assert.equal(await empuje.getByLabel("Repeticiones de la serie 2").inputValue(), "8");
    await empuje.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: `Repetir Caminata, ${dia(-1)}` }).click();
    const caminata = page.getByRole("dialog", { name: "Entrenamiento" });
    await page.waitForFunction(() => (document.querySelector("dialog[open] input") as HTMLInputElement | null)?.value === "Caminata");
    assert.equal(await caminata.getByLabel("Tipo").inputValue(), "Caminata");
    assert.equal(await caminata.getByLabel("Minutos").inputValue(), "");
    assert.equal(await caminata.getByLabel("Nombre").inputValue(), "");
    await caminata.getByRole("button", { name: "Cancelar" }).click();
    assert.equal((await registros(page, s.colecciones.entrenos!)).length, 6, "cancelar no guarda nada");

    // ── progreso por ejercicio: gráfica con su tabla, récord y últimas sesiones
    await page.getByRole("button", { name: "Ver cómo vas con Sentadilla" }).click();
    const prog = page.getByRole("dialog", { name: "Sentadilla" });
    await prog.getByText(/Récord:/).waitFor();
    assert.match((await prog.locator("p", { hasText: "Récord:" }).textContent()) ?? "", /100 kg × 5, desde el/);
    assert.equal(await prog.getByRole("table").count(), 1);
    assert.ok((await prog.getByRole("table").locator("tbody tr").count()) >= 3);
    assert.equal(await prog.locator(".plano").count(), 1);
    assert.equal(await prog.locator(".sal-historial li").count(), 4);
    assert.match((await prog.locator(".sal-historial li").first().textContent()) ?? "", /5 × 100 kg/);
    assert.ok(await desborde(page) <= 0, "el progreso no cabe");
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/progreso-${v.nombre}-${v.esquema}.png` });
    await prog.getByRole("button", { name: "Cerrar" }).click();
    // con una sola sesión no hay línea: se dicen los datos
    await page.getByRole("button", { name: "Ver cómo vas con Press de banca" }).click();
    const unica = page.getByRole("dialog", { name: "Press de banca" });
    await unica.getByText(/Solo hay una sesión/).waitFor();
    assert.equal(await unica.locator(".plano").count(), 0);
    await unica.getByRole("button", { name: "Cerrar" }).click();

    // ── comidas recientes: distintas por descripción, llenan la hoja y no guardan hasta confirmar
    await page.goto(`/a/${s.area}/salud/alimentacion`);
    await page.getByRole("button", { name: "Registrar comida" }).first().click();
    const c = page.getByRole("dialog", { name: "Comida" });
    const recientes = c.getByRole("region", { name: "Recientes" }).getByRole("button");
    await recientes.first().waitFor();
    assert.deepEqual(await recientes.allTextContents(), ["Avena con fruta · 400 kcal", "Pollo con arroz · 500 kcal"]);
    await recientes.first().click();
    assert.equal(await c.getByLabel("Calorías (kcal)").inputValue(), "400");
    assert.equal(await c.getByLabel("¿Qué comiste?").inputValue(), "Avena con fruta");
    assert.equal(await c.getByLabel("Proteína (g)").inputValue(), "20");
    await c.getByRole("button", { name: "Cancelar" }).click();
    assert.equal((await registros(page, s.colecciones.comidas!)).length, 3);

    assert.deepEqual(errores, []);
    await ctx.close();
  });
}
