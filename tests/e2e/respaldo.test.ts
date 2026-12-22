import { after, before, test } from "node:test";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("si el código de una pantalla no baja, se dice, y al volver al inicio todo sigue", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("respaldo"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.route(/\/assets\/Yo-.*\.js$/, (r) => r.abort());
  await page.getByRole("link", { name: "Yo", exact: true }).click();
  await page.getByRole("alert").getByRole("button", { name: "Volver a cargar" }).waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/respaldo.png` });
  await page.getByRole("link", { name: "Inicio", exact: true }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await ctx.close();
});
