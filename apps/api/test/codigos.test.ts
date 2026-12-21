import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, authPool, createAuth, marcarOperador, migrateAuth } from "../src/auth.ts";

const ORIGEN = "http://localhost:3000";
const GENERAL = "codigo-de-prueba";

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
  const json: any = await res.json().catch(() => null);
  return { status: res.status, json, cookie: galletas };
}
const registrar = (nombre: string, codigo?: string) =>
  pedir("/api/auth/sign-up/email", { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, undefined, codigo ? { [INVITATION_HEADER]: codigo } : {});
const accion = (id: string, body: unknown, cookie?: string) => pedir(`/api/v1/acciones/${id}`, body, cookie);

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 4);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: GENERAL, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry: createRegistry(acciones), origin: ORIGEN, maxPerMinute: 1000 });
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("el operador crea un código, alguien se registra con él y queda consumido; los demás casos fallan igual", async () => {
  const ana = await registrar("ana", GENERAL);
  assert.equal(ana.status, 200, "el código general sigue valiendo");
  assert.equal((await accion("nucleo.quien_soy", {}, ana.cookie)).json.operador, false);
  for (const id of ["nucleo.crear_codigo_de_registro", "nucleo.listar_codigos_de_registro", "nucleo.revocar_codigo_de_registro"]) {
    const entrada = id.includes("revocar") ? { id: "0197f0a0-0000-7000-8000-000000000000" } : {};
    const r = await accion(id, entrada, ana.cookie);
    assert.equal(r.status, 403, id);
    assert.equal(r.json.error, "sin_permiso", id);
    assert.equal((await accion(id, entrada)).json.error, "sin_sesion", id);
  }
  assert.equal(await marcarOperador(base.adminUrl, "ana@ejemplo.test"), true);
  assert.equal(await marcarOperador(base.adminUrl, "nadie@ejemplo.test"), false);
  assert.equal((await accion("nucleo.quien_soy", {}, ana.cookie)).json.operador, true);

  const crear = async (entrada: object = {}) => (await accion("nucleo.crear_codigo_de_registro", entrada, ana.cookie)).json;
  assert.equal((await accion("nucleo.crear_codigo_de_registro", { dias: 31 }, ana.cookie)).status, 400);
  assert.equal((await accion("nucleo.crear_codigo_de_registro", { usos: 21 }, ana.cookie)).status, 400);
  const uno = await crear({ nota: "para Beto" });
  assert.match(uno.codigo, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);

  assert.equal((await registrar("beto", "inventado")).status, 403);
  const beto = await registrar("beto", uno.codigo.toLowerCase());
  assert.equal(beto.status, 200, JSON.stringify(beto.json));
  const segundo = await registrar("caro", uno.codigo);
  assert.equal(segundo.status, 403, "un código de un uso no sirve dos veces");
  assert.equal(segundo.json.message, (await registrar("caro", "inventado")).json.message, "mismo mensaje para todo");

  const lista = (await accion("nucleo.listar_codigos_de_registro", {}, ana.cookie)).json.codigos;
  assert.equal(lista.length, 1);
  assert.deepEqual([lista[0].estado, lista[0].usos, lista[0].maximo, lista[0].nota], ["agotado", 1, 1, "para Beto"]);
  assert.ok(!JSON.stringify(lista).includes(uno.codigo));

  const dos = await crear({ usos: 2 });
  const revocado = await accion("nucleo.revocar_codigo_de_registro", { id: dos.id }, ana.cookie);
  assert.equal(revocado.status, 200);
  assert.equal((await registrar("caro", dos.codigo)).status, 403, "revocado");
  assert.equal((await accion("nucleo.revocar_codigo_de_registro", { id: dos.id }, ana.cookie)).status, 404);

  const vencido = await crear();
  const admin = await base.admin();
  await admin.query("update instance_invites set expires_at = now() - interval '1 minute' where id = $1", [vencido.id]);
  await admin.end();
  assert.equal((await registrar("caro", vencido.codigo)).status, 403, "vencido");
  const estados = (await accion("nucleo.listar_codigos_de_registro", {}, ana.cookie)).json.codigos.map((c: any) => c.estado).sort();
  assert.deepEqual(estados, ["agotado", "revocado", "vencido"]);

  const doble = await crear({ usos: 1 });
  const carrera = await Promise.all([registrar("dani", doble.codigo), registrar("eva", doble.codigo)]);
  assert.deepEqual(carrera.map((r) => r.status).sort(), [200, 403], "si compiten por el último uso, gana uno");
});

