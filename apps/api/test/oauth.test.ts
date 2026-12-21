import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";
import { politicaDeContenido } from "../src/politica.ts";

// El recorrido completo de OAuth para un cliente MCP: descubrimiento,
// registro dinámico, PKCE, consentimiento con áreas y nivel, canje, llamada a /mcp y revocación.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const REDIRECCION = "http://127.0.0.1:8765/callback";
const registry = createRegistry(acciones);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
let ana: { cookie: string; userId: string };
const ids = {} as Record<"casa" | "privada", string>;

async function pedir(ruta: string, o: { method?: string; json?: unknown; form?: Record<string, string>; cookie?: string; headers?: Record<string, string> } = {}) {
  const cuerpo = o.json !== undefined ? JSON.stringify(o.json) : o.form ? new URLSearchParams(o.form).toString() : undefined;
  const res = await app.request(ruta.startsWith("http") ? ruta : ORIGEN + ruta, {
    method: o.method ?? (cuerpo === undefined ? "GET" : "POST"),
    headers: { ...(o.json !== undefined ? { "content-type": "application/json" } : o.form ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: cuerpo,
    redirect: "manual",
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, headers: res.headers, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const accion = async (cookie: string, id: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${id}`, { json: body, cookie })).json;

const base64url = (b: Buffer) => b.toString("base64url");
/** Lo que haría un cliente MCP: se registra y prepara su PKCE. */
async function registrarCliente(nombre = "Cliente de prueba") {
  const r = await pedir("/api/auth/oauth2/register", { json: { client_name: nombre, redirect_uris: [REDIRECCION], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } });
  assert.equal(r.status, 201, r.texto);
  return r.json as { client_id: string; client_secret?: string };
}
const pkce = () => {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: base64url(createHash("sha256").update(verifier).digest()) };
};
const urlDeAutorizar = (clientId: string, challenge: string, extra: Record<string, string> = {}) => {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECCION, scope: "openid offline_access", state: "estado-1", code_challenge: challenge, code_challenge_method: "S256", resource: `${ORIGEN}/mcp`, ...extra });
  return `/api/auth/oauth2/authorize?${q}`;
};
/** El «oauth_query» que la librería firma y manda a la página a la que redirige. */
const consulta = (location: string) => new URL(location, ORIGEN).search.slice(1);

/** Hasta el código de autorización: la persona acepta en la pantalla de consentimiento con esas áreas. */
async function autorizar(clientId: string, challenge: string, areas: { area: string; nivel: string }[], nombre = "Cliente de prueba") {
  const inicio = await pedir(urlDeAutorizar(clientId, challenge), { cookie: ana.cookie });
  assert.equal(inicio.status, 302, inicio.texto);
  const destino = new URL(inicio.headers.get("location")!, ORIGEN);
  assert.equal(destino.pathname, "/integraciones/autorizar", "va a la pantalla de consentimiento");
  const hecho = await accion(ana.cookie, "nucleo.autorizar_agente", { cliente: clientId, nombre, areas });
  assert.ok(hecho.llave, JSON.stringify(hecho));
  const fin = await pedir("/api/auth/oauth2/consent", { json: { accept: true, oauth_query: consulta(destino.href) }, cookie: ana.cookie, headers: { origin: ORIGEN } });
  assert.equal(fin.status, 200, fin.texto);
  const vuelta = new URL(fin.json.url);
  assert.equal(`${vuelta.origin}${vuelta.pathname}`, REDIRECCION);
  assert.equal(vuelta.searchParams.get("state"), "estado-1");
  return { code: vuelta.searchParams.get("code")!, conexion: hecho.llave as string };
}
const canjear = (clientId: string, code: string, verifier: string) =>
  pedir("/api/auth/oauth2/token", { form: { grant_type: "authorization_code", code, redirect_uri: REDIRECCION, client_id: clientId, code_verifier: verifier, resource: `${ORIGEN}/mcp` } });

async function cliente(token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGEN}/mcp`), {
    fetch: async (url, init) => app.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${token}` } })),
  });
  const c = new Client({ name: "prueba-oauth", version: "1" });
  await c.connect(transport);
  return c;
}
async function herramienta(c: Client, name: string, args: unknown = {}) {
  const r = (await c.callTool({ name, arguments: args as Record<string, unknown> })) as { isError?: boolean; content: { text: string }[] };
  return { error: Boolean(r.isError), json: JSON.parse(r.content[0]!.text) };
}
const libroDe = async (area: string) => Number((await withActor(appDb, { userId: ana.userId }, (tx) => tx.query("select count(*) as n from ledger where area_id = $1", [area]))).rows[0].n);

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });
  const r = await pedir("/api/auth/sign-up/email", { json: { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba", name: "ana", username: "ana" }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
  assert.equal(r.status, 200, r.texto);
  ana = { cookie: r.cookie, userId: r.json.user.id };
  const personal = (await accion(ana.cookie, "nucleo.listar_espacios")).espacios[0].espacio;
  ids.casa = (await accion(ana.cookie, "nucleo.crear_area", { espacio: personal, nombre: "Casa", motivo: "m" })).area;
  const finanzas = (await accion(ana.cookie, "nucleo.crear_area", { espacio: personal, nombre: "Finanzas", motivo: "m" })).area;
  ids.privada = (await accion(ana.cookie, "nucleo.leer_notas", { area: finanzas })).areas[0].coleccion;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("sin credenciales, /mcp responde 401 con el desafío que lleva al descubrimiento", async () => {
  const r = await pedir("/mcp", { json: {}, headers: { accept: "application/json, text/event-stream" } });
  assert.equal(r.status, 401);
  const desafio = r.headers.get("www-authenticate") ?? "";
  assert.match(desafio, /^Bearer /);
  assert.ok(desafio.includes(`resource_metadata="${ORIGEN}/.well-known/oauth-protected-resource/mcp"`), desafio);
  // una llave que no existe recibe el mismo desafío, con el error
  const mala = await pedir("/mcp", { json: {}, headers: { authorization: `Bearer nodo_${"a".repeat(40)}` } });
  assert.equal(mala.status, 401);
  assert.match(mala.headers.get("www-authenticate") ?? "", /error="invalid_token".*resource_metadata=/);
  // la cookie de sesión no abre /mcp
  assert.equal((await pedir("/mcp", { json: {}, cookie: ana.cookie })).status, 401);
  // un token cualquiera que no es de aquí
  const falso = await pedir("/mcp", { json: {}, headers: { authorization: "Bearer eyJhbGciOiJSUzI1NiJ9.e30.xx" } });
  assert.equal(falso.status, 401);
  assert.match(falso.headers.get("www-authenticate") ?? "", /resource_metadata=/);
});

test("descubrimiento: el recurso protegido y el servidor de autorización, en las rutas que buscan los clientes", async () => {
  const recurso = await pedir("/.well-known/oauth-protected-resource/mcp");
  assert.equal(recurso.status, 200, recurso.texto);
  assert.equal(recurso.json.resource, `${ORIGEN}/mcp`);
  assert.deepEqual(recurso.json.authorization_servers, [`${ORIGEN}/api/auth`]);
  assert.deepEqual((await pedir("/.well-known/oauth-protected-resource")).json.resource, `${ORIGEN}/mcp`);

  // RFC 8414 con la ruta del emisor insertada, y la variante de OpenID
  const servidor = await pedir("/.well-known/oauth-authorization-server/api/auth");
  assert.equal(servidor.status, 200, servidor.texto);
  assert.equal(servidor.json.issuer, `${ORIGEN}/api/auth`);
  assert.equal(servidor.json.authorization_endpoint, `${ORIGEN}/api/auth/oauth2/authorize`);
  assert.equal(servidor.json.token_endpoint, `${ORIGEN}/api/auth/oauth2/token`);
  assert.equal(servidor.json.registration_endpoint, `${ORIGEN}/api/auth/oauth2/register`);
  assert.deepEqual(servidor.json.code_challenge_methods_supported, ["S256"]);
  assert.equal((await pedir("/.well-known/openid-configuration/api/auth")).json.issuer, `${ORIGEN}/api/auth`);
  assert.equal((await pedir("/api/auth/.well-known/openid-configuration")).json.issuer, `${ORIGEN}/api/auth`);
  // los scopes de áreas no existen: solo los de la librería
  assert.deepEqual([...servidor.json.scopes_supported].sort(), ["offline_access", "openid"]);
});

test("el recorrido completo: registro, PKCE, consentimiento con un área, canje, llamada a /mcp y revocación", async () => {
  const { client_id } = await registrarCliente();
  const { verifier, challenge } = pkce();
  // lo que la pantalla de consentimiento le pide a la librería para decir quién quiere entrar
  const publico = await pedir(`/api/auth/oauth2/public-client?client_id=${client_id}`, { cookie: ana.cookie });
  assert.equal(publico.json.client_name, "Cliente de prueba", publico.texto);

  // sin sesión, la autorización lleva a entrar, y la librería firma lo que manda
  const sin = await pedir(urlDeAutorizar(client_id, challenge));
  assert.equal(sin.status, 302);
  assert.equal(new URL(sin.headers.get("location")!, ORIGEN).pathname, "/entrar");

  const { code, conexion } = await autorizar(client_id, challenge, [{ area: ids.casa, nivel: "datos" }]);
  // un código sin su verificador no se canjea
  assert.equal((await canjear(client_id, code, base64url(randomBytes(32)))).status, 400);
  const token = await canjear(client_id, code, verifier);
  assert.equal(token.status, 200, token.texto);
  assert.equal(token.json.token_type, "Bearer");
  assert.ok(token.json.refresh_token, "offline_access da token de refresco");
  const acceso = token.json.access_token as string;
  assert.equal(acceso.split(".").length, 3, "es un JWT atado al recurso");

  // /mcp con el token: ve solo lo que se eligió en el consentimiento
  const c = await cliente(acceso);
  const quien = await herramienta(c, "quien_soy");
  assert.equal(quien.json.llave.tipo, "oauth");
  assert.equal(quien.json.llave.nombre, "Cliente de prueba");
  assert.deepEqual(quien.json.areas.map((a: any) => [a.nombre, a.nivel]), [["Casa", "datos"]]);
  const nombres = (await c.listTools()).tools.map((t) => t.name);
  assert.ok(nombres.includes("crear_registro") && !nombres.includes("crear_coleccion") && !nombres.includes("crear_llave"));

  // escribe una nota y queda a nombre de la conexión; no deja una regla; no ve el área que no se eligió
  const notas = await herramienta(c, "leer_notas");
  assert.deepEqual(notas.json.areas.map((a: any) => a.nombre), ["Casa"]);
  const antes = await libroDe(ids.casa);
  const nota = await herramienta(c, "crear_registro", { coleccion: notas.json.areas[0].coleccion, datos: { clase: "observacion", texto: "creada por OAuth" }, motivo: "prueba de OAuth" });
  assert.equal(nota.error, false, JSON.stringify(nota.json));
  const regla = await herramienta(c, "crear_registro", { coleccion: notas.json.areas[0].coleccion, datos: { clase: "regla", texto: "x" }, motivo: "m" });
  assert.equal(regla.json.error, "sin_permiso");
  assert.equal((await herramienta(c, "leer_registros", { coleccion: ids.privada })).json.error, "no_existe");
  assert.equal(await libroDe(ids.casa), antes + 1);
  const libro = await accion(ana.cookie, "nucleo.ver_libro", { area: ids.casa, llave: conexion });
  assert.deepEqual(libro.renglones.map((r: any) => r.autor), [{ persona: "ana", llave: "Cliente de prueba" }]);
  await c.close();

  // el token de refresco da otro token que sigue sirviendo
  const refrescado = await pedir("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", refresh_token: token.json.refresh_token, client_id, resource: `${ORIGEN}/mcp` } });
  assert.equal(refrescado.status, 200, refrescado.texto);
  const c2 = await cliente(refrescado.json.access_token);
  assert.equal((await herramienta(c2, "quien_soy")).error, false);
  await c2.close();

  // con la conexión vigente, otra autorización del mismo cliente no vuelve a preguntar
  const silenciosa = await pedir(urlDeAutorizar(client_id, pkce().challenge), { cookie: ana.cookie });
  assert.ok((silenciosa.headers.get("location") ?? "").startsWith(`${REDIRECCION}?code=`), silenciosa.headers.get("location") ?? "");

  // la persona revoca desde «Integraciones»: la siguiente llamada da 401 aunque el token siga firmado y vigente
  assert.equal((await accion(ana.cookie, "nucleo.revocar_llave", { llave: conexion })).llave, conexion);
  const tras = await pedir("/mcp", { json: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { authorization: `Bearer ${acceso}`, accept: "application/json, text/event-stream" } });
  assert.equal(tras.status, 401);
  assert.match(tras.headers.get("www-authenticate") ?? "", /resource_metadata=/);
  const trasRefresco = await pedir("/mcp", { json: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { authorization: `Bearer ${refrescado.json.access_token}`, accept: "application/json, text/event-stream" } });
  assert.equal(trasRefresco.status, 401);

  // volver a conectar el mismo cliente vuelve a pedir consentimiento aunque la librería recuerde el anterior
  const otra = await pedir(urlDeAutorizar(client_id, pkce().challenge), { cookie: ana.cookie });
  assert.equal(new URL(otra.headers.get("location")!, ORIGEN).pathname, "/integraciones/autorizar");
});

test("una conexión no supera a la persona: no se le da un área que no ve, y sin consentir no hay token", async () => {
  const { client_id } = await registrarCliente("Otro cliente");
  const { challenge } = pkce();
  const inicio = await pedir(urlDeAutorizar(client_id, challenge), { cookie: ana.cookie });
  const destino = new URL(inicio.headers.get("location")!, ORIGEN);
  const falsa = await accion(ana.cookie, "nucleo.autorizar_agente", { cliente: client_id, nombre: "Otro", areas: [{ area: "00000000-0000-7000-8000-000000000000", nivel: "leer" }] });
  assert.equal(falsa.error, "no_existe");
  // negar el consentimiento devuelve access_denied al cliente
  const negado = await pedir("/api/auth/oauth2/consent", { json: { accept: false, oauth_query: consulta(destino.href) }, cookie: ana.cookie, headers: { origin: ORIGEN } });
  assert.equal(new URL(negado.json.url).searchParams.get("error"), "access_denied");
  // el canje con un código inventado no sirve
  assert.equal((await canjear(client_id, "inventado", "x".repeat(43))).status, 400);
  // un código se canjea una sola vez; reusarlo anula lo que se emitió con él
  const uno = pkce();
  const { code } = await autorizar(client_id, uno.challenge, [{ area: ids.casa, nivel: "leer" }], "Otro cliente");
  const canje = await canjear(client_id, code, uno.verifier);
  assert.equal(canje.status, 200, canje.texto);
  assert.equal((await canjear(client_id, code, uno.verifier)).status, 400);
  const c = await cliente(canje.json.access_token);
  assert.equal((await herramienta(c, "quien_soy")).error, false, "el token ya emitido sigue valiendo hasta que se revoque la conexión");
  await c.close();
  assert.equal((await pedir("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", refresh_token: canje.json.refresh_token, client_id } })).status, 400);
  // un cliente sin PKCE no pasa
  const sinPkce = await pedir(`/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECCION, scope: "openid", state: "s", resource: `${ORIGEN}/mcp` })}`, { cookie: ana.cookie });
  assert.match(sinPkce.headers.get("location") ?? "", /error=invalid_request/);
  // una redirección que no se registró no se acepta
  const otraRedir = await pedir(urlDeAutorizar(client_id, challenge, { redirect_uri: "http://127.0.0.1:9999/otra" }), { cookie: ana.cookie });
  assert.ok(!(otraRedir.headers.get("location") ?? "").startsWith("http://127.0.0.1:9999"));
});

test("un token de otro recurso o sin ser de un cliente no abre /mcp; la política de contenido sigue sin permitir guiones en línea", async () => {
  const { client_id } = await registrarCliente("Tercero");
  // sin «resource» el token no queda atado a /mcp: no sirve ahí
  const { verifier, challenge } = pkce();
  const q = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECCION, scope: "openid", state: "estado-1", code_challenge: challenge, code_challenge_method: "S256" });
  const inicio = await pedir(`/api/auth/oauth2/authorize?${q}`, { cookie: ana.cookie });
  const destino = new URL(inicio.headers.get("location")!, ORIGEN);
  await accion(ana.cookie, "nucleo.autorizar_agente", { cliente: client_id, nombre: "Tercero", areas: [{ area: ids.casa, nivel: "leer" }] });
  const fin = await pedir("/api/auth/oauth2/consent", { json: { accept: true, oauth_query: consulta(destino.href) }, cookie: ana.cookie, headers: { origin: ORIGEN } });
  const code = new URL(fin.json.url).searchParams.get("code")!;
  const token = await pedir("/api/auth/oauth2/token", { form: { grant_type: "authorization_code", code, redirect_uri: REDIRECCION, client_id, code_verifier: verifier } });
  assert.equal(token.status, 200, token.texto);
  const r = await pedir("/mcp", { json: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { authorization: `Bearer ${token.json.access_token}`, accept: "application/json, text/event-stream" } });
  assert.equal(r.status, 401);

  // la política de las respuestas de OAuth es la de siempre, sin «unsafe-inline» para guiones
  for (const ruta of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server/api/auth", "/mcp"]) {
    const res = await pedir(ruta);
    assert.equal(res.headers.get("content-security-policy"), politicaDeContenido(), ruta);
  }
  assert.ok(!/script-src[^;]*unsafe-/.test(politicaDeContenido()));
});
