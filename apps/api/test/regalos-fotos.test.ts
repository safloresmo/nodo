import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";

// La foto de una persona o de una idea de «Para regalar» (migración 0064): solo la ve quien la puso, aunque comparta el área de Por comprar.

const ORIGEN = "http://localhost:3000";
let base: Base;
let pool: Pool;
let app: Hono;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let persona = "";
let idea = "";

const SECRETO = "GPSLatitud-19.4326";
function jpegConExif(ancho: number, alto: number): Buffer {
  const exif = Buffer.from(`Exif\0\0${SECRETO}`);
  const largo = exif.length + 2;
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, largo >> 8, largo & 255]), exif, Buffer.from([0xff, 0xc0, 0, 11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 3, 0xff, 0xd9])]);
}
const FOTO = jpegConExif(200, 100);
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const pedir = (ruta: string, quien: Actor | null = ana, init: RequestInit = {}, extra: Record<string, string> = {}) =>
  app.request(ORIGEN + ruta, { ...init, headers: { ...(quien ? { cookie: `sesion=${quien.userId}` } : {}), origin: ORIGEN, ...extra } });
const subir = (ref: string, quien: Actor | null, bytes: Buffer = FOTO, extra: Record<string, string> = {}) =>
  pedir(`/api/regalo-foto/${ref}`, quien, { method: "POST", body: Uint8Array.from(bytes).buffer as ArrayBuffer }, { "content-type": "image/jpeg", ...extra });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  const registro = createRegistry(acciones);
  const p = (await runAction(pool, registro, ana, "nucleo.guardar_persona_de_regalos", { nombre: "Elena" })) as any;
  persona = p.persona.id;
  idea = ((await runAction(pool, registro, ana, "nucleo.guardar_idea_de_regalo", { persona, nombre: "Tetera" })) as any).idea;
  const auth = {
    api: { getSession: async ({ headers }: { headers: Headers }) => { const id = /sesion=([\w-]+)/.exec(headers.get("cookie") ?? "")?.[1]; return id ? { user: { id } } : null; } },
    handler: async () => new Response("auth"),
  } as never;
  app = createApp({ pool, auth, registry: registro, origin: ORIGEN });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("quien la puso la sube, la ve y la quita; no viaja ningún metadato y no se guarda en cachés compartidas", async () => {
  assert.equal((await pedir(`/api/regalo-foto/${persona}`)).status, 404, "sin foto todavía");
  assert.equal((await subir(persona, ana)).status, 204);
  assert.equal((await subir(idea, ana)).status, 204);
  const r = await pedir(`/api/regalo-foto/${persona}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.equal(r.headers.get("cache-control"), "private, no-cache");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.ok(!bytes.includes(SECRETO) && !bytes.includes("Exif"), "ni EXIF ni ubicación");
  assert.equal((await pedir(`/api/regalo-foto/${persona}`, ana, {}, { "if-none-match": r.headers.get("etag")! })).status, 304);
  const leidas = await withActor(pool, ana, async (tx) => (await tx.query("select * from app.regalo_fotos_propias()")).rows);
  assert.equal(leidas.length, 2);
  const registro = createRegistry(acciones);
  const lectura = (await runAction(pool, registro, ana, "nucleo.leer_regalos", {})) as any;
  assert.deepEqual([lectura.personas[0].foto, lectura.personas[0].ideas[0].foto], [true, true]);
  assert.equal((await pedir(`/api/regalo-foto/${idea}`, ana, { method: "DELETE" })).status, 204);
  assert.equal((await pedir(`/api/regalo-foto/${idea}`)).status, 404);
  assert.equal((await pedir(`/api/regalo-foto/${idea}`, ana, { method: "DELETE" })).status, 404);
});

test("otra persona, sin sesión o con llave, no sabe que existe y no la cambia", async () => {
  assert.equal((await pedir(`/api/regalo-foto/${persona}`, beto)).status, 404);
  assert.equal((await subir(persona, beto)).status, 404);
  assert.equal((await pedir(`/api/regalo-foto/${persona}`, beto, { method: "DELETE" })).status, 404);
  assert.equal((await pedir(`/api/regalo-foto/${persona}`, null)).status, 401);
  assert.equal((await subir(persona, null)).status, 401);
  const llave = { authorization: "Bearer nk_cualquiera" };
  assert.equal((await pedir(`/api/regalo-foto/${persona}`, ana, {}, llave)).status, 404);
  assert.equal((await subir(persona, ana, FOTO, llave)).status, 404);
  assert.equal((await pedir(`/api/regalo-foto/${persona}`, ana, { method: "DELETE" }, llave)).status, 404);
  const conLlave: Actor = { userId: ana.userId, keyId: randomUUID() };
  await assert.rejects(withActor(pool, conLlave, (tx) => tx.query("select app.regalo_foto_poner($1, 'image/jpeg', 2, 2, $2, 1000000)", [persona, FOTO])), /sin actor/);
  assert.equal((await withActor(pool, conLlave, (tx) => tx.query("select * from app.regalo_foto_de($1)", [persona]))).rowCount, 0);
  const ajeno = await pedir(`/api/regalo-foto/${persona}`, ana, { method: "POST", body: FOTO.toString("latin1") }, { "content-type": "text/plain", origin: "https://otro.ejemplo" });
  assert.equal(ajeno.status, 403);
  assert.equal((await subir(randomUUID(), ana)).status, 404);
  assert.equal((await subir(persona, ana, Buffer.from("no es una foto"))).status, 400);
  assert.equal((await sql("select count(*)::int as n from gift_photos where user_id = $1", [beto.userId]))[0].n, 0);
});
