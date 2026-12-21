import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { politicaDeContenido } from "../src/politica.ts";

const ORIGEN = "http://localhost:3000";
let base: Base;
let pool: Pool;
let app: Hono;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
const PNG = Buffer.from("89504e470d0a1a0a0000000d494844520000000200000002080000000057dd52f8", "hex");
const HUELLA = createHash("sha256").update(PNG).digest("hex");
const JPEG = (ancho: number, alto: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 3, 0xff, 0xd9]);
let lista = "";
let fallida = "";
let pendiente = "";
let sinFila = "";
let area = "";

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

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [cleo, "cleo"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  const esquema = JSON.stringify({ campos: { cosa: { tipo: "texto" }, foto: { tipo: "imagen" } } });
  const registros = await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'compras', 'Compras') returning id", [ws])).rows[0].id;
    const col = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, esquema])).rows[0].id;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
    const ids: string[] = [];
    for (const c of ["lista", "fallida", "pendiente", "sin fila"]) {
      ids.push((await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, col, JSON.stringify({ cosa: c, foto: `https://cdn.ejemplo.com/${c.replace(" ", "-")}.png` }), ana.userId])).rows[0].id);
    }
    return ids;
  });
  [lista, fallida, pendiente, sinFila] = registros as [string, string, string, string];
  // el trigger ya anotó lo pendiente; aquí se deja cada una en el estado que se quiere probar
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 2, 2, $2, $3)", [HUELLA, PNG.length, PNG]);
  await sql("update imagenes_de_registro set estado = 'lista', huella = $2 where registro_id = $1", [lista, HUELLA]);
  await sql("update imagenes_de_registro set estado = 'fallo', motivo = 'El sitio de la imagen respondió 404: ya no está.' where registro_id = $1", [fallida]);
  await sql("delete from imagenes_de_registro where registro_id = $1", [sinFila]);
  const auth = {
    api: { getSession: async ({ headers }: { headers: Headers }) => { const id = /sesion=([\w-]+)/.exec(headers.get("cookie") ?? "")?.[1]; return id ? { user: { id } } : null; } },
    handler: async () => new Response("auth"),
  } as never;
  app = createApp({ pool, auth, registry: createRegistry(acciones), origin: ORIGEN });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("quien puede leer el registro recibe la foto, con el tipo fijado por lo comprobado y cabeceras que no dejan ejecutar nada", async () => {
  const r = await pedir(`/api/imagen/${lista}/foto`);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.headers.get("content-disposition") ?? "", /^inline; filename="imagen\.png"$/);
  assert.match(r.headers.get("cache-control") ?? "", /^private, max-age=\d+$/);
  assert.match(r.headers.get("content-security-policy") ?? "", /default-src 'none'.*sandbox/);
  assert.equal(r.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(r.headers.get("etag"), `"${HUELLA}"`);
});

test("con la copia del navegador al día responde 304 sin mandar los bytes", async () => {
  const r = await pedir(`/api/imagen/${lista}/foto`, ana, {}, { "if-none-match": `"${HUELLA}"` });
  assert.equal(r.status, 304);
  assert.equal((await r.arrayBuffer()).byteLength, 0);
  assert.equal((await pedir(`/api/imagen/${lista}/foto`, ana, {}, { "if-none-match": '"otra"' })).status, 200);
});

