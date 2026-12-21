import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const llamar = async (token: string, ruta: string, entrada: unknown) => {
  const res = await fetch(`${entorno.url}/api/v1/acciones/${ruta}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(entrada) });
  return { status: res.status, cuerpo: (await res.json()) as any };
};

test("crear, editar áreas, comprobar el efecto por HTTP, rotar, revocar, ocultar y eliminar una llave", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "prueba" });
  const escribir = (token: string) => llamar(token, "nucleo.crear_registro", { coleccion, datos: { cosa: "leche" }, motivo: "añadir leche" });

  await page.goto("/integraciones/llaves");
  await page.getByRole("button", { name: "Crear llave" }).click();
  const nueva = page.getByRole("dialog");
  await nueva.getByLabel("Nombre").fill("mandados");
  await nueva.getByLabel("Casa · ").selectOption("leer");
  await nueva.getByRole("button", { name: "Crear llave" }).click();
  const token = await page.getByLabel("Llave «mandados»").inputValue();
  await page.getByRole("button", { name: "Ya la guardé" }).click();
  assert.equal((await escribir(token)).status, 403, "con «leer» no escribe");

  // editar: subir el nivel; la página dice qué cambia y el botón explica por qué está apagado
  await page.getByRole("link", { name: "Abrir «mandados»" }).click();
  const guardar = page.getByRole("button", { name: "Guardar", exact: true });
  assert.equal(await guardar.isDisabled(), true);
  await page.getByText("Aún no has cambiado nada.").waitFor();
  await page.getByLabel("Casa · ").selectOption("datos");
  await page.getByText("de solo ver a ver y anotar").waitFor();
  assert.equal(await guardar.isEnabled(), true);
  await guardar.click();
  await page.getByText("Cambios guardados", { exact: false }).waitFor();
  assert.equal((await escribir(token)).status, 200, "el mismo secreto escribe desde la siguiente petición");

  // bajarlo otra vez no cambia el secreto; el libro de la llave lo cuenta
  await page.getByLabel("Casa · ").selectOption("leer");
  // el aviso del guardado anterior puede seguir a la vista: se espera la respuesta de este guardado, no el texto ni otra lectura
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/acciones/nucleo.editar_llave") && r.ok()),
    page.getByRole("button", { name: "Guardar", exact: true }).click(),
  ]);
  await page.getByText("Cambios guardados", { exact: false }).waitFor();
  assert.equal((await escribir(token)).status, 403);
  assert.equal((await llamar(token, "nucleo.quien_soy", {})).status, 200);
  await page.reload();
  await page.getByText("Cambios a la llave").click();
  await page.getByText("Llave cambiada", { exact: false }).first().waitFor();

  // rotar: el secreto nuevo se muestra una vez y el anterior muere al instante
  await page.getByRole("button", { name: "Rotar el secreto de «mandados»" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Rotar" }).click();
  const rotado = await page.getByLabel("Llave «mandados»").inputValue();
  assert.notEqual(rotado, token);
  assert.equal((await llamar(token, "nucleo.quien_soy", {})).status, 401);
  assert.equal((await llamar(rotado, "nucleo.quien_soy", {})).status, 200);
  await page.getByRole("button", { name: "Ya la guardé" }).click();

  // revocar: la llave pasa a las revocadas, plegadas al final de Mis llaves
  await page.getByRole("button", { name: "Revocar «mandados»" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revocar" }).click();
  await page.getByText("Llave revocada").waitFor();
  assert.equal((await llamar(rotado, "nucleo.quien_soy", {})).status, 401);
  await page.locator("#contenido").getByRole("link", { name: /Volver a Mis llaves/ }).click();
  assert.equal(await page.getByRole("link", { name: "Abrir «mandados»" }).isVisible(), false, "las revocadas empiezan plegadas");
  await page.getByText("Revocadas (1)").click();
  await page.getByRole("link", { name: "Abrir «mandados»" }).click();

  // eliminar: confirmación fuerte con el nombre; el botón dice por qué está apagado
  await page.getByRole("button", { name: "Eliminar «mandados»" }).click();
  const fuerte = page.getByRole("dialog");
  const eliminar = fuerte.getByRole("button", { name: "Eliminar para siempre" });
  assert.equal(await eliminar.isDisabled(), true);
  await fuerte.getByText("El botón se enciende al escribir el nombre exacto.").waitFor();
  await fuerte.getByText("Se conserva").waitFor();
  await fuerte.getByLabel("Escribe «mandados» para confirmar").fill("mandados");
  await eliminar.click();
  await page.getByText("«mandados» eliminada").waitFor();
  await page.getByText("Aún no tienes llaves").waitFor();

  const admin = await entorno.base.admin();
  try {
    const { rows } = await admin.query("select token_hash, prefix, deleted_at is not null as eliminada, (select count(*) from key_grants g where g.key_id = k.id)::int as topes from agent_keys k where name = 'mandados'");
    assert.deepEqual(rows.map((r) => [r.token_hash, r.prefix, r.eliminada, r.topes]), [[null, null, true, 0]]);
  } finally {
    await admin.end();
  }
  // lo que hizo sigue en el libro con su nombre
  const libro = await accion<{ renglones: { autor: { llave: string | null } }[] }>(page, "nucleo.ver_libro", { area });
  assert.ok(libro.renglones.some((r) => r.autor.llave === "mandados"));
  await ctx.close();
});

test("en el teléfono la página de una llave y la confirmación de eliminar no se desbordan y sus controles miden 44 px", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("lupe"));
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Casa con un nombre bastante largo para probar", motivo: "prueba" });
  await accion(page, "nucleo.crear_llave", { nombre: "una llave con un nombre largo", areas: [{ area, nivel: "datos" }] });
  await page.goto("/integraciones/llaves");
  const sinDesborde = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(await sinDesborde(), "la lista no desborda");
  const renglon = page.getByRole("link", { name: /Abrir «/ });
  assert.ok((await renglon.evaluate((e) => e.getBoundingClientRect().height)) >= 44, "el renglón se toca fácil");
  await renglon.click();

  const guardar = page.getByRole("button", { name: "Guardar", exact: true });
  await guardar.waitFor();
  assert.ok(await sinDesborde(), "la página de la llave no desborda");
  const formulario = await page.locator("form.editar-llave").evaluate((f) => ({ campos: [...f.querySelectorAll("input:not([type=checkbox]), select")].map((c) => parseFloat(getComputedStyle(c).fontSize)), botones: [...f.querySelectorAll("button, summary")].map((b) => b.getBoundingClientRect().height) }));
  assert.ok(formulario.campos.every((t) => t >= 16), `campos a 16 px: ${formulario.campos}`);
  assert.ok(formulario.botones.every((h) => h >= 44), `botones del formulario: ${formulario.botones}`);
  for (const nombre of [/Rotar el secreto/, /Eliminar «/]) {
    const alto = await page.getByRole("button", { name: nombre }).first().evaluate((e) => e.getBoundingClientRect().height);
    assert.ok(alto >= 44, `${nombre}: alto ${alto}`);
  }
  await page.getByRole("button", { name: /Eliminar «/ }).click();
  const fuerte = page.getByRole("dialog");
  await fuerte.getByText("Se conserva").waitFor();
  assert.ok(await sinDesborde(), "la confirmación no desborda");
  assert.ok((await fuerte.getByRole("button", { name: "Eliminar para siempre" }).evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  await ctx.close();
});
