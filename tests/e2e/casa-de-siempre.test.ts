import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS ?? "";
const hace = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString("en-CA");

const vistas = [
  { nombre: "movil", opciones: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  { nombre: "escritorio", opciones: { viewport: { width: 1280, height: 900 } } },
];

for (const vista of vistas) {
  test(`lo de siempre sugiere lo que toca, se agrega con un toque y se deshace (${vista.nombre})`, async () => {
    const contexto = await entorno.contexto(vista.opciones);
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("siempre"));
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const casa = await accion<{ area: string; colecciones: Record<string, string> }>(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "prueba" });
    const compra = (cosa: string, dias: number, extra: Record<string, unknown> = {}) => accion(page, "nucleo.crear_registro", { coleccion: casa.colecciones.super, datos: { cosa, comprado: true, comprado_el: hace(dias), ...extra }, motivo: "prueba" });
    for (const d of [24, 17, 10]) await compra("Jabón", d, { cantidad: "2 piezas", lugar: "Súper" });
    for (const d of [22, 15, 8]) await compra("Leche", d, { cantidad: "1 litro" });
    // lo que ya está pendiente no se sugiere
    for (const d of [24, 17, 10]) await compra("Arroz", d);
    await accion(page, "casa.anadir_al_super", { area: casa.area, cosa: "Arroz", motivo: "prueba" });
    // todavía no toca
    for (const d of [14, 7, 1]) await compra("Pan", d);

    await page.goto(`/a/${casa.area}`);
    const lista = page.locator(".casa-super");
    const siempre = lista.locator(".super-siempre");
    await siempre.locator("summary").getByText("Lo de siempre (2)").waitFor();
    await siempre.locator("summary").click();
    await siempre.getByText("Leche").waitFor();
    await siempre.getByText("cada 7 días, hace 8").waitFor();
    await siempre.getByText("cada 7 días, hace 10").waitFor();
    assert.equal(await siempre.getByText("Arroz").count(), 0);
    assert.equal(await siempre.getByText("Pan").count(), 0);
    assert.equal(await siempre.getByRole("button", { name: "Agregar todo" }).count(), 1);
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/siempre-${vista.nombre}.png`, fullPage: true });

    const chicos = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".super-siempre .boton, .super-siempre summary")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => (e.textContent ?? "").trim()));
    assert.deepEqual(chicos, []);
    const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(ancho[0]! <= ancho[1]!, "sin desborde horizontal");

    // un toque agrega con la última cantidad y lugar, y sale de las sugerencias
    await siempre.getByRole("button", { name: "Agregar Leche" }).click();
    await page.locator(".aviso.ver").getByText("«Leche» añadido al súper").waitFor();
    await lista.getByRole("checkbox", { name: "Comprado: Leche" }).waitFor();
    await lista.getByText("Lo de siempre (1)").waitFor();
    assert.equal(await siempre.getByText("Leche").count(), 0);
    // deshacer la quita de la lista y la devuelve a las sugerencias
    await page.locator(".aviso.ver").getByRole("button", { name: "Deshacer" }).click();
    await lista.getByRole("checkbox", { name: "Comprado: Leche" }).waitFor({ state: "detached" });
    await lista.getByText("Lo de siempre (2)").waitFor();

    // todo junto
    await siempre.getByRole("button", { name: "Agregar todo" }).click();
    await page.locator(".aviso.ver").getByText("2 cosas añadidas").waitFor();
    await lista.getByRole("checkbox", { name: "Comprado: Jabón" }).waitFor();
    await siempre.waitFor({ state: "detached" });
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/siempre-${vista.nombre}-despues.png`, fullPage: true });
    await contexto.close();
  });
}
