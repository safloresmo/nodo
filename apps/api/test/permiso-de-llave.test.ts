import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DomainError } from "@nodo/core";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction, shortName } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// El nivel de la llave se exige al ejecutar, en cada acción del registro completo y por las dos vías (API y MCP).
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const registry = createRegistry([...acciones, ...accionesFinanzas]);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
let cookie = "";
let area = "";
let userId = "";
const tokens: Record<"lee" | "datos" | "define" | "sinAreas", string> = { lee: "", datos: "", define: "", sinAreas: "" };

async function pedir(path: string, o: { body?: unknown; cookie?: string; token?: string } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), origin: ORIGEN, [INVITATION_HEADER]: INVITACION },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const json: any = await res.json().catch(() => null);
  return { status: res.status, json, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const ana = async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie })).json;

async function mcp(token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGEN}/mcp`), {
    fetch: async (url, init) => app.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${token}` } })),
  });
  const cliente = new Client({ name: "prueba", version: "1" });
  await cliente.connect(transport);
  return cliente;
}
const porMcp = async (cliente: Client, id: string) => {
  const r = (await cliente.callTool({ name: shortName(id), arguments: {} })) as { content: { text: string }[] };
  return JSON.parse(r.content[0]!.text);
};

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 100000 });
  const r = await pedir("/api/auth/sign-up/email", { body: { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba", name: "Ana", username: "ana" } });
  assert.equal(r.status, 200);
  cookie = r.cookie;
  const espacio = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  area = (await ana("nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" })).area;
  for (const [clave, nivel, nombre] of [["lee", "leer", "lee"], ["datos", "datos", "datos"], ["define", "definicion", "define"], ["sinAreas", "leer", "sin areas"]] as const) {
    tokens[clave] = (await ana("nucleo.crear_llave", { nombre, areas: [{ area, nivel }] })).token;
    assert.ok(tokens[clave], clave);
  }
  const admin = await base.admin();
  try {
    await admin.query("delete from key_grants where key_id = (select id from agent_keys where name = 'sin areas')");
    userId = (await admin.query("select user_id from agent_keys where name = 'sin areas'")).rows[0].user_id;
  } finally {
    await admin.end();
  }
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

const RANGO = { leer: 0, datos: 1, definicion: 2 } as const;

test("cada acción del registro rechaza con sin_permiso a la llave que no tiene su nivel, por la API y por MCP", async () => {
  const clientes = { lee: await mcp(tokens.lee), datos: await mcp(tokens.datos), define: await mcp(tokens.define), sinAreas: await mcp(tokens.sinAreas) };
  const nivelDe = { lee: 0, datos: 1, define: 2, sinAreas: -1 } as const;
  let comprobadas = 0;
  for (const a of registry.values()) {
    for (const clave of ["lee", "datos", "define", "sinAreas"] as const) {
      const sinNivel = a.agentes === false || RANGO[a.permiso] > Math.max(nivelDe[clave], 0);
      if (!sinNivel) continue;
      const http = await pedir(`/api/v1/acciones/${a.id}`, { body: {}, token: tokens[clave] });
      assert.equal(http.json?.error, "sin_permiso", `${a.id} por la API con la llave «${clave}»: ${JSON.stringify(http.json)}`);
      assert.equal(http.status, 403, a.id);
      assert.equal((await porMcp(clientes[clave], a.id)).error, "sin_permiso", `${a.id} por MCP con la llave «${clave}»`);
      comprobadas++;
    }
  }
  assert.ok(comprobadas > 150, `solo se comprobaron ${comprobadas}`);
  await Promise.all(Object.values(clientes).map((c) => c.close()));
});

test("las acciones con agentes: false se rechazan siempre, con llave y con conexión OAuth", async () => {
  const cerradas = [...registry.values()].filter((a) => a.agentes === false);
  assert.ok(cerradas.length > 40);
  const oauth = await ana("nucleo.autorizar_agente", { cliente: "cliente-x", nombre: "Un cliente", areas: [{ area, nivel: "definicion" }] });
  assert.ok(oauth.llave);
  for (const a of cerradas) {
    // una conexión OAuth es una llave más: el ejecutor es el mismo para las dos
    await assert.rejects(runAction(appDb, registry, { userId, keyId: oauth.llave }, a.id, {}), (e) => e instanceof DomainError && e.code === "sin_permiso", `${a.id} con OAuth`);
    for (const clave of ["lee", "datos", "define"] as const) {
      const http = await pedir(`/api/v1/acciones/${a.id}`, { body: {}, token: tokens[clave] });
      assert.equal(http.json?.error, "sin_permiso", `${a.id} con la llave «${clave}»`);
    }
  }
  // y un agente sí llega a lo que su nivel permite
  assert.equal((await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, token: tokens.lee })).status, 200);
});
