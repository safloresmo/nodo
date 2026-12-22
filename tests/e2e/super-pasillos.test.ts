import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { sembrarTodo } from "./datos-ricos.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

for (const ancho of [390, 1440]) {
  test(`la lista del súper se agrupa por pasillo a ${ancho}`, async () => {
    const movil = ancho < 700;
    const ctx = await entorno.contexto({ viewport: { width: ancho, height: movil ? 844 : 900 }, ...(movil ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    await registrarse(page, usuarioNuevo(`pasillos${ancho}`));
    await page.waitForURL("**/");
    const s = await sembrarTodo(page);
    await accion(page, "casa.convertir_area", { area: s.areas.casa, motivo: "prueba" });
    for (const cosa of ["Pañales", "Jitomates", "Papel de baño"]) await accion(page, "casa.anadir_al_super", { area: s.areas.casa, cosa, motivo: "prueba" });
    await page.goto(`${entorno.url}/a/${s.areas.casa}`);

    const lista = page.locator(".casa-super");
    await lista.getByRole("checkbox", { name: "Comprado: Pañales" }).waitFor();
    const boton = lista.getByRole("button", { name: "Por pasillo" });
    assert.equal(await boton.getAttribute("aria-pressed"), "false");

    await boton.click();
    await lista.getByRole("heading", { name: "Frutas y verduras" }).waitFor();
    await lista.getByRole("heading", { name: "Limpieza" }).waitFor();
    await lista.getByRole("heading", { name: "Higiene y farmacia" }).waitFor();
    assert.equal(await lista.getByRole("heading", { name: "Mascotas" }).count(), 0);
    assert.ok((await boton.boundingBox())!.height >= 44);
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/super-pasillos-${ancho}.png`, fullPage: true });

    // se recuerda al recargar y marcar sigue funcionando
    await page.reload();
    await lista.getByRole("heading", { name: "Limpieza" }).waitFor();
    await lista.getByRole("checkbox", { name: "Comprado: Jitomates" }).click();
    await page.locator(".aviso.ver").getByText("«Jitomates» comprado").waitFor();

    await lista.getByRole("button", { name: "Por pasillo" }).click();
    assert.equal(await lista.getByRole("heading", { name: "Limpieza" }).count(), 0);
  });
}
