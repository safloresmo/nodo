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
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const registry = createRegistry(acciones);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;

interface Pedido {
  body?: unknown;
  cookie?: string;
  headers?: Record<string, string>;
  en?: Hono;
}
async function pedir(path: string, { body, cookie, headers, en }: Pedido = {}) {
  const res = await (en ?? app).request(ORIGEN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin: ORIGEN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const galletas = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, cookie: galletas, headers: res.headers };
}
const registrar = (nombre: string, extra: Pedido = {}) =>
  pedir("/api/auth/sign-up/email", {
    body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre },
    headers: { [INVITATION_HEADER]: INVITACION },
    ...extra,
  });
const accion = (id: string, body: unknown, cookie?: string, en?: Hono) => pedir(`/api/v1/acciones/${id}`, { body, cookie, en });
const cuentas = async () => {
  const admin = await base.admin();
  try {
    return Number((await admin.query('select count(*) as n from auth."user"')).rows[0].n);
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 4);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("el servidor dice que está vivo", async () => {
  assert.deepEqual((await pedir("/estado")).json, { ok: true });
  assert.equal((await pedir("/no-existe")).json.error, "no_existe");
});

test("sin invitación no hay registro y no queda ninguna cuenta a medias", async () => {
  const sin = await registrar("intruso", { headers: {} });
  assert.equal(sin.status, 403);
  const mala = await registrar("intruso", { headers: { [INVITATION_HEADER]: "adivino" } });
  assert.equal(mala.status, 403);
  assert.equal(await cuentas(), 0);
});

test("con invitación, la cuenta nace con perfil y espacio personal, y la sesión sirve para las acciones", async () => {
  const alta = await registrar("ana");
  assert.equal(alta.status, 200, JSON.stringify(alta.json));
  assert.ok(alta.cookie.includes("session_token"));
  const yo = await accion("nucleo.quien_soy", {}, alta.cookie);
  assert.equal(yo.status, 200);
  assert.equal(yo.json.nombre_de_usuario, "ana");
  await withActor(appDb, { userId: yo.json.usuario }, async (tx) => {
    const espacios = (await tx.query("select kind from workspaces")).rows;
    assert.deepEqual(espacios, [{ kind: "personal" }]);
  });
});

test("un nombre de usuario inválido o repetido se rechaza antes de crear la cuenta", async () => {
  const antes = await cuentas();
  assert.equal((await registrar("An")).status, 400);
  const repetido = await pedir("/api/auth/sign-up/email", {
    body: { email: "otra@ejemplo.test", password: "una-clave-larga-de-prueba", name: "Otra", username: "ana" },
    headers: { [INVITATION_HEADER]: INVITACION },
  });
  assert.equal(repetido.status, 409);
  assert.equal(await cuentas(), antes);
});

test("sin sesión, las acciones responden sin_sesion", async () => {
  const res = await accion("nucleo.quien_soy", {});
  assert.equal(res.status, 401);
  assert.equal(res.json.error, "sin_sesion");
  assert.equal((await accion("nucleo.quien_soy", {}, "better-auth.session_token=inventado")).status, 401);
});

test("iniciar sesión da una sesión que funciona; con la clave mal, no", async () => {
  await registrar("beto");
  const mal = await pedir("/api/auth/sign-in/email", { body: { email: "beto@ejemplo.test", password: "no-es-la-clave" } });
  assert.equal(mal.status, 401);
  const bien = await pedir("/api/auth/sign-in/email", { body: { email: "beto@ejemplo.test", password: "una-clave-larga-de-prueba" } });
  assert.equal(bien.status, 200);
  assert.equal((await accion("nucleo.quien_soy", {}, bien.cookie)).json.nombre_de_usuario, "beto");
});

test("una acción por HTTP: escribe, y cada error llega con su código y su estado", async () => {
  const { cookie } = await registrar("caro");
  const yo = (await accion("nucleo.quien_soy", {}, cookie)).json;
  const coleccion = await withActor(appDb, { userId: yo.usuario }, async (tx) => {
    const ws = (await tx.query("select id from workspaces")).rows[0].id;
    const area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id;
    const esquema = { campos: { concepto: { tipo: "texto", requerido: true }, monto: { tipo: "dinero", requerido: true, moneda: "MXN" } } };
    return (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'movimientos', 'Movimientos', $3) returning id", [ws, area, JSON.stringify(esquema)])).rows[0].id as string;
  });

  const creado = await accion("nucleo.crear_registro", { coleccion, datos: { concepto: "Tacos", monto: "120.50" }, motivo: "cena", unidad: "pesos" }, cookie);
  assert.equal(creado.status, 200, JSON.stringify(creado.json));
  assert.equal(creado.json.datos.monto, 12050);

  const sinMotivo = await accion("nucleo.crear_registro", { coleccion, datos: { concepto: "x", monto: 1 }, unidad: "centavos" }, cookie);
  assert.equal(sinMotivo.status, 400);
  assert.equal(sinMotivo.json.error, "invalido");
  assert.ok(sinMotivo.json.mensaje.length > 0);

  const tarde = await accion("nucleo.cambiar_registro", { coleccion, registro: creado.json.registro, campos: { concepto: "Tortas" }, version: 7, motivo: "tarde" }, cookie);
  assert.equal(tarde.status, 409);
  assert.equal(tarde.json.error, "conflicto");

  assert.equal((await accion("nucleo.borrar_todo", {}, cookie)).status, 404);

  // otra cuenta no ve esa colección
  const ajena = await registrar("dani");
  assert.equal((await accion("nucleo.leer_registros", { coleccion }, ajena.cookie)).status, 404);
});

test("un cuerpo que no es JSON, o que llega de otro sitio, no pasa", async () => {
  const { cookie } = await registrar("eli");
  assert.equal((await pedir("/api/v1/acciones/nucleo.quien_soy", { body: "{roto", cookie })).status, 400);
  const formulario = await pedir("/api/v1/acciones/nucleo.quien_soy", { body: "{}", cookie, headers: { "content-type": "text/plain" } });
  assert.equal(formulario.status, 400);
  const deOtroSitio = await pedir("/api/v1/acciones/nucleo.quien_soy", { body: "{}", cookie, headers: { "content-type": "text/plain", origin: "https://otro-sitio.test" } });
  assert.equal(deOtroSitio.status, 403);
});

test("pasado el límite por minuto, responde limite", async () => {
  const corta = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 3 });
  const { cookie } = await registrar("fer");
  for (let i = 0; i < 3; i++) assert.equal((await accion("nucleo.quien_soy", {}, cookie, corta)).status, 200);
  const cuarta = await accion("nucleo.quien_soy", {}, cookie, corta);
  assert.equal(cuarta.status, 429);
  assert.equal(cuarta.json.error, "limite");
  assert.match(cuarta.headers.get("retry-after") ?? "", /^[1-9]\d*$/);
});

