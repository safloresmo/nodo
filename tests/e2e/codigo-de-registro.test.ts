import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CLAVE, type Entorno, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("la operadora genera un código y otra persona se registra con el enlace", async () => {
  const ctxAna = await entorno.contexto();
  const ana = await ctxAna.newPage();
  const usuarioAna = usuarioNuevo("ana");
  await registrarse(ana, usuarioAna);
  await ana.waitForURL("**/");

  // sin ser operadora, la sección no existe
  await ana.goto("/yo");
  await ana.getByRole("heading", { name: "Tu cuenta" }).waitFor();
  assert.equal(await ana.getByRole("heading", { name: "Invitar a Nodo" }).count(), 0);

  const admin = await entorno.base.admin();
  await admin.query("update profiles set is_operator = true where username = $1", [usuarioAna]);
  await admin.end();
  await ana.goto("/yo/operador");

  const seccion = ana.locator("section.hoja").filter({ has: ana.getByRole("heading", { name: "Invitar a Nodo", exact: true }) });
  await seccion.getByText("Aún no has generado códigos").waitFor();
  await seccion.getByRole("button", { name: "Generar código" }).click();
  await ana.getByRole("button", { name: "Generar", exact: true }).click();
  const codigo = await seccion.getByLabel("Código de registro").inputValue();
  assert.match(codigo, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
  await seccion.getByText("Abierto · 0 de 1 usos").waitFor();

  const ctxBeto = await entorno.contexto();
  const beto = await ctxBeto.newPage();
  const usuario = usuarioNuevo("beto");
  await beto.goto(`/registro?codigo=${encodeURIComponent(codigo)}`);
  assert.equal(await beto.getByLabel("Código de invitación").inputValue(), codigo);
  await beto.getByLabel("Nombre", { exact: true }).fill(usuario);
  await beto.getByLabel("Nombre de usuario").fill(usuario);
  await beto.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await beto.getByLabel("Contraseña").fill(CLAVE);
  await beto.getByRole("button", { name: "Crear cuenta" }).click();
  await beto.waitForURL("**/");

  // el código ya no sirve para una tercera persona
  await ana.reload();
  await seccion.getByText("Agotado · 1 de 1 usos").waitFor();
  const ctxCaro = await entorno.contexto();
  const caro = await ctxCaro.newPage();
  const otro = usuarioNuevo("caro");
  await caro.goto(`/registro?codigo=${encodeURIComponent(codigo)}`);
  await caro.getByLabel("Nombre", { exact: true }).fill(otro);
  await caro.getByLabel("Nombre de usuario").fill(otro);
  await caro.getByLabel("Correo").fill(`${otro}@ejemplo.test`);
  await caro.getByLabel("Contraseña").fill(CLAVE);
  await caro.getByRole("button", { name: "Crear cuenta" }).click();
  await caro.getByRole("alert").waitFor();
  assert.match(caro.url(), /\/registro/);

  // un código nuevo se puede revocar con confirmación
  await seccion.getByRole("button", { name: "Generar código" }).click();
  await ana.getByRole("button", { name: "Generar", exact: true }).click();
  await seccion.getByText("Abierto · 0 de 1 usos").waitFor();
  await seccion.getByRole("button", { name: "Revocar" }).click();
  await ana.getByRole("button", { name: "Revocar", exact: true }).last().click();
  await seccion.getByText("Revocado · 0 de 1 usos").waitFor();
  await Promise.all([ctxAna.close(), ctxBeto.close(), ctxCaro.close()]);
});
