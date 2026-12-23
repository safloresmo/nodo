import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("crear una llave, usarla, ver lo que hizo, deshacerlo y revocarla", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const { espacios } = await accion<{ espacios: { espacio: string; tipo: string }[] }>(page, "nucleo.listar_espacios", {});
  const { area } = await accion(page, "nucleo.crear_area", { espacio: espacios.find((e) => e.tipo === "personal")!.espacio, nombre: "Casa", motivo: "prueba" });

  // la página de la API pinta la dirección del servidor y el ejemplo
  await page.goto("/integraciones/api");
  await page.getByRole("heading", { name: "Servidor MCP" }).waitFor();
  await page.locator("h2#int-api").waitFor();
  assert.equal(await page.locator("pre").first().innerText(), `${entorno.url}/mcp`);
  assert.match(await page.locator("pre", { hasText: "curl -X POST" }).innerText(), /curl -X POST .*Authorization: Bearer/s);
  assert.equal(await page.locator("pre", { hasText: "/api/docs" }).first().innerText(), `${entorno.url}/api/docs`);

  // la llave se crea desde el índice: nombre y un nivel por área, nunca por encima del propio
  await page.goto("/integraciones");
  await page.getByRole("button", { name: "Crear llave" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Nombre").fill("mandados");
  assert.deepEqual(await ficha.getByLabel("Casa · ").locator("option").allInnerTexts(), ["Sin acceso", "Solo ver", "Ver y anotar", "Cambiar también la estructura"]);
  await ficha.getByLabel("Casa · ").selectOption("definicion");
  await ficha.getByRole("button", { name: "Crear llave" }).click();
  const token = await page.getByLabel("Llave «mandados»").inputValue();
  assert.match(token, /^nodo_/);
  await page.getByRole("button", { name: "Ya la guardé" }).click();
  await page.getByRole("link", { name: /Mis llaves/ }).click();
  await page.getByText("mandados").first().waitFor();
  assert.equal(await page.getByLabel(/Llave «mandados»/).count(), 0, "la llave en claro no se vuelve a mostrar");

  // el agente, por HTTP con la llave
  const llamar = async (ruta: string, entrada: unknown) => {
    const res = await fetch(`${entorno.url}/api/v1/acciones/${ruta}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(entrada) });
    return { status: res.status, cuerpo: (await res.json()) as any };
  };
  const col = await llamar("nucleo.crear_coleccion", { area, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "lista del súper" });
  assert.equal(col.status, 200, JSON.stringify(col.cuerpo));
  const reg = await llamar("nucleo.crear_registro", { coleccion: col.cuerpo.coleccion, datos: { cosa: "leche" }, motivo: "añadir leche", unidad: "pesos" });
  assert.equal(reg.status, 200, JSON.stringify(reg.cuerpo));

  // qué hizo: el renglón aparece y se deshace desde la web
  await page.getByRole("link", { name: "Abrir «mandados»" }).click();
  await page.getByRole("heading", { name: "Qué hizo" }).waitFor();
  const renglon = page.locator("li.fila", { hasText: "añadir leche" });
  await renglon.waitFor();
  await renglon.getByRole("button", { name: "Deshacer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deshacer" }).click();
  await page.getByText("Cambio deshecho").waitFor();
  await renglon.getByText("deshecho", { exact: false }).waitFor();
  const { registros } = await accion<{ registros: unknown[] }>(page, "nucleo.leer_registros", { coleccion: col.cuerpo.coleccion });
  assert.equal(registros.length, 0, "el registro quedó archivado");

  // revocar con confirmación; después la llave ya no sirve ni en la API ni en /mcp
  await page.getByRole("button", { name: "Revocar «mandados»" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revocar" }).click();
  await page.getByText("Llave revocada").waitFor();
  await page.getByText(/· Revocada ·/).waitFor();
  assert.equal((await llamar("nucleo.quien_soy", {})).status, 401);
  const mcp = await fetch(`${entorno.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
  assert.equal(mcp.status, 401);
  await ctx.close();
});

test("por aprobar: lo que pide un agente se aprueba aquí, y si el saldo cambió lo dice y se aprueba otra vez", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("aprueba"));
  await page.waitForURL("**/");
  const { area, colecciones } = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "prueba" });
  await accion(page, "nucleo.crear_registro", { coleccion: colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "10000.00", motivo: "arranque" });
  const { token } = await accion(page, "nucleo.crear_llave", { nombre: "mandados", areas: [{ area, nivel: "datos" }] });
  const pagar = async () => {
    const res = await fetch(`${entorno.url}/api/v1/acciones/finanzas.registrar_movimiento`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ area, cuenta: "Nómina", monto: "6000.00", concepto: "Anticipo", motivo: "un gasto grande" }) });
    return { status: res.status, cuerpo: (await res.json()) as any };
  };
  const hoja = page.getByRole("region", { name: "Por aprobar" });
  assert.equal((await pagar()).status, 400);
  await page.goto("/integraciones");
  await hoja.getByText("Anticipo").waitFor();
  await hoja.getByText("por 3 días", { exact: false }).waitFor();
  assert.equal(await hoja.getByText("Cambió desde que se pidió").count(), 0);
  await hoja.getByRole("button", { name: "Aprobar" }).click();
  await hoja.waitFor({ state: "detached" });

  // entre la aprobación y la llamada se movió la cuenta: no pasa y se vuelve a pedir, con lo que cambió
  await accion(page, "finanzas.registrar_movimiento", { area, cuenta: "Nómina", monto: "1000.00", concepto: "Súper", clase: "gasto", motivo: "súper" });
  assert.equal((await pagar()).status, 400);
  await page.reload();
  await hoja.getByText("Cambió desde que se pidió: el saldo de «Nómina» era 10,000.00 y ahora es 9,000.00.").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nada se sale a 390 px");
  await hoja.getByRole("button", { name: "Aprobar" }).click();
  await hoja.waitFor({ state: "detached" });
  const hecho = await pagar();
  assert.equal(hecho.cuerpo.saldo, "3000.00", JSON.stringify(hecho));
  await ctx.close();
});

