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
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// /api/v1/cambios: lo que se escribe en el libro llega a quien lo puede leer, y a nadie más.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
const cookie = {} as Record<"ana" | "beto", string>;
const ids = {} as Record<"anaCasa" | "betoArea", string>;
let llave = "";

async function pedir(path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  if (res.headers.get("content-type")?.startsWith("text/event-stream")) return { status: res.status, res, json: null as any };
  return { status: res.status, res, json: (await res.json().catch(() => null)) as any, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const como = (quien: keyof typeof cookie) => async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: cookie[quien] })).json;
const ana = como("ana");
const beto = como("beto");

/** Abre el canal y junta lo que llega; `cerrar` lo suelta. */
async function escuchar(quien: keyof typeof cookie) {
  const r = await pedir("/api/v1/cambios", { cookie: cookie[quien] });
  assert.equal(r.status, 200);
  let texto = "";
  const lector = r.res.body!.getReader();
  void (async () => {
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await lector.read().catch(() => ({ done: true, value: undefined }));
      if (done) return;
      texto += dec.decode(value);
    }
  })();
  return { r, texto: () => texto, cerrar: () => lector.cancel() };
}
const esperar = async (f: () => boolean, ms = 4000) => {
  for (const fin = Date.now() + ms; Date.now() < fin && !f(); ) await new Promise((r) => setTimeout(r, 25));
  return f();
};
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry: createRegistry(acciones), origin: ORIGEN, maxPerMinute: 100000, cambiosLatidoMs: 100, cambiosPorPersona: 2 });
  for (const usuario of ["ana", "beto"] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${usuario}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: usuario, username: usuario }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    cookie[usuario] = r.cookie!;
  }
  const espacio = (name: typeof ana) => name("nucleo.listar_espacios").then((r: any) => r.espacios[0].espacio as string);
  ids.anaCasa = (await ana("nucleo.crear_area", { espacio: await espacio(ana), nombre: "Casa", motivo: "m" })).area;
  ids.betoArea = (await beto("nucleo.crear_area", { espacio: await espacio(beto), nombre: "Taller", motivo: "m" })).area;
  llave = (await ana("nucleo.crear_llave", { nombre: "agente", areas: [{ area: ids.anaCasa, nivel: "definicion" }] })).token;
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

const conLlave = (area: string, clave: string) => pedir("/api/v1/acciones/nucleo.crear_coleccion", { body: { area, clave, nombre: clave, campos: { nombre: { tipo: "texto" } }, motivo: "m" }, headers: { authorization: `Bearer ${llave}` } });

test("sin sesión no hay canal, y una llave tampoco entra", async () => {
  assert.equal((await pedir("/api/v1/cambios")).status, 401);
  const r = await pedir("/api/v1/cambios", { cookie: cookie.ana, headers: { authorization: `Bearer ${llave}` } });
  assert.equal(r.status, 401);
  assert.equal(r.json.error, "sin_sesion");
});

test("el cambio de una llave en un área que se lee llega; el de un área ajena, no", async () => {
  const delAna = await escuchar("ana");
  const delBeto = await escuchar("beto");
  const cab = delAna.r.res.headers;
  assert.equal(cab.get("cache-control"), "no-cache, no-transform");
  assert.equal(cab.get("x-accel-buffering"), "no");
  assert.equal((await conLlave(ids.anaCasa, "piezas")).status, 200);
  assert.ok(await esperar(() => delAna.texto().includes("event: cambio")), "Ana ve lo que su llave escribió en Casa");
  assert.ok(delAna.texto().includes(ids.anaCasa));
  // el área de Beto la escribe Beto: Ana no recibe nada, y Beto no se entera del área de Ana
  const antes = delAna.texto().length;
  assert.equal((await beto("nucleo.crear_coleccion", { area: ids.betoArea, clave: "cosas", nombre: "Cosas", campos: { nombre: { tipo: "texto" } }, motivo: "m" })).error, undefined);
  assert.ok(await esperar(() => delBeto.texto().includes(ids.betoArea)));
  await pausa(600);
  assert.ok(!delAna.texto().slice(antes).includes("event:"), "Ana no recibe cambios de un área que no lee");
  assert.ok(!delAna.texto().includes(ids.betoArea) && !delBeto.texto().includes(ids.anaCasa), "ningún id ajeno viaja");
  await delAna.cerrar();
  await delBeto.cerrar();
});

test("manda un latido cada tanto", async () => {
  const c = await escuchar("ana");
  assert.ok(await esperar(() => c.texto().includes(": latido")));
  await c.cerrar();
});

test("cada persona tiene un tope de pantallas, y al cerrar una se libera", async () => {
  const a = await escuchar("ana");
  const b = await escuchar("ana");
  const tercera = await pedir("/api/v1/cambios", { cookie: cookie.ana });
  assert.equal(tercera.status, 429);
  assert.equal(tercera.json.error, "limite");
  await a.cerrar();
  await pausa(50);
  const otra = await pedir("/api/v1/cambios", { cookie: cookie.ana });
  assert.equal(otra.status, 200);
  await otra.res.body!.cancel();
  await b.cerrar();
});

test("en un espacio compartido llega a todos los que leen el área, y a las demás pantallas de quien escribió", async () => {
  const { espacio } = await ana("nucleo.crear_espacio", { nombre: "Casa compartida" });
  const cocina = (await ana("nucleo.crear_area", { espacio, nombre: "Cocina", motivo: "m" })).area;
  const privada = (await ana("nucleo.crear_area", { espacio, nombre: "Privada", motivo: "m" })).area;
  const inv = await ana("nucleo.invitar", { espacio, rol: "miembro", areas: [{ area: cocina, nivel: "leer" }], motivo: "m" });
  assert.equal((await beto("nucleo.aceptar_invitacion", { token: inv.token })).error, undefined);
  const pestanaA = await escuchar("ana");
  const pestanaB = await escuchar("ana");
  const delBeto = await escuchar("beto");
  const escribir = (area: string, clave: string) => ana("nucleo.crear_coleccion", { area, clave, nombre: clave, campos: { nombre: { tipo: "texto" } }, motivo: "m" });

  await escribir(cocina, "ollas");
  for (const c of [pestanaA, pestanaB, delBeto]) assert.ok(await esperar(() => c.texto().includes(cocina)), "todos los que leen Cocina se enteran, también la otra pantalla de quien escribió");

  await escribir(privada, "secretos");
  assert.ok(await esperar(() => pestanaA.texto().includes(privada) && pestanaB.texto().includes(privada)));
  await pausa(600);
  assert.ok(!delBeto.texto().includes(privada), "Beto no se entera de un área que no lee");
  await Promise.all([pestanaA.cerrar(), pestanaB.cerrar(), delBeto.cerrar()]);
});