test("el 429 dice los segundos que faltan para que se abra la ventana", async () => {
  let ahora = 1_700_000_000_000;
  const corta = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 2, ahora: () => new Date(ahora) });
  const { cookie } = await registrar("ferlim");
  assert.equal((await accion("nucleo.quien_soy", {}, cookie, corta)).status, 200);
  ahora += 15_000;
  assert.equal((await accion("nucleo.quien_soy", {}, cookie, corta)).status, 200);
  ahora += 10_000;
  const tercera = await accion("nucleo.quien_soy", {}, cookie, corta);
  assert.equal(tercera.status, 429);
  assert.equal(tercera.json.error, "limite");
  assert.equal(tercera.headers.get("retry-after"), "35");
});

test("las cuentas viven en su propio esquema y cada rol solo llega a lo suyo", async () => {
  const admin = await base.admin();
  try {
    const tablas = (await admin.query("select table_schema, table_name from information_schema.tables where table_name in ('user', 'session', 'account', 'verification', 'passkey')")).rows;
    assert.equal(tablas.length, 5);
    assert.ok(tablas.every((t) => t.table_schema === "auth"), "ninguna tabla de cuentas fuera de auth");
  } finally {
    await admin.end();
  }
  const negado = (e: unknown) => (e as { code?: string }).code === "42501";
  await assert.rejects(appDb.query("select * from auth.session"), negado, "la aplicación no lee sesiones");
  await assert.rejects(appDb.query('select * from auth."user"'), negado, "la aplicación no lee correos ni contraseñas");
  await assert.rejects(authDb.query("select * from public.records"), negado, "el rol de cuentas no lee contenido");
});

test("con sesión se pueden pedir las opciones para registrar una passkey", async () => {
  const { cookie } = await registrar("gus");
  const res = await pedir("/api/auth/passkey/generate-register-options", { cookie });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.ok(res.json.challenge.length > 10);
  assert.equal(res.json.rp.id, "localhost");
  assert.equal((await pedir("/api/auth/passkey/generate-register-options")).status, 401);
});
