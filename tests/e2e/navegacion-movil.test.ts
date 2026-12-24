import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("en el teléfono cada pantalla empieza arriba, atrás restaura el scroll y los tableros no llenan el historial", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("nav"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Navega", motivo: "prueba" });
  const tableros: string[] = [];
  for (const nombre of ["Uno", "Dos", "Tres"]) tableros.push((await accion(page, "nucleo.crear_tablero", { area, nombre, definicion: { bloques: [] }, motivo: "prueba" })).tablero);

  // Yo con scroll -> Integraciones empieza arriba, y atrás restaura
  await page.goto("/yo");
  await page.getByRole("heading", { name: "Yo" }).waitFor();
  await page.evaluate(() => document.body.style.minHeight = "3000px");
  await page.evaluate(() => scrollTo(0, 400));
  await page.waitForFunction(() => scrollY > 300);
  const enlace = page.getByRole("link", { name: /Integraciones/ }).first();
  await enlace.scrollIntoViewIfNeeded();
  // el clic puede mover la página unos píxeles para destapar el enlace: se mide el scroll al clicar
  await page.evaluate(() => addEventListener("click", () => ((window as unknown as { antes: number }).antes = scrollY), { capture: true, once: true }));
  await enlace.click();
  await page.waitForURL("**/integraciones");
  await page.getByRole("heading", { name: "Integraciones" }).waitFor();
  const antes = await page.evaluate(() => (window as unknown as { antes: number }).antes);
  assert.equal(await page.evaluate(() => scrollY), 0);
  const atras = page.getByRole("link", { name: "Volver a Yo" });
  assert.ok((await atras.boundingBox())!.height >= 44);
  await page.goBack();
  await page.waitForURL("**/yo");
  await page.waitForFunction((n) => Math.abs(scrollY - n) < 2, antes);

  // recorrer tres tableros y hacer un atrás sale del área
  await page.goto("/yo");
  await page.goto(`/a/${area}/${tableros[0]}`);
  await page.getByRole("navigation", { name: "Tableros" }).getByRole("link", { name: "Tres" }).waitFor();
  for (const n of ["Dos", "Tres", "Uno"]) {
    await page.getByRole("navigation", { name: "Tableros" }).getByRole("link", { name: n }).click();
    await page.waitForURL(`**/a/${area}/${tableros[["Uno", "Dos", "Tres"].indexOf(n)]}`);
  }
  await page.goBack();
  await page.waitForURL("**/yo");

  // el título grande se esconde al bajar y la barra fija muestra el compacto
  await page.goto("/yo");
  await page.getByRole("heading", { name: "Yo" }).waitFor();
  const compacto = page.locator(".titulo-compacto");
  assert.equal(await compacto.evaluate((e) => getComputedStyle(e).visibility), "hidden");
  assert.ok((await page.locator(".barra-superior").boundingBox())!.height <= 48);
  await page.evaluate(() => { document.body.style.minHeight = "3000px"; scrollTo(0, 400); });
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".titulo-compacto")!).visibility === "visible");
  assert.equal(await compacto.textContent(), "Yo");

  // en Finanzas el título compacto aparece al bajar; tras Trabajo y Finanzas, «Recientes» ofrece Trabajo
  const trabajo = (await accion(page, "nucleo.crear_area", { espacio, nombre: "Trabajo", motivo: "prueba" })).area;
  const fin = (await accion(page, "finanzas.crear_finanzas", { espacio, motivo: "prueba" })).area;
  await page.goto(`/a/${trabajo}`);
  await page.getByRole("heading", { name: "Trabajo" }).waitFor();
  await page.goto(`/a/${fin}`);
  await page.getByRole("heading", { name: "Finanzas", level: 1 }).waitFor();
  await page.evaluate(() => (document.body.style.minHeight = "3000px"));
  await page.evaluate(() => scrollTo(0, 600));
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".titulo-compacto")!).visibility === "visible");
  assert.equal(await compacto.textContent(), "Finanzas");
  await page.getByRole("button", { name: "Áreas" }).click();
  const recientes = page.getByRole("region", { name: "Recientes" });
  await recientes.getByRole("link", { name: /^Trabajo/ }).waitFor();
  assert.equal(await recientes.getByRole("link", { name: /^Finanzas/ }).count(), 0);
  assert.ok((await recientes.getByRole("link").first().boundingBox())!.height >= 44);
  await contexto.close();
});

test("en pantalla ancha no se repite el nombre de la sección junto al logo", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 800 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("ancha"));
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Ancha", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await page.getByRole("heading", { name: "Ancha", level: 1 }).waitFor();
  await page.evaluate(() => (document.body.style.minHeight = "3000px"));
  await page.evaluate(() => scrollTo(0, 600));
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".titulo-compacto").isVisible(), false);
  await contexto.close();
});
