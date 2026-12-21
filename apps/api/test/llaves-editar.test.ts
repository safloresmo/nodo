import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth, olvidarClienteOAuth } from "../src/auth.ts";

// Editar, rotar, revocar y eliminar llaves, conexiones y widgets, de punta a punta: la API levantada, MCP y Postgres real.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const registry = createRegistry(acciones);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
const ids = {} as Record<"casaWs" | "casa" | "cocina" | "listaCasa" | "listaCocina" | "tablero", string>;
const sesion = {} as Record<"ana" | "beto", { cookie: string; userId: string }>;

async function pedir(path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const como = (quien: "ana" | "beto") => async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: sesion[quien].cookie })).json;
const ana = como("ana");
const beto = como("beto");
const conLlave = (token: string, accion: string, body: unknown = {}) => pedir(`/api/v1/acciones/${accion}`, { body, headers: { authorization: `Bearer ${token}` } });
const nueva = async (nombre: string, areas: { area: string; nivel: string }[], quien = ana) => {
  const r = await quien("nucleo.crear_llave", { nombre, areas });
  assert.ok(r.token, JSON.stringify(r));
  return r as { llave: string; token: string };
};
const escribe = (token: string, area: "casa" | "cocina" = "casa") =>
  conLlave(token, "nucleo.crear_registro", { coleccion: area === "casa" ? ids.listaCasa : ids.listaCocina, datos: { cosa: "pan" }, motivo: "prueba" });
