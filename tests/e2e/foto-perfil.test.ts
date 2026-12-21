import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CLAVE, type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => { entorno = await levantar(); });
after(() => entorno?.parar());

test("subir una imagen desde Yo la muestra en el avatar de la barra", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("avatar"));
  await page.waitForURL("**/");
  await page.goto("/yo");
  const datos = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 320; c.height = 180;
    const x = c.getContext("2d")!; x.fillStyle = "#397"; x.fillRect(0, 0, 320, 180);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  await page.locator('input[type="file"]').setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: Buffer.from(datos, "base64") });
  await page.getByRole("button", { name: "Guardar foto" }).click();
  await page.getByRole("status").getByText("Foto guardada.").waitFor();
  const avatar = page.locator(".derecha .avatar img");
  await avatar.waitFor();
  await avatar.evaluate(img => new Promise<void>((resolve, reject) => {
    const image = img as HTMLImageElement;
    if (image.complete && image.naturalWidth) return resolve();
    image.onload = () => resolve(); image.onerror = () => reject(new Error("No cargó el avatar"));
  }));
  assert.equal(await avatar.evaluate(img => (img as HTMLImageElement).naturalWidth), 256);
  await contexto.close();
});