test("foto de perfil: valida bytes, solo cambia la propia con sesión y oculta a quien no comparte", async () => {
  const subida = (actor: Actor, id: string, bytes: Buffer, extra: Record<string, string> = {}) => pedir("/api/perfil/foto", actor, { method: "PUT", body: Uint8Array.from(bytes).buffer as ArrayBuffer }, { "content-type": "image/jpeg", ...extra });
  for (const [bytes, esperado] of [[Buffer.from("<svg></svg>"), 400], [Buffer.from("<html>fake</html>"), 400], [JPEG(513, 256), 400], [Buffer.alloc(200 * 1024 + 1), 413]] as const) assert.equal((await subida(ana, ana.userId, bytes)).status, esperado);
  const original = JPEG(256, 256);
  assert.equal((await subida(ana, ana.userId, original)).status, 204);
  const visible = await pedir(`/api/perfil/${ana.userId}/foto`, beto);
  assert.equal(visible.status, 200);
  assert.deepEqual(Buffer.from(await visible.arrayBuffer()), original);
  assert.equal(visible.headers.get("content-type"), "image/jpeg");
  assert.equal(visible.headers.get("x-content-type-options"), "nosniff");
  assert.match(visible.headers.get("cache-control") ?? "", /private, max-age=/);
  assert.equal((await pedir(`/api/perfil/${ana.userId}/foto`, cleo)).status, 404);
  assert.equal((await subida(beto, beto.userId, JPEG(128, 128))).status, 204);
  const sigueIgual = await pedir(`/api/perfil/${ana.userId}/foto`, beto);
  assert.deepEqual(Buffer.from(await sigueIgual.arrayBuffer()), original, "otra persona cambia su propia fila, nunca la de Ana");
  assert.equal((await subida(beto, ana.userId, JPEG(100, 100), { authorization: "Bearer nodo_fake" })).status, 401);
  assert.equal((await pedir(`/api/perfil/${ana.userId}/foto`, null)).status, 404);
  assert.equal((await pedir("/api/perfil/foto", ana, { method: "DELETE" })).status, 429);
  await sql("update fotos_de_perfil_cambios set en = now() - interval '2 hours' where user_id = $1", [ana.userId]);
  assert.equal((await pedir("/api/perfil/foto", ana, { method: "DELETE" })).status, 204);
  assert.equal((await pedir(`/api/perfil/${ana.userId}/foto`, beto)).status, 404);
});

test("lo que no está lista no se entrega, y lo que no se puede ver se dice igual que lo que no existe", async () => {
  const f = await pedir(`/api/imagen/${fallida}/foto`);
  assert.deepEqual([f.status, f.headers.get("x-imagen"), f.headers.get("cache-control")], [404, "fallo", "no-store"]);
  assert.equal((await pedir(`/api/imagen/${pendiente}/foto`)).headers.get("x-imagen"), "pendiente");
  assert.equal((await pedir(`/api/imagen/${sinFila}/foto`)).headers.get("x-imagen"), "ninguna");
  // Cleo no pertenece a esa área: ni la foto lista ni el estado de las demás se le dejan ver
  for (const id of [lista, fallida, pendiente, randomUUID()]) {
    const r = await pedir(`/api/imagen/${id}/foto`, cleo);
    assert.deepEqual([r.status, r.headers.get("x-imagen")], [404, "ninguna"], id);
    assert.deepEqual(await (await pedir(`/api/imagen/${id}/foto/estado`, cleo)).json(), { estado: "ninguna", motivo: null, ancho: null, alto: null }, id);
    assert.equal((await pedir(`/api/imagen/${id}/foto/reintentar`, cleo, { method: "POST" })).status, 404, id);
  }
});

test("sin sesión no hay nada: ni con la cookie de otro ni con una llave", async () => {
  assert.equal((await pedir(`/api/imagen/${lista}/foto`, null)).status, 401);
  assert.equal((await pedir(`/api/imagen/${lista}/foto/estado`, null)).status, 401);
  assert.equal((await pedir(`/api/imagen/${lista}/foto`, null, {}, { authorization: "Bearer nk_cualquiera" })).status, 401);
  assert.equal((await pedir(`/api/imagen/${lista}/foto`, null, {}, { cookie: `sesion=${randomUUID()}` })).status, 404, "una sesión sin cuenta no ve nada");
});

test("las rutas no aceptan huellas ni nombres raros: solo un registro y un campo", async () => {
  for (const ruta of [`/api/imagen/${HUELLA}/foto`, `/api/imagen/${lista}/Foto`, `/api/imagen/${lista}/foto.png`, `/api/imagen/${lista}/..%2F..%2Fetc`, `/api/imagen/${lista}/${"a".repeat(80)}`, `/api/imagen/no-es-uuid/foto`]) {
    const r = await pedir(ruta);
    assert.ok([404].includes(r.status), `${ruta} → ${r.status}`);
  }
  assert.equal((await pedir(`/api/imagen/${lista}/foto`, ana, { method: "POST" })).status, 404);
});

