import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { accionesRecuerdos } from "@nodo/recuerdos";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";

// La foto de un día de «Recuerdos» (migración 0090): solo la ve quien la puso, solo con sesión, y la limpieza de fotos no se la lleva.

const ORIGEN = "http://localhost:3000";
let base: Base;
let pool: Pool;
let app: Hono;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let dia = "";

const SECRETO = "GPSLatitud-19.4326";
function jpegConExif(ancho: number, alto: number): Buffer {
  const exif = Buffer.from(`Exif\0\0${SECRETO}`);
  const largo = exif.length + 2;
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, largo >> 8, largo & 255]), exif, Buffer.from([0xff, 0xc0, 0, 11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 3, 0xff, 0xd9])]);
}
const FOTO = jpegConExif(200, 100);
const pedir = (ruta: string, quien: Actor | null = ana, init: RequestInit = {}, extra: Record<string, string> = {}) =>
  app.request(ORIGEN + ruta, { ...init, headers: { ...(quien ? { cookie: `sesion=${quien.userId}` } : {}), origin: ORIGEN, ...extra } });
const subir = (ref: string, quien: Actor | null, bytes: Buffer = FOTO, extra: Record<string, string> = {}) =>
  pedir(`/api/recuerdo-foto/${ref}`, quien, { method: "POST", body: Uint8Array.from(bytes).buffer as ArrayBuffer }, { "content-type": "image/jpeg", ...extra });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  const registro = createRegistry([...acciones, ...accionesRecuerdos()]);
  dia = ((await runAction(pool, registro, ana, "recuerdos.anotar_dia", { texto: "Comimos con mi abuela" })) as any).recuerdo.id;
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

test("quien la puso la sube, la ve y la quita; sin metadatos y sin cachés compartidas", async () => {
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`)).status, 404, "sin foto todavía");
  assert.equal((await subir(dia, ana)).status, 204);
  const r = await pedir(`/api/recuerdo-foto/${dia}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.equal(r.headers.get("cache-control"), "private, no-cache");
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.ok(!bytes.includes(SECRETO) && !bytes.includes("Exif"), "ni EXIF ni ubicación");
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`, ana, {}, { "if-none-match": r.headers.get("etag")! })).status, 304);
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select * from app.recuerdo_fotos_propias()"))).rowCount, 1, "el día sabe que tiene foto");
});

test("la limpieza de fotos huérfanas no se lleva la de un día, aunque pasen dos días", async () => {
  const quitadas = (await withActor(pool, null, (tx) => tx.query("select app.imagenes_limpiar($1) as n", [new Date(Date.now() + 2 * 86_400_000)]))).rows[0].n;
  assert.equal(typeof quitadas, "number");
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`)).status, 200);
});

test("otra persona, sin sesión o con llave, no sabe que existe y no la cambia", async () => {
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`, beto)).status, 404);
  assert.equal((await subir(dia, beto)).status, 404);
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`, beto, { method: "DELETE" })).status, 404);
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`, null)).status, 401);
  assert.equal((await subir(dia, null)).status, 401);
  const llave = { authorization: "Bearer nk_cualquiera" };
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`, ana, {}, llave)).status, 404);
  assert.equal((await subir(dia, ana, FOTO, llave)).status, 404);
  const conLlave: Actor = { userId: ana.userId, keyId: randomUUID() };
  await assert.rejects(withActor(pool, conLlave, (tx) => tx.query("select app.recuerdo_foto_poner($1, 'image/jpeg', 2, 2, $2, 1000000)", [dia, FOTO])), /sin actor/);
  assert.equal((await withActor(pool, conLlave, (tx) => tx.query("select * from app.recuerdo_foto_de($1)", [dia]))).rowCount, 0);
  assert.equal((await subir(randomUUID(), ana)).status, 404);
  assert.equal((await subir(dia, ana, Buffer.from("no es una foto"))).status, 400);
});

test("quitarla deja el día sin foto y quitar el día se lleva la foto", async () => {
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`, ana, { method: "DELETE" })).status, 204);
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`)).status, 404);
  assert.equal((await subir(dia, ana)).status, 204);
  const registro = createRegistry([...acciones, ...accionesRecuerdos()]);
  await runAction(pool, registro, ana, "recuerdos.quitar_dia", { recuerdo: dia });
  assert.equal((await pedir(`/api/recuerdo-foto/${dia}`)).status, 404);
});
