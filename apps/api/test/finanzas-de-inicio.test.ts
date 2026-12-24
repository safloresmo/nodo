import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool, keepAlive } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import pg from "pg";
import { createApp } from "../src/app.ts";
import { finanzasDeInicio, revisados } from "../src/finanzas-de-inicio.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let admin: pg.Pool;

async function pedir(path: string, o: { body?: unknown; cookie?: string; token?: string } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), origin: ORIGEN, [INVITATION_HEADER]: INVITACION },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const json: any = await res.json().catch(() => null);
  return { status: res.status, json, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const registrar = async (usuario: string) => (await pedir("/api/auth/sign-up/email", { body: { email: `${usuario}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: usuario, username: usuario } })).cookie;
const accion = (cookie: string, id: string, body: unknown = {}) => pedir(`/api/v1/acciones/${id}`, { body, cookie });
const finanzasDe = async (cookie: string) => ((await accion(cookie, "nucleo.listar_areas")).json.areas as { area: string; modulo: string; personal: boolean }[]).filter((a) => a.modulo === "finanzas");

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  // con quien escuche sus errores: el corte al apagar la base no tumba el proceso
  admin = keepAlive(new pg.Pool({ connectionString: base.adminUrl }));
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry: createRegistry([...acciones, ...accionesFinanzas]), origin: ORIGEN, maxPerMinute: 1000 });
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await admin?.end();
  await base?.stop();
});

test("una cuenta nueva ya trae Finanzas en su espacio personal, una sola vez", async () => {
  const cookie = await registrar("ana");
  const antes = await finanzasDe(cookie);
  assert.equal(antes.length, 1);
  assert.equal(antes[0]!.personal, true);
  assert.equal((await finanzasDe(cookie)).length, 1);
});

const uidDe = async (usuario: string) => (await admin.query("select user_id from profiles where username = $1", [usuario])).rows[0].user_id as string;
const cuantas = async (uid: string) => (await admin.query("select count(*)::int as n from areas a join workspaces w on w.id = a.workspace_id where w.owner_id = $1 and w.kind = 'personal' and a.module = 'finanzas'", [uid])).rows[0].n as number;
const registry = () => createRegistry([...acciones, ...accionesFinanzas]);

test("una cuenta existente sin Finanzas la recibe una sola vez, aunque lleguen dos pestañas a la vez", async () => {
  const cookie = await registrar("beto");
  const uid = await uidDe("beto");
  // una cuenta anterior a esto: sin área y sin memoria del proceso
  await admin.query("delete from areas where id = $1", [(await finanzasDe(cookie))[0]!.area]);
  revisados.delete(uid);
  const r = await Promise.all([finanzasDeInicio(appDb, registry(), uid), finanzasDeInicio(appDb, registry(), uid)]);
  assert.equal(r.filter(Boolean).length, 1);
  assert.equal(await cuantas(uid), 1);
  // al abrir sesión de nuevo en un proceso nuevo tampoco se duplica
  revisados.delete(uid);
  assert.equal(await finanzasDeInicio(appDb, registry(), uid), false);
  assert.equal(await cuantas(uid), 1);
});

test("si la archivó a propósito no se vuelve a crear", async () => {
  const cookie = await registrar("carla");
  const uid = await uidDe("carla");
  await admin.query("update areas set archived = true where id = $1", [(await finanzasDe(cookie))[0]!.area]);
  revisados.delete(uid);
  assert.equal(await finanzasDeInicio(appDb, registry(), uid), false);
  await accion(cookie, "nucleo.listar_areas");
  assert.equal(await cuantas(uid), 1);
});

test("una llave no dispara la creación", async () => {
  const cookie = await registrar("dani");
  const uid = await uidDe("dani");
  const [f] = await finanzasDe(cookie);
  const token = (await accion(cookie, "nucleo.crear_llave", { nombre: "k", areas: [{ area: f!.area, nivel: "leer" }] })).json.token;
  await admin.query("delete from areas where id = $1", [f!.area]);
  revisados.delete(uid);
  await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, token });
  assert.equal(await cuantas(uid), 0);
});
