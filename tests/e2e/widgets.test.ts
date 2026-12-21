import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("crear un widget desde Integraciones, pedir su .json y .txt, y revocarlo", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const { espacios } = await accion<{ espacios: { espacio: string; tipo: string }[] }>(page, "nucleo.listar_espacios", {});
  const { area } = await accion(page, "nucleo.crear_area", { espacio: espacios.find((e) => e.tipo === "personal")!.espacio, nombre: "Casa", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "prueba" });
  for (const cosa of ["leche", "pan"]) await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Casa", definicion: { bloques: [{ id: "cuantos", tipo: "cifra", opciones: { titulo: "Cosas por comprar", coleccion, operacion: "cuenta" } }] }, motivo: "prueba" });

  await page.goto("/integraciones/widgets");
  await page.getByRole("heading", { name: "Widgets", level: 1 }).waitFor();
  await page.getByText("Aún no tienes widgets").waitFor();
  await page.getByRole("button", { name: "Nuevo widget" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Área").selectOption({ index: 1 });
  await ficha.getByLabel("Bloque").locator("option", { hasText: "Cosas por comprar" }).waitFor({ state: "attached" });
  await ficha.getByRole("button", { name: "Crear widget" }).click();

  const enlace = await page.getByLabel(/Enlace «Cosas por comprar»/).inputValue();
  assert.match(enlace, /\/w\/nodo_w_[A-Za-z0-9]{40}\.json$/);
  await page.getByText("En Android, con KWGT").waitFor();
  assert.ok((await page.locator(".instrucciones pre", { hasText: "$wg(" }).first().innerText()).includes(`$wg("${enlace}", json, ".principal")$`));
  // iPhone: cargador sin el enlace, y el enlace aparte para «Parameter»; el QR del enlace
  await page.getByText("En el iPhone, con Scriptable").waitFor();
  const cargador = await page.locator(".copiable", { hasText: "Cargador para Scriptable" }).locator("pre").innerText();
  assert.ok(cargador.includes(`const SITIO = "${entorno.url}"`) && !cargador.includes("nodo_w_"));
  assert.equal(await page.locator(".copiable", { hasText: "Enlace para «Parameter»" }).locator("pre").innerText(), enlace);
  await page.getByLabel("Mostrar cifras de dinero en la pantalla de bloqueo").check();
  assert.equal(await page.locator(".copiable", { hasText: "Enlace para «Parameter»" }).locator("pre").innerText(), `${enlace} bloqueo`);
  assert.ok((await page.locator("svg.qr").count()) === 1 && (await page.locator("svg.qr").boundingBox())!.width > 150);
  assert.equal(await page.getByText("Como calendario suscrito").count(), 0, "una cifra no es un calendario");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "sin scroll horizontal con las instrucciones abiertas");
  await page.getByRole("button", { name: "Ya lo guardé" }).click();
  assert.equal(await page.getByLabel(/Enlace «/).count(), 0, "el enlace en claro no se vuelve a mostrar");
  await page.getByText("Cosas por comprar").first().waitFor();

  // el widget por HTTP, sin sesión
  const json = await fetch(enlace);
  assert.equal(json.status, 200);
  assert.equal(json.headers.get("referrer-policy"), "no-referrer");
  const cuerpo = (await json.json()) as any;
  assert.deepEqual([cuerpo.v, cuerpo.estado, cuerpo.tipo, cuerpo.principal, cuerpo.datos.valor], [1, "ok", "cifra", "2", 2]);
  const txt = await fetch(enlace.replace(/\.json$/, ".txt"));
  assert.equal(await txt.text(), "Cosas por comprar\n2\n");

  // revocar con confirmación: deja de servir y responde como un enlace que nunca existió
  await page.getByRole("button", { name: "Revocar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revocar" }).click();
  await page.getByText("Widget revocado").waitFor();
  const despues = await fetch(enlace);
  const falso = await fetch(`${entorno.url}/w/nodo_w_${"z".repeat(40)}.json`);
  assert.deepEqual([despues.status, await despues.text()], [404, await falso.text()]);
  await ctx.close();
});
