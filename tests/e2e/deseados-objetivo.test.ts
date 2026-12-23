import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Por comprar: «Avísame si baja a…» se pone, marca «Llegó a tu precio» al alcanzarse y se quita", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("objetivo"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const { area } = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio: await espacioPersonal(page), nombre: "Por comprar", motivo: "mi lista" });
  await accion(page, "deseados.desear", { area, cosa: "Audífonos", precio: "3000.00", motivo: "preparo la prueba" });

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Lo de hoy en Por comprar" });
  await panel.waitFor();
  await panel.getByRole("button", { name: "Anotar precio: Audífonos" }).click();
  await panel.locator(".des-editor").getByLabel("Avísame si baja a").fill("2500");
  await panel.getByRole("button", { name: "Guardar aviso" }).click();
  await panel.getByText(/Te aviso si baja a/).waitFor();
  assert.equal(await panel.getByText("Llegó a tu precio").count(), 0);

  // el precio lo anota la persona; al llegar al objetivo, la fila lo dice
  await accion(page, "deseados.anotar_precio", { area, deseado: "Audífonos", precio: "2500.00", motivo: "lo vi en oferta" });
  await page.reload();
  await panel.getByText("Llegó a tu precio").waitFor();

  await panel.getByRole("button", { name: "Anotar precio: Audífonos" }).click();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/objetivo.png` });
  await panel.getByRole("button", { name: "Quitar aviso" }).click();
  await panel.getByText("Llegó a tu precio").waitFor({ state: "detached" });
  assert.equal(await panel.getByText(/Te aviso si baja a/).count(), 0);
});
