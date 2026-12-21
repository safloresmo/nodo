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
import { INVITATION_HEADER, authPool, createAuth, frenoDeAcceso, migrateAuth } from "../src/auth.ts";

const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const CABECERA = "x-ip-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
/** La misma aplicación con el freno por cuenta más corto, para llegar a él sin chocar con el límite por IP de la librería. */
let corto: Hono;

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 4);
  authDb = authPool(base.authUrl);
  // el límite de acceso encendido, como en producción
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: true, registro: true, ipHeader: CABECERA });
  app = createApp({ pool: appDb, auth, registry: createRegistry(acciones), origin: ORIGEN, ipHeader: CABECERA, registro: true });
  const authCorto = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: true, ipHeader: CABECERA, intentosLibres: 2 });
  corto = createApp({ pool: appDb, auth: authCorto, registry: createRegistry(acciones), origin: ORIGEN, ipHeader: CABECERA });
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

const entrar = (ip: string, correo = "nadie@ejemplo.test") =>
  app.request(`${ORIGEN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json", [CABECERA]: ip },
    body: JSON.stringify({ email: correo, password: "una-clave-larga-de-prueba" }),
  });

test("el cuarto intento de acceso desde una IP recibe 429 con su cabecera y un mensaje claro", async () => {
  const estados: number[] = [];
  for (let i = 0; i < 4; i++) estados.push((await entrar("10.0.0.1")).status);
  assert.deepEqual(estados, [401, 401, 401, 429]);
  const res = await entrar("10.0.0.1");
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
  const cuerpo = await res.json();
  assert.equal(cuerpo.error, "limite");
  assert.match(cuerpo.message, /^Demasiados intentos\. Espera \d+ segundos? y vuelve a probar\.$/);
});

test("los contadores viven en la base, no en la memoria", async () => {
  const admin = await base.admin();
  try {
    const { rows } = await admin.query('select count(*)::int as n from auth."rateLimit"');
    assert.ok(rows[0].n > 0);
  } finally {
    await admin.end();
  }
});

const CLAVE = "una-clave-larga-de-prueba";
const desde = (a: Hono, ip: string, correo: string, password: string) =>
  a.request(`${ORIGEN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json", [CABECERA]: ip },
    body: JSON.stringify({ email: correo, password }),
  });

test("quien falla contra una cuenta se frena a sí mismo; la dueña desde su conexión entra, y los inicios buenos no cuentan", async () => {
  const alta = await corto.request(`${ORIGEN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json", [INVITATION_HEADER]: INVITACION, [CABECERA]: "10.9.9.9" },
    body: JSON.stringify({ email: "victima@ejemplo.test", password: CLAVE, name: "victima", username: "victima" }),
  });
  assert.equal(alta.status, 200);
  // el atacante falla dos veces y a la tercera ya espera, aunque esa tercera lleve la clave buena
  assert.deepEqual([(await desde(corto, "10.0.1.1", "victima@ejemplo.test", "mala-1234567")).status, (await desde(corto, "10.0.1.1", "victima@ejemplo.test", "mala-1234567")).status], [401, 401]);
  const frenado = await desde(corto, "10.0.1.1", "victima@ejemplo.test", CLAVE);
  assert.equal(frenado.status, 429);
  assert.ok(Number(frenado.headers.get("retry-after")) > 0 && Number(frenado.headers.get("retry-after")) <= 30);
  assert.match((await frenado.json()).message, /Demasiados intentos fallidos con esta cuenta/);
  // la víctima, desde otra conexión y a la misma hora, entra con su contraseña
  assert.equal((await desde(corto, "10.0.1.2", "victima@ejemplo.test", CLAVE)).status, 200);
  // los inicios buenos no se cuentan: un fallo y dos aciertos seguidos (lo que admite la librería por IP) no frenan nada
  assert.equal((await desde(corto, "10.0.4.1", "victima@ejemplo.test", "mala-1234567")).status, 401);
  assert.deepEqual([(await desde(corto, "10.0.4.1", "victima@ejemplo.test", CLAVE)).status, (await desde(corto, "10.0.4.1", "victima@ejemplo.test", CLAVE)).status], [200, 200]);
});

test("la espera crece con cada fallo, es por cuenta y origen, y se olvida al entrar bien", () => {
  const f = frenoDeAcceso(3);
  const t0 = 1_000_000;
  f.fallo("a", "1", t0);
  f.fallo("a", "1", t0);
  assert.equal(f.espera("a", "1", t0), 0, "antes del tope no hay espera");
  f.fallo("a", "1", t0);
  assert.equal(f.espera("a", "1", t0), 30);
  assert.equal(f.espera("a", "2", t0), 0, "otro origen no se ve afectado");
  assert.equal(f.espera("b", "1", t0), 0, "ni otra cuenta");
  assert.equal(f.espera("a", "1", t0 + 31_000), 0);
  f.fallo("a", "1", t0 + 31_000);
  assert.equal(f.espera("a", "1", t0 + 31_000), 60);
  f.fallo("a", "1", t0 + 100_000);
  assert.equal(f.espera("a", "1", t0 + 100_000), 120);
  for (let i = 0; i < 20; i++) f.fallo("a", "1", t0 + 200_000 + i);
  assert.equal(f.espera("a", "1", t0 + 200_100), 3600, "tiene tope");
  f.acierto("a", "1");
  assert.equal(f.espera("a", "1", t0 + 200_100), 0);
  // una hora sin fallos y se empieza de cero
  f.fallo("c", "1", t0);
  f.fallo("c", "1", t0);
  f.fallo("c", "1", t0 + 61 * 60_000);
  assert.equal(f.espera("c", "1", t0 + 61 * 60_000), 0);
});

test("la sesión deja líneas en el registro con el id de usuario y sin correo ni IP", async () => {
  const lineas: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lineas.push(a.join(" "));
  try {
    const alta = await app.request(`${ORIGEN}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { origin: ORIGEN, "content-type": "application/json", [INVITATION_HEADER]: INVITACION, [CABECERA]: "10.0.3.1" },
      body: JSON.stringify({ email: "lola@ejemplo.test", password: "una-clave-larga-de-prueba", name: "lola", username: "lola" }),
    });
    assert.equal(alta.status, 200);
    await entrar("10.0.3.2", "nadie2@ejemplo.test");
  } finally {
    console.log = log;
  }
  const texto = lineas.join("\n");
  assert.match(texto, /sesion: cuenta creada usuario=[0-9a-f-]{36}/);
  assert.match(texto, /sesion: abierta usuario=[0-9a-f-]{36}/);
  assert.match(texto, /sesion: POST \/api\/auth\/sign-in\/email 401 \d+ms/);
  assert.doesNotMatch(texto, /ejemplo\.test|10\.0\.3|lola/);
});
