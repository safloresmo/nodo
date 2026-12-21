import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("registrar una passkey en «Yo», cerrar sesión y entrar con ella", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  // un autenticador virtual: sin él, el navegador sin ventana no tiene a quién pedirle la llave
  const cdp = await contexto.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  const usuario = usuarioNuevo("paz");
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  await page.getByRole("link", { name: usuario }).click();
  await page.getByRole("link", { name: "Seguridad" }).click();
  await page.getByText("Aún no tienes ninguna passkey en tu cuenta.").waitFor();
  await page.getByRole("button", { name: "Registrar una passkey" }).click();
  await page.locator(".aviso.ver").getByText("Passkey registrada").waitFor();
  await page.getByText("Passkey de este dispositivo").waitFor();
  await page.getByRole("link", { name: "Perfil" }).click();

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.waitForURL("**/entrar");

  await page.getByRole("button", { name: "Entrar con passkey" }).click();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/");
  assert.equal(await page.getByRole("link", { name: usuario }).count(), 1);

  // la llave quedó guardada en el autenticador
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  assert.equal(credentials.length, 1);
  await contexto.close();
});
