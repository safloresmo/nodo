import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ finanzasDeInicio: true });
});
after(() => entorno?.parar());

test("una cuenta nueva llega a una lista que ya sirve con un clic, y abrir un área no repite lecturas", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("mia"));
  // la cuenta ya trae Finanzas: la primera área propia se crea desde «Nueva área»
  await page.getByRole("button", { name: "Nueva área", exact: true }).click();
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

test("una cuenta nueva abre Inicio con Finanzas ya creada, y no hay otra al volver a entrar", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("lia"));
  await page.getByRole("link", { name: "Finanzas" }).first().waitFor();
  await page.reload();
  await page.getByRole("link", { name: "Finanzas" }).first().waitFor();
  const { areas } = await accion<{ areas: { modulo: string }[] }>(page, "nucleo.listar_areas", {});
  assert.equal(areas.filter((a) => a.modulo === "finanzas").length, 1);
  await contexto.close();
});
