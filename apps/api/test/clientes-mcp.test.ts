import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, shortName } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// Clientes simulados que se portan como los reales en lo que importa para conectarse:
// el registro, la redirección, el método de autenticación, los alcances, el recurso y las cabeceras de cada uno.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const registry = createRegistry(acciones);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
let ana: { cookie: string };
let casa = "";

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
const accion = async (id: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${id}`, { json: body, cookie: ana.cookie })).json;
const MCP = { accept: "application/json, text/event-stream" };
const rpc = (id: number, method: string, params: unknown = {}) => ({ jsonrpc: "2.0", id, method, params });

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });
  const r = await pedir("/api/auth/sign-up/email", { json: { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba", name: "ana", username: "ana" }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
  assert.equal(r.status, 200, r.texto);
  ana = { cookie: r.cookie };
  const personal = (await accion("nucleo.listar_espacios")).espacios[0].espacio;
  casa = (await accion("nucleo.crear_area", { espacio: personal, nombre: "Casa", motivo: "m" })).area;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("CORS: un cliente de navegador de claude.ai o chatgpt.com lee los metadatos, se registra y llega a /mcp; una página cualquiera no", async () => {
  for (const origen of ["https://claude.ai", "https://chatgpt.com", "http://localhost:6274"]) {
    for (const ruta of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server/api/auth", "/.well-known/openid-configuration/api/auth"]) {
      const res = await pedir(ruta, { headers: { origin: origen } });
      assert.equal(res.headers.get("access-control-allow-origin"), "*", `${origen} ${ruta}`);
    }
    for (const [ruta, metodo] of [["/api/auth/oauth2/register", "POST"], ["/api/auth/oauth2/token", "POST"]] as const) {
      const pre = await pedir(ruta, { method: "OPTIONS", headers: { origin: origen, "access-control-request-method": metodo, "access-control-request-headers": "content-type" } });
      assert.equal(pre.status, 204, `${origen} ${ruta}`);
      assert.equal(pre.headers.get("access-control-allow-origin"), "*");
    }
    const pre = await pedir("/mcp", { method: "OPTIONS", headers: { origin: origen, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type,mcp-protocol-version" } });
    assert.equal(pre.status, 204, origen);
    assert.equal(pre.headers.get("access-control-allow-origin"), origen);
    const permitidas = (pre.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    for (const h of ["authorization", "content-type", "mcp-protocol-version"]) assert.ok(permitidas.includes(h), `${origen}: falta ${h}`);
    // el navegador debe poder leer el desafío del 401
    const sin = await pedir("/mcp", { json: rpc(1, "initialize"), headers: { ...MCP, origin: origen } });
    assert.equal(sin.status, 401);
    assert.equal(sin.headers.get("access-control-allow-origin"), origen);
    assert.match(sin.headers.get("access-control-expose-headers") ?? "", /www-authenticate/i);
  }
  // otra página no recibe permiso, y su petición con cuerpo se rechaza
  const mala = "https://pagina-cualquiera.example";
  const pre = await pedir("/mcp", { method: "OPTIONS", headers: { origin: mala, "access-control-request-method": "POST" } });
  assert.equal(pre.headers.get("access-control-allow-origin"), null);
  assert.equal((await pedir("/mcp", { json: rpc(1, "initialize"), headers: { ...MCP, origin: mala } })).status, 403);
  // los metadatos no dan acceso a nada, pero el introspect y la sesión no se abren a otras páginas
  assert.equal((await pedir("/api/auth/oauth2/introspect", { method: "OPTIONS", headers: { origin: "https://claude.ai", "access-control-request-method": "POST" } })).headers.get("access-control-allow-origin"), null);
});

test("las páginas de entrar y consentir no cortan el vínculo con la ventana del asistente que las abrió; el resto sigue aislado", async () => {
  for (const ruta of ["/entrar", "/integraciones/autorizar"]) assert.equal((await pedir(ruta)).headers.get("cross-origin-opener-policy"), "unsafe-none", ruta);
  for (const ruta of ["/", "/integraciones", "/mcp"]) assert.equal((await pedir(ruta)).headers.get("cross-origin-opener-policy"), "same-origin", ruta);
  // lo demás de la política de contenido no cambia: sin marcos ajenos ni guiones en línea
  const csp = (await pedir("/integraciones/autorizar")).headers.get("content-security-policy") ?? "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*unsafe-/);
});

test("un cliente de la especificación de 2025-03-26 busca los metadatos en la raíz, sin leer el recurso protegido", async () => {
  for (const ruta of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
    const res = await pedir(ruta);
    assert.equal(res.status, 200, ruta);
    assert.equal(res.json.registration_endpoint, `${ORIGEN}/api/auth/oauth2/register`);
    assert.equal(res.json.token_endpoint, `${ORIGEN}/api/auth/oauth2/token`);
    assert.deepEqual(res.json.code_challenge_methods_supported, ["S256"]);
    assert.ok(res.json.token_endpoint_auth_methods_supported.includes("none"), "clientes públicos sin secreto");
  }
});

test("la dirección con barra final (/mcp/) responde igual que /mcp", async () => {
  const sin = await pedir("/mcp/", { json: rpc(1, "initialize"), headers: MCP });
  assert.equal(sin.status, 401);
  assert.match(sin.headers.get("www-authenticate") ?? "", /resource_metadata=/);
  const llave = (await accion("nucleo.crear_llave", { nombre: "barra", areas: [{ area: casa, nivel: "leer" }] })).token as string;
  const con = await pedir("/mcp/", { json: rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } }), headers: { ...MCP, authorization: `Bearer ${llave}` } });
  assert.equal(con.status, 200, con.texto);
  assert.equal((await pedir("/mcp/", { method: "OPTIONS", headers: { origin: "https://claude.ai", "access-control-request-method": "POST" } })).status, 204);
});

test("una llave puesta tras /mcp/ no abre nada, el error dice dónde va y la ruta no llega a los registros", async () => {
  const llave = `nodo_${"a".repeat(40)}`;
  const lineas: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lineas.push(a.join(" "));
  const registrada = createApp({ pool: appDb, auth, registry, origin: ORIGEN, registro: true });
  try {
    for (const metodo of ["POST", "GET"]) {
      const res = await registrada.request(`${ORIGEN}/mcp/${llave}`, { method: metodo, headers: MCP, body: metodo === "POST" ? JSON.stringify(rpc(1, "initialize")) : undefined });
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("content-type")?.startsWith("application/json"), true, "JSON, no la página de la web");
      assert.match(((await res.json()) as { mensaje: string }).mensaje, /cabecera Authorization/);
    }
  } finally {
    console.log = log;
  }
  assert.ok(lineas.length >= 2 && lineas.every((l) => !l.includes(llave) && l.includes("/mcp/…")), lineas.join("\n"));
});

// Lo que manda cada cliente real al registrarse y al autorizar.
const PERFILES = [
  { nombre: "Claude (web, escritorio y móvil)", registro: { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" }, scope: undefined },
  { nombre: "Claude, con offline_access", registro: { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" }, scope: "offline_access" },
  { nombre: "ChatGPT", registro: { redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"], token_endpoint_auth_method: "client_secret_post" }, scope: "openid offline_access" },
  { nombre: "ChatGPT, con la redirección por conector", registro: { redirect_uris: ["https://chatgpt.com/connector/oauth/abc123"], token_endpoint_auth_method: "none" }, scope: "offline_access" },
  { nombre: "Claude Code (localhost)", registro: { redirect_uris: ["http://localhost:3118/callback"], token_endpoint_auth_method: "none" }, scope: undefined },
  { nombre: "cliente de escritorio (127.0.0.1)", registro: { redirect_uris: ["http://127.0.0.1:33418/callback"], token_endpoint_auth_method: "none" }, scope: "openid offline_access" },
  { nombre: "aplicación con esquema propio", registro: { redirect_uris: ["cursor://anysphere.cursor-retrieval/oauth/nodo/callback"], token_endpoint_auth_method: "none" }, scope: undefined },
  { nombre: "cliente que no dice cómo se autentica", registro: { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }, scope: undefined },
];

for (const perfil of PERFILES) {
  test(`recorrido completo como ${perfil.nombre}`, async () => {
    const registrado = await pedir("/api/auth/oauth2/register", { json: { client_name: perfil.nombre, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...perfil.registro } });
    assert.equal(registrado.status, 201, registrado.texto);
    const { client_id, client_secret } = registrado.json as { client_id: string; client_secret?: string };
    assert.deepEqual(registrado.json.redirect_uris, perfil.registro.redirect_uris);
    // lo que no dice «none» recibe secreto y debe presentarlo al canjear
    // el método que vale es el que devuelve el servidor: sin decir nada, el de la RFC 7591 (secreto en la cabecera Basic)
    const metodo = registrado.json.token_endpoint_auth_method as string;
    assert.equal(metodo, perfil.registro.token_endpoint_auth_method ?? "client_secret_basic");
    assert.equal(Boolean(client_secret), metodo !== "none");
    const basic = metodo === "client_secret_basic" ? { authorization: `Basic ${Buffer.from(`${client_id}:${client_secret}`).toString("base64")}` } : undefined;
    const secretoEnCuerpo: Record<string, string> = metodo === "client_secret_post" ? { client_secret: client_secret! } : {};

    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redireccion = perfil.registro.redirect_uris[0]!;
    const q = new URLSearchParams({ response_type: "code", client_id, redirect_uri: redireccion, state: "xyz", code_challenge: challenge, code_challenge_method: "S256", resource: `${ORIGEN}/mcp`, ...(perfil.scope ? { scope: perfil.scope } : {}) });
    const inicio = await pedir(`/api/auth/oauth2/authorize?${q}`, { cookie: ana.cookie });
    assert.equal(inicio.status, 302, inicio.texto);
    const destino = new URL(inicio.headers.get("location")!, ORIGEN);
    assert.equal(destino.pathname, "/integraciones/autorizar");
    assert.ok((await accion("nucleo.autorizar_agente", { cliente: client_id, nombre: perfil.nombre, areas: [{ area: casa, nivel: "datos" }] })).llave);
    const fin = await pedir("/api/auth/oauth2/consent", { json: { accept: true, oauth_query: destino.search.slice(1) }, cookie: ana.cookie, headers: { origin: ORIGEN } });
    assert.equal(fin.status, 200, fin.texto);
    const vuelta = new URL(fin.json.url);
    assert.ok(String(fin.json.url).startsWith(`${redireccion}?`), fin.json.url);
    assert.equal(vuelta.searchParams.get("state"), "xyz");

    // el canje, como lo hacen Claude y ChatGPT: formulario codificado y, si hay secreto, en el cuerpo
    const canje = await pedir("/api/auth/oauth2/token", {
      form: { grant_type: "authorization_code", code: vuelta.searchParams.get("code")!, redirect_uri: redireccion, client_id, code_verifier: verifier, resource: `${ORIGEN}/mcp`, ...secretoEnCuerpo },
      headers: basic,
    });
    assert.equal(canje.status, 200, canje.texto);
    assert.ok(canje.json.refresh_token, "un token de refresco, para que la conexión no caduque a la hora");
    assert.ok(canje.json.expires_in > 0);

    const arranque = (version: string, token: string) => ({ ...MCP, authorization: `Bearer ${token}`, "mcp-protocol-version": version });
    const inicial = await pedir("/mcp", { json: rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "simulado", version: "1" } }), headers: arranque("2025-06-18", canje.json.access_token) });
    assert.equal(inicial.status, 200, inicial.texto);
    const lista = await pedir("/mcp", { json: rpc(2, "tools/list"), headers: arranque("2025-06-18", canje.json.access_token) });
    assert.equal(lista.status, 200);
    assert.match(lista.texto, /crear_registro/);

    // el refresco como lo manda el cliente (formulario) sigue sirviendo, y uno malo dice invalid_grant
    const refresco = await pedir("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", refresh_token: canje.json.refresh_token, client_id, resource: `${ORIGEN}/mcp`, ...secretoEnCuerpo }, headers: basic });
    assert.equal(refresco.status, 200, refresco.texto);
    assert.equal((await pedir("/mcp", { json: rpc(3, "tools/list"), headers: arranque("2025-11-25", refresco.json.access_token) })).status, 200);
    const malo = await pedir("/api/auth/oauth2/token", { form: { grant_type: "refresh_token", refresh_token: "inventado", client_id, ...secretoEnCuerpo }, headers: basic });
    assert.equal(malo.status, 400);
    assert.equal(malo.json.error, "invalid_grant", malo.texto);
  });
}

test("las versiones del protocolo que usan los clientes: initialize, initialized, GET y DELETE", async () => {
  const llave = (await accion("nucleo.crear_llave", { nombre: "sondeo", areas: [{ area: casa, nivel: "datos" }] })).token as string;
  const h = (version?: string) => ({ ...MCP, authorization: `Bearer ${llave}`, ...(version ? { "mcp-protocol-version": version } : {}) });
  for (const version of ["2025-03-26", "2025-06-18", "2025-11-25"]) {
    const res = await pedir("/mcp", { json: rpc(1, "initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "simulado", version: "1" } }), headers: h(version) });
    assert.equal(res.status, 200, version);
    assert.ok(res.texto.includes(`"protocolVersion":"${version}"`), `${version}: ${res.texto}`);
  }
  // sin cabecera de versión (clientes de 2025-03-26) también
  assert.equal((await pedir("/mcp", { json: rpc(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "x", version: "1" } }), headers: h() })).status, 200);
  // la notificación se acepta con 202 y sin cuerpo
  const inicializado = await pedir("/mcp", { json: { jsonrpc: "2.0", method: "notifications/initialized" }, headers: h("2025-06-18") });
  assert.equal(inicializado.status, 202);
  assert.equal(inicializado.texto, "");
  // sin flujo de servidor a cliente y sin sesiones: GET y DELETE dicen 405 con las rutas que sí valen
  for (const metodo of ["GET", "DELETE"]) {
    const res = await pedir("/mcp", { method: metodo, headers: { authorization: `Bearer ${llave}`, accept: "text/event-stream" } });
    assert.equal(res.status, 405, metodo);
    assert.match(res.headers.get("allow") ?? "", /POST/);
  }
});

test("el documento OpenAPI sale del registro: una operación por acción de agente, con el nombre corto de MCP y esquemas completos", async () => {
  const res = await pedir("/api/docs", { headers: { origin: "https://chatgpt.com" } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.json.openapi, "3.1.0");
  assert.deepEqual(res.json.servers, [{ url: ORIGEN }]);
  const esperadas = acciones.filter((a) => a.agentes !== false);
  assert.equal(Object.keys(res.json.paths).length, esperadas.length);
  const ids = new Set<string>();
  for (const a of esperadas) {
    const op = res.json.paths[`/api/v1/acciones/${a.id}`]?.post;
    assert.ok(op, a.id);
    assert.equal(op.operationId, shortName(a.id));
    assert.ok(!ids.has(op.operationId), `operationId repetido: ${op.operationId}`);
    ids.add(op.operationId);
    assert.equal(op.requestBody.content["application/json"].schema.type, "object", a.id);
    assert.ok(op.responses["200"].content["application/json"].schema, a.id);
  }
  // lo de administración no se publica, y todo $ref apunta a algo que existe
  for (const oculta of acciones.filter((a) => a.agentes === false)) assert.equal(res.json.paths[`/api/v1/acciones/${oculta.id}`], undefined, oculta.id);
  for (const ref of res.texto.match(/"\$ref":"[^"]+"/g) ?? []) assert.ok(ref.includes("#/components/schemas/Error"), ref);
  assert.deepEqual(res.json.components.securitySchemes.llave, { type: "http", scheme: "bearer", description: res.json.components.securitySchemes.llave.description });
  // el documento es público y no trae nada de nadie
  assert.ok(!res.texto.includes("ana@ejemplo.test"));
});
