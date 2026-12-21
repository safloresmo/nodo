import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("un tope al abrir la sesión se espera solo y la página vuelve", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("lim"));
  await page.getByRole("button", { name: "Crear mi primera área" }).waitFor();

  const topar = (p: Page) => {
    let pendientes = 1;
    return p.route("**/api/v1/acciones/nucleo.quien_soy", (ruta) =>
      pendientes-- > 0
        ? ruta.fulfill({
            status: 429,
            headers: { "retry-after": "2" },
            json: { error: "limite", mensaje: "demasiadas acciones en un minuto: espera un momento" },
          })
        : ruta.fallback(),
    );
  };
  // en un navegador que ya la conoce, la página abre con lo guardado: la espera no se ve
  await topar(page);
  await page.reload();
  await page.getByRole("button", { name: "Crear mi primera área" }).waitFor({ timeout: 5_000 });
  assert.equal(await page.getByText("Hay muchas peticiones a la vez").count(), 0);

  // en uno con la sesión abierta pero sin nada guardado, se dice y se espera
  const nuevo = await entorno.contexto({ storageState: await contexto.storageState() });
  const otra = await nuevo.newPage();
  await topar(otra);
  await otra.goto("/");
  await otra.getByText("Hay muchas peticiones a la vez. Reintentando en").waitFor();
  await otra.getByRole("button", { name: "Reintentar ahora" }).waitFor();
  assert.equal(await otra.getByText("No se pudo cargar tu sesión").count(), 0);
  await otra.getByRole("button", { name: "Crear mi primera área" }).waitFor({ timeout: 15_000 });
  await nuevo.close();
  await contexto.close();
});