const lee = (token: string, area: "casa" | "cocina" = "casa") => conLlave(token, "nucleo.leer_registros", { coleccion: area === "casa" ? ids.listaCasa : ids.listaCocina });
const sql = async (texto: string, params: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
async function herramientas(token: string): Promise<string[]> {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGEN}/mcp`), {
    fetch: async (url, init) => app.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${token}` } })),
  });
  const c = new Client({ name: "prueba", version: "1" });
  await c.connect(transport);
  try {
    return (await c.listTools()).tools.map((t) => t.name);
  } finally {
    await c.close();
  }
}
const lista = async () => (await ana("nucleo.listar_llaves")).llaves as any[];
const falsa = () => conLlave(`nodo_${"z".repeat(40)}`, "nucleo.quien_soy");

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000, olvidarCliente: (u, c, b) => olvidarClienteOAuth(authDb, u, c, b) });
  for (const nombre of ["ana", "beto"] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    sesion[nombre] = { cookie: r.cookie, userId: r.json.user.id };
  }
  ids.casaWs = (await ana("nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  ids.casa = (await ana("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Casa", motivo: "m" })).area;
  ids.cocina = (await ana("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Cocina", motivo: "m" })).area;
  const campos = { cosa: { tipo: "texto" } };
  ids.listaCasa = (await ana("nucleo.crear_coleccion", { area: ids.casa, clave: "lista", nombre: "Lista", campos, motivo: "m" })).coleccion;
  ids.listaCocina = (await ana("nucleo.crear_coleccion", { area: ids.cocina, clave: "lista", nombre: "Lista", campos, motivo: "m" })).coleccion;
  ids.tablero = (await ana("nucleo.crear_tablero", { area: ids.casa, nombre: "Hoy", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 6, opciones: { coleccion: ids.listaCasa, campos: ["cosa"] } }] }, motivo: "m" })).tablero;
  const inv = await ana("nucleo.invitar", { espacio: ids.casaWs, rol: "miembro", areas: [{ area: ids.casa, nivel: "datos" }, { area: ids.cocina, nivel: "leer" }], motivo: "Beto" });
  assert.ok((await beto("nucleo.aceptar_invitacion", { token: inv.token })).espacio);
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("editar sube y baja niveles y añade o quita áreas: surte efecto en la siguiente petición, por la API y por MCP, con el mismo secreto", async () => {
  const k = await nueva("lista", [{ area: ids.casa, nivel: "leer" }]);
  assert.equal((await escribe(k.token)).status, 403);
  assert.ok(!(await herramientas(k.token)).includes("crear_registro"));

  const subida = await ana("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "datos" }] });
  assert.deepEqual(subida.cambios.length, 1, JSON.stringify(subida));
  assert.equal((await escribe(k.token)).status, 200, "el mismo secreto, el nuevo nivel, en la siguiente petición");
  assert.ok((await herramientas(k.token)).includes("crear_registro"));

  await ana("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "leer" }] });
  assert.equal((await escribe(k.token)).status, 403);
  assert.ok(!(await herramientas(k.token)).includes("crear_registro"));
  assert.equal((await lee(k.token)).status, 200);

  assert.equal((await lee(k.token, "cocina")).status, 404, "una llave no ve un área que no tiene");
  await ana("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "leer" }, { area: ids.cocina, nivel: "leer" }] });
  assert.equal((await lee(k.token, "cocina")).status, 200);

  // quitar un área borra sus topes de verdad
  await ana("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.cocina, nivel: "leer" }] });
  assert.equal((await sql("select count(*)::int as n from key_grants where key_id = $1 and area_id = $2", [k.llave, ids.casa]))[0].n, 0);
  assert.equal((await lee(k.token)).status, 404);
  assert.equal((await conLlave(k.token, "nucleo.quien_soy")).status, 200);

  // el libro dice qué cambió, quién y cuándo
  const libro = (await ana("nucleo.ver_libro", { objetivo: k.llave, detalle: true })).renglones.filter((r: any) => r.accion === "update");
  assert.ok(libro.length >= 4 && libro.every((r: any) => r.tipo === "key" && r.autor.persona === "ana"));
  assert.match(libro[0].motivo, /quita «Casa»/);
  assert.equal(libro[0].antes.areas.length + libro[0].despues.areas.length > 0, true);

  assert.equal((await ana("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.cocina, nivel: "leer" }] })).error, "invalido", "sin cambios no hay renglón");
});

test("una llave no supera a la persona ni se edita la de otra cuenta", async () => {
  const k = await nueva("de beto", [{ area: ids.casa, nivel: "datos" }], beto);
  assert.equal((await beto("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "definicion" }] })).error, "sin_permiso");
  assert.equal((await beto("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "datos" }, { area: ids.cocina, nivel: "datos" }] })).error, "sin_permiso");
  assert.equal((await beto("nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "datos" }, { area: ids.cocina, nivel: "leer" }] })).error, undefined);
  assert.equal((await ana("nucleo.editar_llave", { llave: k.llave, nombre: "mía ahora" })).error, "no_existe", "ana no ve las llaves de beto");
  assert.equal((await ana("nucleo.rotar_llave", { llave: k.llave })).error, "no_existe");
  assert.equal((await ana("nucleo.eliminar_llave", { llave: k.llave })).error, "no_existe");
  assert.equal((await escribe(k.token, "cocina")).status, 403);
  // una llave no se edita a sí misma ni a otra
  assert.equal((await conLlave(k.token, "nucleo.editar_llave", { llave: k.llave, areas: [{ area: ids.casa, nivel: "definicion" }] })).status, 403);
});

test("nombre, caducidad y permiso de crear áreas se cambian sin tocar el secreto", async () => {
  const k = await nueva("cambiante", [{ area: ids.casa, nivel: "datos" }]);
  await nueva("ocupado", [{ area: ids.casa, nivel: "leer" }]);
  assert.equal((await ana("nucleo.editar_llave", { llave: k.llave, nombre: "OCUPADO" })).error, "repetido");
  const r = await ana("nucleo.editar_llave", { llave: k.llave, nombre: "renombrada", dias: 30, crear_areas: [ids.casaWs] });
  assert.equal(r.nombre, "renombrada");
  let fila = (await lista()).find((x) => x.llave === k.llave);
  assert.equal(fila.nombre, "renombrada");
  assert.ok(Math.abs(new Date(fila.caduca).getTime() - (Date.now() + 30 * 86_400_000)) < 120_000);
  assert.deepEqual(fila.crear_areas.map((e: any) => e.espacio), [ids.casaWs]);
  assert.equal((await conLlave(k.token, "nucleo.quien_soy")).json.llave.nombre, "renombrada");
  // quitar la caducidad y el permiso
  await ana("nucleo.editar_llave", { llave: k.llave, dias: null, crear_areas: [] });
  fila = (await lista()).find((x) => x.llave === k.llave);
  assert.deepEqual([fila.caduca, fila.crear_areas], [null, []]);
  // solo quien administra el espacio puede dar ese permiso
  const bk = await nueva("de beto 2", [{ area: ids.casa, nivel: "datos" }], beto);
  assert.equal((await beto("nucleo.editar_llave", { llave: bk.llave, crear_areas: [ids.casaWs] })).error, "sin_permiso");
});

test("rotar da un secreto nuevo una sola vez, invalida el anterior al instante y conserva nombre, permisos e historial", async () => {
  const k = await nueva("rotable", [{ area: ids.casa, nivel: "datos" }]);
  await escribe(k.token);
  const r = await ana("nucleo.rotar_llave", { llave: k.llave });
  assert.match(r.token, /^nodo_[A-Za-z0-9]{40}$/);
  assert.notEqual(r.token, k.token);
  const vieja = await conLlave(k.token, "nucleo.quien_soy");
  const fake = await falsa();
  assert.deepEqual([vieja.status, vieja.json], [fake.status, fake.json], "responde igual que una llave inexistente");
  assert.equal((await escribe(r.token)).status, 200);
  assert.equal((await lista()).find((x) => x.llave === k.llave).nombre, "rotable");
  assert.doesNotMatch(JSON.stringify(await lista()), new RegExp(r.token));
  const libro = (await ana("nucleo.ver_libro", { llave: k.llave })).renglones;
  assert.ok(libro.length >= 2 && libro.every((x: any) => x.autor.llave === "rotable"));
  assert.ok((await ana("nucleo.ver_libro", { objetivo: k.llave })).renglones.some((x: any) => x.accion === "rotate"));
  // lo revocado no se rota ni se edita, y responde como inexistente
  await ana("nucleo.revocar_llave", { llave: k.llave });
  assert.equal((await ana("nucleo.rotar_llave", { llave: k.llave })).error, "no_existe");
  assert.equal((await ana("nucleo.editar_llave", { llave: k.llave, nombre: "x" })).error, "no_existe");
});

test("eliminar borra secreto y topes, saca la llave de la lista, y lo que hizo sigue en el libro con su nombre y se puede deshacer", async () => {
  const k = await nueva("fugaz", [{ area: ids.casa, nivel: "datos" }]);
  const alta = await escribe(k.token);
  assert.equal(alta.status, 200);
  const antes = (await ana("nucleo.ver_libro", { llave: k.llave })).renglones;
  assert.equal(antes.length, 1);

  assert.equal((await ana("nucleo.eliminar_llave", { llave: k.llave })).nombre, "fugaz");
  assert.ok(!(await lista()).some((x) => x.llave === k.llave));
  const muerta = await conLlave(k.token, "nucleo.quien_soy");
  const fake = await falsa();
  assert.deepEqual([muerta.status, muerta.json], [fake.status, fake.json]);
  assert.equal((await sql("select count(*)::int as n from key_grants where key_id = $1", [k.llave]))[0].n, 0);
  const ficha = (await sql("select token_hash, prefix, deleted_at is not null as eliminada from agent_keys where id = $1", [k.llave]))[0];
  assert.deepEqual(ficha, { token_hash: null, prefix: null, eliminada: true });

  const despues = (await ana("nucleo.ver_libro", { area: ids.casa, llave: k.llave })).renglones;
  assert.deepEqual(despues.map((r: any) => [r.autor.llave, r.autor.persona]), [["fugaz", "ana"]]);
  assert.equal((await ana("nucleo.deshacer", { renglon: despues[0].renglon, motivo: "ese no" })).archivado, true);
  assert.equal((await ana("nucleo.eliminar_llave", { llave: k.llave })).error, "no_existe");

  // revocada primero, o directo: las dos se eliminan; la que nunca actuó no deja ni ficha
  const j = await nueva("sin historia", [{ area: ids.casa, nivel: "leer" }]);
  await ana("nucleo.revocar_llave", { llave: j.llave });
  assert.ok((await lista()).find((x) => x.llave === j.llave && x.estado === "revocada"));
  assert.equal((await ana("nucleo.eliminar_llave", { llave: j.llave })).llave, j.llave);
  assert.equal((await sql("select count(*)::int as n from agent_keys where id = $1", [j.llave]))[0].n, 0);
});

test("eliminar una conexión OAuth borra sus tokens y su cliente registrado solo cuando no le queda ninguna conexión", async () => {
  const reg = await pedir("/api/auth/oauth2/register", { body: { client_name: "Cliente de prueba", redirect_uris: ["http://localhost:8123/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, headers: { origin: ORIGEN } });
  const cliente = reg.json.client_id as string;
  assert.ok(cliente, reg.texto);
  const existe = async () => Number((await sql('select count(*) as n from auth."oauthClient" where "clientId" = $1', [cliente]))[0].n);
  const a = await ana("nucleo.autorizar_agente", { cliente, nombre: "Claude", areas: [{ area: ids.casa, nivel: "datos" }] });
  const b = await beto("nucleo.autorizar_agente", { cliente, nombre: "Claude", areas: [{ area: ids.casa, nivel: "datos" }] });
  assert.equal((await ana("nucleo.rotar_llave", { llave: a.llave })).error, "no_existe", "una conexión OAuth no tiene secreto que rotar");
  assert.equal((await ana("nucleo.editar_llave", { llave: a.llave, areas: [{ area: ids.casa, nivel: "leer" }] })).error, undefined);
  const primera = await ana("nucleo.eliminar_llave", { llave: a.llave });
  assert.deepEqual([primera.cliente_oauth, primera.cliente_sin_conexiones], [cliente, false]);
  assert.equal(await existe(), 1, "a Beto le queda una conexión con ese cliente");
  const segunda = await beto("nucleo.eliminar_llave", { llave: b.llave });
  assert.equal(segunda.cliente_sin_conexiones, true);
  assert.equal(await existe(), 0);
  assert.equal((await sql('select count(*)::int as n from auth."oauthConsent" where "clientId" = $1', [cliente]))[0].n, 0);
});

test("un widget se revoca (queda marcado) y se elimina (se va con su enlace); el tablero no se toca", async () => {
  const w = await ana("nucleo.crear_widget", { tablero: ids.tablero, bloque: "lista", nombre: "Hoy" });
  assert.equal((await pedir(w.direcciones.json)).status, 200);
  await ana("nucleo.revocar_widget", { widget: w.widget });
  assert.equal((await ana("nucleo.listar_widgets")).widgets.find((x: any) => x.widget === w.widget).estado, "revocado");
  assert.equal((await pedir(w.direcciones.json)).status, 404);
  assert.equal((await beto("nucleo.eliminar_widget", { widget: w.widget })).error, "no_existe");
  assert.equal((await ana("nucleo.eliminar_widget", { widget: w.widget })).widget, w.widget);
  assert.ok(!(await ana("nucleo.listar_widgets")).widgets.some((x: any) => x.widget === w.widget));
  assert.equal((await sql("select count(*)::int as n from agent_keys where kind = 'widget' and name = $1", [`widget ${w.token.slice(7, 15)}`]))[0].n, 0);
  assert.equal((await ana("nucleo.ver_tablero", { tablero: ids.tablero })).tablero, ids.tablero);
  assert.equal((await ana("nucleo.eliminar_widget", { widget: w.widget })).error, "no_existe");
});

test("una conexión OAuth se renombra y, al eliminar la vieja, su nombre queda libre", async () => {
  const cliente = "cliente-renombrar";
  const a = await ana("nucleo.autorizar_agente", { cliente, nombre: "Claude", areas: [{ area: ids.casa, nivel: "leer" }] });
  const b = await ana("nucleo.autorizar_agente", { cliente: "otro-cliente", nombre: "Claude", areas: [{ area: ids.casa, nivel: "leer" }] });
  assert.equal(b.nombre, "Claude (2)");
  assert.equal((await ana("nucleo.editar_llave", { llave: b.llave, nombre: "Claude" })).error, "repetido");
  await ana("nucleo.eliminar_llave", { llave: a.llave });
  assert.equal((await ana("nucleo.editar_llave", { llave: b.llave, nombre: "Claude" })).nombre, "Claude");
});
