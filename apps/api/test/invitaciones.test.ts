import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, LINK_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

const ORIGEN = "http://localhost:3000";
const CODIGO = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;

async function pedir(path: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) {
  const res = await app.request(ORIGEN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin: ORIGEN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const galletas = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, cookie: galletas };
}
const registrar = (nombre: string, headers: Record<string, string>) =>
  pedir("/api/auth/sign-up/email", { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, undefined, headers);
const accion = (id: string, body: unknown, cookie: string) => pedir(`/api/v1/acciones/${id}`, body, cookie);

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 4);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: CODIGO, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry: createRegistry(acciones), origin: ORIGEN, maxPerMinute: 1000 });
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("registrarse con el enlace de una invitación abierta entra, y con una revocada, inventada o sin nada no", async () => {
  const ana = await registrar("ana", { [INVITATION_HEADER]: CODIGO });
  assert.equal(ana.status, 200);
  const yo = (await accion("nucleo.quien_soy", {}, ana.cookie)).json.usuario;
  const casa = (await accion("nucleo.crear_espacio", { nombre: "Casa" }, ana.cookie)).json.espacio;
  const [cocina, finanzas] = await withActor(appDb, { userId: yo }, async (tx) => {
    const alta = async (n: string) => (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', $2) returning id", [casa, n])).rows[0].id as string;
    return [await alta("Cocina"), await alta("Finanzas")] as const;
  });
  const invitar = async () => (await accion("nucleo.invitar", { espacio: casa, rol: "miembro", areas: [{ area: cocina, nivel: "leer" }], motivo: "prueba" }, ana.cookie)).json;

  const abierta = await invitar();
  const beto = await registrar("beto", { [LINK_HEADER]: abierta.token });
  assert.equal(beto.status, 200, JSON.stringify(beto.json));
  assert.ok(beto.cookie.includes("session_token"));

  // registrarse no acepta: la invitación sigue abierta hasta que se llama a la acción
  assert.equal((await accion("nucleo.listar_areas", {}, beto.cookie)).json.areas.length, 0);
  const entro = await accion("nucleo.aceptar_invitacion", { token: abierta.token }, beto.cookie);
  assert.equal(entro.status, 200, JSON.stringify(entro.json));
  assert.deepEqual((await accion("nucleo.listar_areas", {}, beto.cookie)).json.areas.map((a: any) => a.area), [cocina]);
  assert.notEqual(finanzas, cocina);

  const revocada = await invitar();
  const rev = await accion("nucleo.revocar_invitacion", { invitacion: revocada.invitacion, motivo: "ya no" }, ana.cookie);
  assert.equal(rev.status, 200);
  assert.equal((await registrar("caro", { [LINK_HEADER]: revocada.token })).status, 403);
  assert.equal((await registrar("caro", { [LINK_HEADER]: "inventado" })).status, 403);
  assert.equal((await registrar("caro", { [LINK_HEADER]: abierta.token })).status, 403, "una invitación ya usada tampoco abre el registro");
  assert.equal((await registrar("caro", {})).status, 403);
  assert.equal((await registrar("caro", { [LINK_HEADER]: "inventado", [INVITATION_HEADER]: CODIGO })).status, 200, "con el código general basta");
});
