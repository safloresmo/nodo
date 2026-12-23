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
  test(`hacer ahora se agrupa por cuarto, primero el más urgente, y se acuerda de la elección (${vista.nombre})`, async () => {
    const contexto = await entorno.contexto(vista.opciones);
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("cuartos"));
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const casa = await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "prueba" });
    const quehacer = (tarea: string, cada_dias: number, dias: number, cuarto: string) => accion(page, "casa.definir_quehacer", { area: casa.area, tarea, cada_dias, responsable: "yo", proxima: hace(dias), cuarto, motivo: "prueba" });
    await quehacer("Limpiar el refri", 30, 1, "Cocina");
    await quehacer("Limpiar el baño", 7, 3, "Baño");
    await quehacer("Regar las plantas", 3, 0, "Patio");
    await quehacer("Lavar los trastes", 1, 1, "Cocina");

    await page.goto(`/a/${casa.area}`);
    const bloque = page.locator(".casa-bloque", { has: page.getByRole("heading", { name: "Hacer ahora" }) });
    await bloque.getByText("Lavar los trastes").waitFor();
    const filas = () => bloque.locator(".casa-texto").evaluateAll((l) => l.map((e) => (e.firstChild?.textContent ?? "").trim()));
    assert.deepEqual(await filas(), ["Lavar los trastes", "Limpiar el baño", "Limpiar el refri", "Regar las plantas"], "por urgencia, como siempre");
    assert.equal(await bloque.locator("h3").count(), 0);

    await bloque.getByRole("button", { name: "Por cuarto" }).click();
    assert.deepEqual(await bloque.locator("h3").allTextContents(), ["Cocina", "Baño", "Patio"], "primero el cuarto con lo más urgente");
    assert.deepEqual(await filas(), ["Lavar los trastes", "Limpiar el refri", "Limpiar el baño", "Regar las plantas"], "dentro de cada cuarto, lo más urgente primero");
    if (CAPTURAS) await page.waitForTimeout(400); // que acabe la transición de los botones
    if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/cuartos-${vista.nombre}.png`, fullPage: true });

    const chicos = await bloque.locator(".casa-vista-par .boton").evaluateAll((l) => l.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.textContent));
    assert.deepEqual(chicos, []);
    const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(ancho[0]! <= ancho[1]!, "sin desborde horizontal");

    // la elección se recuerda al volver
    await page.reload();
    await bloque.getByRole("button", { name: "Por cuarto" }).waitFor();
    assert.equal(await bloque.getByRole("button", { name: "Por cuarto" }).getAttribute("aria-pressed"), "true");
    assert.deepEqual(await bloque.locator("h3").allTextContents(), ["Cocina", "Baño", "Patio"]);
    await bloque.getByRole("button", { name: "Por urgencia" }).click();
    assert.equal(await bloque.locator("h3").count(), 0);
    await contexto.close();
  });
}

test("con un solo cuarto no hay selector", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("uncuarto"));
  await page.waitForURL("**/");
  const casa = await accion<{ area: string }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  for (const tarea of ["Lavar los trastes", "Limpiar el refri"]) await accion(page, "casa.definir_quehacer", { area: casa.area, tarea, cada_dias: 2, responsable: "yo", proxima: hace(1), cuarto: "Cocina", motivo: "prueba" });
  await page.goto(`/a/${casa.area}`);
  await page.getByText("Lavar los trastes").first().waitFor();
  assert.equal(await page.getByRole("button", { name: "Por cuarto" }).count(), 0);
  await contexto.close();
});