test("pedir acceso sin cuenta: se guarda una vez por correo, solo lo ve quien administra y su enlace abre una cuenta", async () => {
  const pedirAcceso = (body: unknown) => pedir("/api/solicitudes", body);
  assert.equal((await pedirAcceso({ nombre: "Lola", correo: "Lola@ejemplo.test", mensaje: "para mi casa" })).status, 204);
  assert.equal((await pedirAcceso({ nombre: "Otra", correo: "lola@ejemplo.test" })).status, 204, "un correo repetido responde igual");
  for (const malo of [{ nombre: "", correo: "x@ejemplo.test" }, { nombre: "X", correo: "sin-arroba" }, { nombre: "X", correo: "x@ejemplo.test", mensaje: "a".repeat(501) }, { nombre: "X", correo: "x@ejemplo.test", rol: "operador" }, null]) assert.equal((await pedirAcceso(malo)).status, 400);
  // otro origen no puede mandarla con la sesión de alguien
  assert.equal((await app.request(`${ORIGEN}/api/solicitudes`, { method: "POST", headers: { origin: "https://otro.test", "content-type": "text/plain" }, body: "{}" })).status, 403);

  const normal = await registrar("mara", GENERAL);
  const jefa = await registrar("jefa", GENERAL);
  assert.equal(await marcarOperador(base.adminUrl, "jefa@ejemplo.test"), true);
  const listar = async () => (await accion("nucleo.listar_solicitudes_de_acceso", {}, jefa.cookie)).json.solicitudes;
  const [s, ...mas] = await listar();
  assert.deepEqual([mas.length, s.nombre, s.correo, s.mensaje, s.respondida, s.entro], [0, "Lola", "Lola@ejemplo.test", "para mi casa", null, false]);
  for (const [id, e] of [["listar_solicitudes_de_acceso", {}], ["aceptar_solicitud_de_acceso", { id: s.id }], ["quitar_solicitud_de_acceso", { id: s.id }]] as const) assert.equal((await accion(`nucleo.${id}`, e, normal.cookie)).json.error, "sin_permiso", id);
  // y la base lo impone aunque la acción no lo mirara
  const { rows } = await appDb.query("select count(*)::int as n from access_requests");
  assert.equal(rows[0].n, 0);
  await assert.rejects(appDb.query("insert into access_requests (name, email) values ($1, $2)", ["X", "x@ejemplo.test"]), /permission denied|permiso/);

  const uno = (await accion("nucleo.aceptar_solicitud_de_acceso", { id: s.id }, jefa.cookie)).json;
  const dos = (await accion("nucleo.aceptar_solicitud_de_acceso", { id: s.id }, jefa.cookie)).json;
  assert.equal((await registrar("lola", uno.codigo)).status, 403, "pedir otro enlace anula el anterior");
  assert.equal((await registrar("lola", dos.codigo)).status, 200);
  assert.equal((await listar())[0].entro, true);
  assert.equal((await accion("nucleo.quitar_solicitud_de_acceso", { id: s.id }, jefa.cookie)).status, 200);
  assert.deepEqual(await listar(), []);
  assert.equal((await accion("nucleo.aceptar_solicitud_de_acceso", { id: s.id }, jefa.cookie)).status, 404);
});

test("pedir acceso: 5 por hora desde la misma conexión y 200 sin responder como máximo", async () => {
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: GENERAL, rateLimit: false });
  const otra = createApp({ pool: appDb, auth, registry: createRegistry(acciones), origin: ORIGEN, ipHeader: "x-ip" });
  const desde = async (ip: string, n: number) => (await otra.request(`${ORIGEN}/api/solicitudes`, { method: "POST", headers: { origin: ORIGEN, "content-type": "application/json", "x-ip": ip }, body: JSON.stringify({ nombre: "N", correo: `n${n}@ejemplo.test` }) })).status;
  for (let i = 0; i < 5; i++) assert.equal(await desde("1.1.1.1", i), 204);
  assert.equal(await desde("1.1.1.1", 5), 429);
  assert.equal(await desde("2.2.2.2", 6), 204);
  const admin = await base.admin();
  try {
    await admin.query("insert into access_requests (name, email) select $1, $1 || g || $2 from generate_series(1, 200) g", ["r", "@robot.test"]);
    assert.equal(await desde("3.3.3.3", 7), 429);
  } finally {
    await admin.query("delete from access_requests");
    await admin.end();
  }
});
