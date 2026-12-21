import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CLAVE, type Entorno, delMenu, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("una sesión vencida a media pantalla pide entrar encima, sin perder lo escrito", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  const usuario = usuarioNuevo("vera");
  await registrarse(page, usuario);
  await page.getByRole("button", { name: "Crear mi primera área" }).click();

  // la sesión se pierde con el formulario abierto
  const formulario = page.getByRole("dialog", { name: "Nueva área" });
  await formulario.getByLabel("Nombre").fill("Casa de campo");
  await contexto.clearCookies();
  await formulario.getByRole("button", { name: "Crear área" }).click();

  const vencida = page.getByRole("dialog", { name: "Tu sesión venció" });
  await vencida.waitFor();
  assert.match((await vencida.getByRole("link", { name: "Otras formas de entrar" }).getAttribute("href")) ?? "", /^\/entrar\?volver=%2F$/);

  // con otra contraseña no entra, y lo dice
  await vencida.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await vencida.getByLabel("Contraseña").fill("una-clave-equivocada");
  await vencida.getByRole("button", { name: "Entrar" }).click();
  await vencida.getByRole("alert").waitFor();

  await vencida.getByLabel("Contraseña").fill(CLAVE);
  await vencida.getByRole("button", { name: "Entrar" }).click();
  await vencida.waitFor({ state: "hidden" });

  // el formulario sigue ahí con su texto y ahora sí guarda
  assert.equal(await formulario.getByLabel("Nombre").inputValue(), "Casa de campo");
  await formulario.getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  await page.getByRole("heading", { name: "Casa de campo", level: 1 }).waitFor();
  await contexto.close();
});

test("quien vuelve a entrar con otra cuenta no ve lo de la anterior", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  const otra = usuarioNuevo("rita");
  await registrarse(page, otra);
  await page.waitForURL("**/");
  await contexto.clearCookies();

  const usuario = usuarioNuevo("omar");
  await registrarse(page, usuario);
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Privada");
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  // la pantalla termina de cargar antes de que venza la sesión: una lectura aún en vuelo abriría el aviso por su cuenta y taparía el menú
  await page.getByRole("heading", { name: "Privada", level: 1 }).waitFor();
  await page.waitForLoadState("networkidle");

  // la sesión de omar vence; quien entra desde el aviso es rita
  await contexto.clearCookies();
  await delMenu(page, "Notas", "link");
  const vencida = page.getByRole("dialog", { name: "Tu sesión venció" });
  await vencida.getByLabel("Correo").fill(`${otra}@ejemplo.test`);
  await vencida.getByLabel("Contraseña").fill(CLAVE);
  // al irse de la pantalla de omar, ya no debe verse nada suyo (sessionStorage sobrevive a la recarga)
  await page.evaluate(() =>
    addEventListener("pagehide", () => sessionStorage.setItem("visible-al-salir", String(document.body.innerText.includes("Privada") && getComputedStyle(document.documentElement).visibility !== "hidden"))),
  );
  await vencida.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(`${entorno.url}/`);
  await page.getByRole("link", { name: otra, exact: true }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem("visible-al-salir")), "false", "lo de la cuenta anterior no se ve al cambiar de persona");
  assert.equal(await page.getByText("Privada").count(), 0, "las áreas de la cuenta anterior no se ven");
  await contexto.close();
});
