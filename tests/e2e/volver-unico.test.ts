import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El «‹ Yo» de una pantalla de segundo nivel sale una sola vez: en la barra en teléfono, sobre el título en escritorio.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

for (const [nombre, viewport] of [["teléfono", { width: 390, height: 844 }], ["escritorio", { width: 1440, height: 900 }]] as const) {
  test(`en ${nombre} el volver se ve una sola vez`, async () => {
    const contexto = await entorno.contexto({ viewport });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("vol"));
    await page.getByRole("heading", { name: "Inicio" }).waitFor();
    await page.goto("/yo/seguridad");
    await page.getByRole("heading", { name: "Yo" }).waitFor();
    await page.waitForTimeout(300);
    const visibles = await page.locator("a.atras").evaluateAll((as) => as.filter((a) => (a as HTMLElement).offsetParent !== null).length);
    assert.equal(visibles, 1);
    await contexto.close();
  });
}
