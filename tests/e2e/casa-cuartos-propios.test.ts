import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Los cuartos de cada casa a 390 y 1280 px: «Tus cuartos» se edita con la casita dibujándose en vivo, renombrar arrastra lo guardado,
// se deshace, y la casa del dueño y una de 20 cuartos con nombres largos caben sin desbordar.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const vistas = [
  { nombre: "movil", opciones: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  { nombre: "escritorio", opciones: { viewport: { width: 1280, height: 900 } } },
];
const DUENO = [
  { nombre: "Recámara 1", tipo: "recamara" },
  { nombre: "Recámara 2", tipo: "recamara" },
  { nombre: "Baño", tipo: "bano" },
  { nombre: "Lavado", tipo: "lavado" },
  { nombre: "Cocina", tipo: "cocina" },
  { nombre: "Sala-comedor", tipo: "sala_comedor" },
  { nombre: "Toda la casa", tipo: "otro" },
  { nombre: "Otro", tipo: "otro" },
];

async function sinDesborde(page: Page, donde: string) {
  const [ancho, vista] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(ancho! <= vista!, `${donde}: nada se sale de la pantalla (${ancho} > ${vista})`);
}
async function chicos(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().height < 43.5 && e.getBoundingClientRect().height > 0).map((e) => e.textContent));
}
const casaCon = async (page: Page, prefijo: string) => {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const c = await accion<{ area: string }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  await accion(page, "casa.actualizar_casa", { area: c.area, motivo: "prueba" });
  return c.area;
};

