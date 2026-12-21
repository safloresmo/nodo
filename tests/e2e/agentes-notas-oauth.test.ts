import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { CLAVE, type Entorno, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const REDIRECCION = "http://127.0.0.1:8765/callback";

test("notas del área: la persona escribe reglas, el agente deja propuestas y no reglas, y el historial dice «llave · persona»", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  const usuario = usuarioNuevo("ana");
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
  const { token } = await accion(page, "nucleo.crear_llave", { nombre: "mandados", areas: [{ area, nivel: "definicion" }] });
  const llamar = async (ruta: string, entrada: unknown) => {
    const res = await fetch(`${entorno.url}/api/v1/acciones/${ruta}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(entrada) });
    return { status: res.status, cuerpo: (await res.json()) as any };
  };
  const { areas } = (await llamar("nucleo.leer_notas", { area })).cuerpo;

  // la persona escribe una regla desde el lugar de las notas en el área
  await page.goto(`/a/${area}`);
  await delMenu(page, "Notas", "link");
  await page.getByRole("heading", { name: "Notas" }).waitFor();
  await page.getByLabel("Nota", { exact: true }).fill("El súper se compra los sábados");
  await page.getByRole("button", { name: "Añadir nota" }).click();
  const reglas = page.getByRole("region", { name: /Reglas/ });
  await reglas.getByText("El súper se compra los sábados").waitFor();

  // el agente deja una propuesta; una regla no puede
  const propuesta = await llamar("nucleo.crear_registro", { coleccion: areas[0].coleccion, datos: { clase: "propuesta", texto: "Comprar los domingos" }, motivo: "creo que conviene" });
  assert.equal(propuesta.status, 200, JSON.stringify(propuesta.cuerpo));
  const regla = await llamar("nucleo.crear_registro", { coleccion: areas[0].coleccion, datos: { clase: "regla", texto: "Nunca comprar pan" }, motivo: "m" });
  assert.equal(regla.status, 403);
  await page.reload();
  const propuestas = page.getByRole("region", { name: /Propuestas/ });
  await propuestas.getByText("Comprar los domingos").waitFor();
  await propuestas.getByText(`mandados · ${usuario}`).waitFor();

  // la persona la aprueba: pasa a reglas
  await propuestas.getByRole("button", { name: "Aprobar como regla" }).click();
  await reglas.getByText("Comprar los domingos").waitFor();
  assert.equal(await propuestas.getByText("Comprar los domingos").count(), 0);

  // un registro que hizo el agente muestra su autor en el historial de la ficha
  const col = await llamar("nucleo.crear_coleccion", { area, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "lista del súper" });
  await llamar("nucleo.crear_registro", { coleccion: col.cuerpo.coleccion, datos: { cosa: "leche" }, motivo: "añadir leche", unidad: "pesos" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Casa", definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion: col.cuerpo.coleccion, campos: ["cosa"], limite: 20 } }] }, motivo: "que se vea" });
  await page.goto(`/a/${area}`);
  await page.getByRole("region", { name: "Súper" }).getByRole("button", { name: "leche" }).click();
  await page.getByRole("dialog").getByText("Historial", { exact: true }).click();
  await page.getByRole("dialog").getByText(`Creado · mandados · ${usuario}`).waitFor();
  await ctx.close();
});

test("OAuth: un cliente MCP se registra, la persona entra y elige áreas en el consentimiento, el cliente llama a /mcp y la revocación lo corta", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  const usuario = usuarioNuevo("lupe");
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  const personal = await espacioPersonal(page);
  await accion(page, "nucleo.crear_area", { espacio: personal, nombre: "Casa", motivo: "prueba" });
  await accion(page, "nucleo.crear_area", { espacio: personal, nombre: "Finanzas", motivo: "prueba" });

  // el cliente: descubre, se registra y arma su PKCE, como lo haría desde su máquina (sin cookies)
  const descubierto = (await (await fetch(`${entorno.url}/.well-known/oauth-protected-resource/mcp`)).json()) as { resource: string; authorization_servers: string[] };
  assert.equal(descubierto.resource, `${entorno.url}/mcp`);
  const registro = await fetch(`${entorno.url}/api/auth/oauth2/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Cliente e2e", redirect_uris: [REDIRECCION], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  assert.equal(registro.status, 201);
  const { client_id } = (await registro.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const autorizar = `${entorno.url}/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECCION, scope: "openid offline_access", state: "e2e", code_challenge: challenge, code_challenge_method: "S256", resource: `${entorno.url}/mcp` })}`;

  // la persona abre el enlace en un navegador sin sesión: entra y llega al consentimiento
  const navegador = await entorno.contexto();
  const p = await navegador.newPage();
  await p.route(`${new URL(REDIRECCION).origin}/**`, (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "listo" }));
  await p.goto(autorizar);
  await p.getByRole("heading", { name: "Entrar" }).waitFor();
  await p.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await p.getByLabel("Contraseña").fill(CLAVE);
  await p.getByRole("button", { name: "Entrar", exact: true }).click();
  await p.getByRole("heading", { name: /«Cliente e2e» quiere entrar a Nodo/ }).waitFor();
  assert.ok(await p.getByText("127.0.0.1:8765").first().isVisible(), "dice a dónde se conecta");
  assert.equal(await p.getByRole("button", { name: "Autorizar" }).isDisabled(), true, "sin elegir un área no se puede autorizar");
  assert.deepEqual(await p.getByLabel("Casa · ").locator("option").allInnerTexts(), ["Sin acceso", "Solo ver", "Ver y anotar", "Cambiar también la estructura"]);
  await p.getByLabel("Casa · ").selectOption("datos");
  await p.getByRole("button", { name: "Autorizar" }).click();
  await p.waitForURL(/127\.0\.0\.1:8765\/callback\?/);
  const vuelta = new URL(p.url());
  assert.equal(vuelta.searchParams.get("state"), "e2e");
  await navegador.close();

  // el cliente canjea el código y habla con /mcp
  const token = await fetch(`${entorno.url}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: vuelta.searchParams.get("code")!, redirect_uri: REDIRECCION, client_id, code_verifier: verifier, resource: `${entorno.url}/mcp` }),
  });
  assert.equal(token.status, 200);
  const acceso = ((await token.json()) as { access_token: string }).access_token;
  const mcp = new Client({ name: "e2e", version: "1" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${entorno.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${acceso}` } } }));
  const quien = JSON.parse(((await mcp.callTool({ name: "quien_soy", arguments: {} })) as { content: { text: string }[] }).content[0]!.text);
  assert.deepEqual(quien.areas.map((a: { nombre: string; nivel: string }) => [a.nombre, a.nivel]), [["Casa", "datos"]]);
  await mcp.close();

  // la conexión aparece en «Integraciones» y se revoca ahí: /mcp responde 401 con el desafío
  await page.goto("/integraciones/llaves");
  const fila = page.getByRole("link", { name: /Cliente e2e/ });
  await fila.getByText("Entró con tu cuenta").waitFor();
  await fila.click();
  await page.getByRole("button", { name: /^Revocar/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revocar" }).click();
  await page.getByText("Llave revocada").waitFor();
  const tras = await fetch(`${entorno.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${acceso}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  assert.equal(tras.status, 401);
  assert.match(tras.headers.get("www-authenticate") ?? "", /resource_metadata=/);
  await ctx.close();
});