test("en el teléfono las páginas no se desbordan y los controles miden 44 px", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("lupe"));
  await page.waitForURL("**/");
  const sinDesborde = async (que: string) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${que}: sin scroll horizontal`);
  await page.goto("/integraciones/llaves");
  await page.getByText("Aún no tienes llaves").waitFor();
  await sinDesborde("mis llaves");
  const alto = await page.getByRole("button", { name: "Crear llave" }).evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(alto >= 44, `alto ${alto}`);

  // la guía por asistente vive en la página de la API: Claude con sus dos caminos y las direcciones de este servidor
  await page.goto("/integraciones/api");
  const claude = page.locator("details.cliente-guia", { hasText: "Claude (web, escritorio y móvil)" });
  await claude.locator("summary").click();
  await claude.getByRole("heading", { name: "Con inicio de sesión (recomendado)" }).waitFor();
  await claude.getByRole("heading", { name: "Con llave" }).waitFor();
  assert.ok((await claude.innerText()).includes(`${entorno.url}/mcp`), "los pasos llevan la dirección de este servidor");
  await sinDesborde("la guía abierta");
  assert.ok((await claude.locator("summary").evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  const codigo = page.locator("details.cliente-guia", { hasText: "Claude Code" });
  await codigo.locator("summary").click();
  assert.match(await codigo.locator("pre").first().innerText(), /claude mcp add --transport http nodo http/);
  await sinDesborde("con un comando largo");
  await ctx.close();
});

test("asistentes y herramientas: cada uno con su página, su botón o comando y si necesita llave", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("rosa"));
  await page.waitForURL("**/");
  await page.goto("/integraciones/asistentes/claude");
  await page.getByRole("heading", { name: "Claude y Claude Duet", level: 1 }).waitFor();
  await page.getByText("No necesitas llave").waitFor();
  assert.equal(await page.getByRole("button", { name: /Crear llave para/ }).count(), 0);
  const abrir = page.getByRole("link", { name: /Añadir a Claude/ });
  assert.equal(await abrir.getAttribute("href"), `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Nodo&connectorUrl=${encodeURIComponent(`${entorno.url}/mcp`)}`);
  assert.equal(await abrir.getAttribute("target"), "_blank");

  // uno que puede pedir llave la crea ahí mismo, con su nombre puesto
  await page.goto("/integraciones/asistentes/grok");
  await page.getByRole("button", { name: "Crear llave para Grok y Grok Bot" }).click();
  assert.equal(await page.getByRole("dialog").getByLabel("Nombre").inputValue(), "Grok y Grok Bot");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();

  await page.goto("/integraciones/programacion/cursor");
  const href = (await page.getByRole("link", { name: "Añadir a Cursor" }).getAttribute("href"))!;
  assert.deepEqual(JSON.parse(Buffer.from(href.split("config=")[1]!.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString()), { url: `${entorno.url}/mcp` });
  await page.goto("/integraciones/programacion/codex");
  assert.equal(await page.locator("pre", { hasText: "codex mcp add" }).innerText(), `codex mcp add nodo --url ${entorno.url}/mcp`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "sin scroll horizontal");
  await ctx.close();
});