for (const vista of vistas) {
  test(`editar «Tus cuartos»: añadir, renombrar, quitar con cosas, guardar y deshacer (${vista.nombre})`, async () => {
    const contexto = await entorno.contexto(vista.opciones);
    const page = await contexto.newPage();
    const area = await casaCon(page, `cuartos_${vista.nombre}`);
    const cosa = (nombre: string, cuarto: string) => accion(page, "casa.anadir_cosa", { area, nombre, cuarto, motivo: "prueba" });
    await cosa("Cama", "Recámara");
    await cosa("Lavadora", "Lavandería");
    await cosa("Mesa", "Comedor");
    await accion(page, "casa.definir_quehacer", { area, tarea: "Cambiar sábanas", cuarto: "Recámara", cada_dias: 14, motivo: "prueba" });

    // sin elegir los suyos: la lista de siempre, y la entrada está a la vista desde el inventario
    await page.goto(`/a/${area}/casa/inventario`);
    await page.getByRole("link", { name: "Tus cuartos" }).click();
    await page.getByRole("heading", { name: "Tus cuartos" }).waitFor();
    await page.locator(".cuarto-fila").first().waitFor();
    assert.equal(await page.locator(".cuarto-fila").count(), 9);
    await page.getByText("Estos son los de siempre").waitFor();
    assert.equal(await page.getByRole("button", { name: "Guardar mis cuartos" }).isDisabled(), true, "sin cambios no se guarda");

    // la casita se dibuja con lo que escribes
    await page.getByLabel("Nombre del cuarto 3").fill("Recámara 1");
    await page.getByLabel("Nombre del cuarto 6").fill("Lavado");
    await page.getByLabel("Nombre del cuarto 4").fill("Sala-comedor");
    assert.ok((await page.locator(".casa .cuarto b").allTextContents()).includes("Recámara 1"));
    // dos con el mismo nombre no se guardan
    await page.getByLabel("Nombre del cuarto 2").fill("cocina");
    await page.getByText("Ya hay otro cuarto con ese nombre.").first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Guardar mis cuartos" }).isDisabled(), true);
    await page.getByLabel("Nombre del cuarto 2").fill("Baño");
    // quitar uno con cosas pregunta a dónde pasan
    await page.getByRole("button", { name: "Quitar Comedor" }).click();
    await page.getByLabel("Lo de Comedor pasa a").selectOption("Sala-comedor");
    await page.getByRole("button", { name: "Quitar Patio" }).click();
    await page.getByLabel("Añadir un cuarto").fill("Recámara 2");
    await page.getByRole("button", { name: "Añadir", exact: true }).click();
    await page.getByLabel("Nombre del cuarto 5").waitFor();
    for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Subir Recámara 2" }).click();
    if (CAPTURAS) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${CAPTURAS}/editar-${vista.nombre}.png`, fullPage: true });
    }
    assert.deepEqual(await chicos(page, ".cuarto-acciones .boton, .cuarto-nuevo .boton, .cuartos-quitados .boton, .cuartos-edicion .botones .boton"), []);
    await sinDesborde(page, "editar");

    await page.getByRole("button", { name: "Guardar mis cuartos" }).click();
    await page.getByText("Tus cuartos quedaron guardados").waitFor();
    const orden = await page.locator(".cuarto-fila").evaluateAll((l) => l.map((e) => (e.querySelector("input") as HTMLInputElement | null)?.value ?? e.querySelector("b")?.textContent));
    assert.deepEqual(orden, ["Cocina", "Recámara 2", "Baño", "Recámara 1", "Sala-comedor", "Lavado", "Toda la casa", "Otro"]);

    // lo guardado pasó con su cuarto
    await page.goto(`/a/${area}/casa/inventario`);
    await page.locator(".casa .cuarto", { hasText: "Recámara 1" }).first().click();
    await page.getByText("Cama").first().waitFor();
    await page.locator(".casa .cuarto", { hasText: "Sala-comedor" }).first().click();
    await page.getByText("Mesa").first().waitFor();
    assert.deepEqual(await page.locator(".casa .cuarto b").allTextContents(), orden);
    await sinDesborde(page, "inventario");

    // deshacer devuelve la casa a la lista de siempre y lo guardado a su cuarto
    await page.goto(`/a/${area}/casa/cuartos`);
    await page.getByLabel("Nombre del cuarto 4").fill("Recámara principal");
    await page.getByRole("button", { name: "Guardar mis cuartos" }).click();
    await page.getByRole("button", { name: "Deshacer" }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLInputElement>(".cuarto-fila input")).some((i) => i.value === "Recámara 1"));
    const r = await accion<{ cuartos: { nombre: string; cosas: number }[] }>(page, "casa.ver_cuartos", { area });
    assert.equal(r.cuartos.find((c) => c.nombre === "Recámara 1")?.cosas, 1, "deshacer lo último dejó lo anterior");
    await contexto.close();
  });

  test(`los cuartos del dueño y veinte cuartos con nombres largos se dibujan sin desbordar (${vista.nombre})`, async () => {
    const contexto = await entorno.contexto(vista.opciones);
    const page = await contexto.newPage();
    const area = await casaCon(page, `dueno_${vista.nombre}`);
    const cosa = (nombre: string, cuarto: string, costo: string) => accion(page, "casa.anadir_cosa", { area, nombre, cuarto, costo, motivo: "prueba" });
    await accion(page, "casa.definir_cuartos", { area, cuartos: DUENO, pasan_a: {}, motivo: "mis cuartos" });
    await cosa("Cama matrimonial", "Recámara 1", "12000");
    await cosa("Cuna", "Recámara 2", "3000");
    await cosa("Lavadora", "Lavado", "9000");
    await cosa("Refrigerador", "Cocina", "16000");
    await cosa("Sillón", "Sala-comedor", "9000");
    await accion(page, "casa.definir_quehacer", { area, tarea: "Lavar la ropa", cuarto: "Lavado", cada_dias: 7, motivo: "prueba" });
    await page.goto(`/a/${area}/casa/inventario`);
    await page.getByRole("heading", { name: "Inventario" }).waitFor();
    assert.deepEqual(await page.locator(".casa .cuarto b").allTextContents(), DUENO.map((c) => c.nombre));
    await page.waitForTimeout(500);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/dueno-inventario-${vista.nombre}.png`, fullPage: true });
    await sinDesborde(page, "inventario del dueño");
    // importes ocultos: la casita no dice cuánto hay en cada cuarto (lo dice la máscara)
    await page.goto(`/a/${area}`);
    await page.locator(".casa-mapa .cuarto b", { hasText: "Lavado" }).waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/dueno-quehaceres-${vista.nombre}.png`, fullPage: true });
    await sinDesborde(page, "quehaceres del dueño");
    await page.goto(`/a/${area}/casa/cuartos`);
    await page.locator(".cuarto-fila").first().waitFor();
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/dueno-cuartos-${vista.nombre}.png`, fullPage: true });
    await sinDesborde(page, "cuartos del dueño");

    const veinte = Array.from({ length: 18 }, (_, i) => ({ nombre: `Cuarto de visitas ${String(i + 1).padStart(2, "0")} de la casa grande`.slice(0, 40) }));
    await accion(page, "casa.definir_cuartos", { area, cuartos: [...veinte, { nombre: "Toda la casa" }, { nombre: "Otro" }], pasan_a: Object.fromEntries(DUENO.slice(0, 6).map((c) => [c.nombre, "Otro"])), motivo: "veinte" });
    await page.goto(`/a/${area}/casa/cuartos`);
    await page.getByText("20 de 20 cuartos").waitFor();
    assert.equal(await page.getByRole("button", { name: "Añadir", exact: true }).isDisabled(), true, "con 20 ya no se añade");
    await sinDesborde(page, "veinte cuartos");
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/veinte-cuartos-${vista.nombre}.png`, fullPage: true });
    await page.goto(`/a/${area}/casa/inventario`);
    await page.locator(".casa .cuarto").first().waitFor();
    assert.equal(await page.locator(".casa .cuarto").count(), 20);
    await sinDesborde(page, "veinte cuartos en el inventario");
    await contexto.close();
  });
}