test("el estado dice el motivo en español, y la foto lista trae sus medidas para reservar el espacio", async () => {
  assert.deepEqual(await (await pedir(`/api/imagen/${lista}/foto/estado`)).json(), { estado: "lista", motivo: null, ancho: 2, alto: 2 });
  assert.deepEqual(await (await pedir(`/api/imagen/${fallida}/foto/estado`)).json(), { estado: "fallo", motivo: "El sitio de la imagen respondió 404: ya no está.", ancho: null, alto: null });
  assert.equal((await (await pedir(`/api/imagen/${pendiente}/foto/estado`)).json()).estado, "pendiente");
  assert.equal((await (await pedir(`/api/imagen/${sinFila}/foto/estado`)).json()).estado, "ninguna");
  // quien solo lee también la ve
  assert.equal((await pedir(`/api/imagen/${lista}/foto`, beto)).status, 200);
});

test("reintentar: quien escribe la vuelve a encolar; quien solo lee no; el origen se comprueba", async () => {
  const r = await pedir(`/api/imagen/${fallida}/foto/reintentar`, ana, { method: "POST" });
  assert.deepEqual([r.status, (await r.json()).estado], [200, "pendiente"]);
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'imagen' and key = $1 and state = 'pending'", [`imagen:${fallida}`]))[0].n, 1);
  assert.equal((await pedir(`/api/imagen/${fallida}/foto/reintentar`, beto, { method: "POST" })).status, 404);
  // sin la foto en la fila (la cuenta que la pidió se borró), reintentar la rehace
  assert.equal((await (await pedir(`/api/imagen/${sinFila}/foto/reintentar`, ana, { method: "POST" })).json()).estado, "pendiente");
  // otra página no puede pedirlo en nombre de la persona
  const ajeno = await app.request(ORIGEN + `/api/imagen/${fallida}/foto/reintentar`, { method: "POST", headers: { cookie: `sesion=${ana.userId}`, origin: "https://malo.ejemplo.com" } });
  assert.equal(ajeno.status, 403);
});

test("la política de contenido no se abre a ningún dominio de fuera: las fotos salen de este servidor", () => {
  const p = politicaDeContenido();
  assert.match(p, /img-src 'self' data:(;|$)/);
  assert.doesNotMatch(p, /https:|\*|http:/);
});

test("la vista de un enlace: estado en JSON y miniatura con las mismas cabeceras que la foto, solo para quien puede leer", async () => {
  const [ws] = await sql("select workspace_id from areas where id = $1", [area]);
  const col = (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'sitios', 'Sitios', $3) returning id", [ws.workspace_id, area, JSON.stringify({ campos: { cosa: { tipo: "texto" }, enlace: { tipo: "enlace" } } })]))[0].id;
  const registro = (await withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws.workspace_id, area, col, JSON.stringify({ cosa: "x", enlace: "https://tienda.ejemplo.com/a" }), ana.userId]))).rows[0].id as string;
  const estado = async (quien: Actor | null) => (await pedir(`/api/vista/${registro}/enlace`, quien)).json();
  assert.deepEqual(await estado(ana), { estado: "pendiente", titulo: null, sitio: null, imagen: false });
  assert.equal((await pedir(`/api/vista/${registro}/enlace/imagen`)).status, 404);
  await sql("update vistas_de_enlace set estado = 'lista', titulo = 'Zapatos', sitio = 'Tienda', imagen_huella = $2 where registro_id = $1", [registro, HUELLA]);
  assert.deepEqual(await estado(beto), { estado: "lista", titulo: "Zapatos", sitio: "Tienda", imagen: true });
  const r = await pedir(`/api/vista/${registro}/enlace/imagen`);
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  for (const c of ["content-type", "x-content-type-options", "content-disposition", "cache-control", "content-security-policy", "cross-origin-resource-policy", "etag"]) {
    assert.equal(r.headers.get(c), (await pedir(`/api/imagen/${lista}/foto`)).headers.get(c), c);
  }
  assert.equal((await pedir(`/api/vista/${registro}/enlace/imagen`, ana, {}, { "if-none-match": `"${HUELLA}"` })).status, 304);
  // otra cuenta y quien no inició sesión: igual que si no existiera
  assert.deepEqual(await estado(cleo), { estado: "ninguna", titulo: null, sitio: null, imagen: false });
  assert.equal((await pedir(`/api/vista/${registro}/enlace/imagen`, cleo)).status, 404);
  assert.equal((await pedir(`/api/vista/${registro}/enlace`, null)).status, 401);
  assert.equal((await pedir(`/api/vista/no-es-un-registro/enlace`)).status, 404);
});
