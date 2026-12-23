import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("una cuenta nueva llega a una lista que ya sirve con un clic, y abrir un área no repite lecturas", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("mia"));
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Casa");
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);

  await page.getByText("Esta área aún no tiene tableros.").waitFor();
  await page.getByRole("button", { name: "Empezar con una lista" }).click();
  const ficha = page.getByRole("dialog", { name: "Empezar con una lista" });
  await ficha.getByLabel("Nombre de la lista").fill("Súper de la semana");
  await ficha.getByRole("button", { name: "Crear lista" }).click();
  const lista = page.locator('section[aria-label="Súper de la semana"], section.sin-datos');
  await lista.getByText("Todavía no hay registros.").waitFor();
  await lista.getByRole("button", { name: "Añadir" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("leche");
  await page.getByRole("dialog").getByRole("button", { name: "Añadir" }).click();
  await lista.getByRole("checkbox", { name: "Hecho: leche" }).check();
  await page.locator(".aviso.ver").getByText("Registro cambiado").waitFor();

  // abrir el área de cero: cada lectura una sola vez
  const pedidas: string[] = [];
  page.on("request", (r) => r.url().includes("/api/v1/acciones/") && pedidas.push(r.url().split("/acciones/")[1]!));
  await page.reload();
  await page.getByRole("region", { name: "Súper de la semana" }).getByRole("button", { name: "leche" }).waitFor();
  const repetidas = pedidas.filter((a, i) => pedidas.indexOf(a) !== i);
  assert.deepEqual(repetidas, [], `lecturas repetidas: ${pedidas.join(", ")}`);
  // cinco lecturas de siempre y la del estado de la cuenta (guardia del borrado)
  assert.ok(pedidas.length <= 6, `se hicieron ${pedidas.length} llamadas: ${pedidas.join(", ")}`);
  assert.equal(pedidas.filter((a) => a === "nucleo.listar_areas").length, 1);
  await contexto.close();
});
