import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";
import { after, before, test } from "node:test";
import { type Actor, type Pool, type Tx, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { crearCola } from "../src/cola.ts";
import { bajarFoto, manejadorDeImagen } from "../src/imagenes.ts";
import type { OpcionesDeRed } from "../src/logos.ts";

// Las fotos de los registros, de punta a punta y sin red real: la base anota lo pendiente al guardar, el trabajo baja de un
// servidor de mentira que vive en 127.0.0.1 (los nombres falsos se resuelven hacia él, o hacia una dirección interna) y la
// base entrega los bytes solo a quien puede leer el registro.

let base: Base;
let pool: Pool;
let servidor: Server;
let puerto = 0;
let peticiones: { url: string; cabeceras: IncomingMessage["headers"] }[] = [];
let rutas: Record<string, (res: ServerResponse) => void> = {};
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
let area = "";
let col = "";
let areaDeCleo = "";
let colDeCleo = "";

const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const trozo = (t: string, d: Buffer) => Buffer.concat([be32(d.length), Buffer.from(t), d, be32(crc32(Buffer.concat([Buffer.from(t), d])))]);
const png = (ancho = 2, alto = 2, relleno = 0) =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", Buffer.concat([be32(ancho), be32(alto), Buffer.from([8, 0, 0, 0, 0])])), trozo("tEXt", Buffer.from("Author\0alguien")), trozo("IDAT", deflateSync(Buffer.alloc(2 + relleno))), trozo("IEND", Buffer.alloc(0))]);
const FOTO = png();
const enviar = (tipo: string, cuerpo: Buffer | string, estado = 200, extra: Record<string, string> = {}) => (res: ServerResponse) => {
  res.writeHead(estado, { "content-type": tipo, ...extra });
  res.end(cuerpo);
};

const DIRECCION: Record<string, string> = { "tienda.ejemplo.com": "127.0.0.1", "cdn.ejemplo.com": "127.0.0.1", "interno.ejemplo.com": "10.0.0.5" };
const red = (): OpcionesDeRed => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h) => (DIRECCION[h] ? [{ address: DIRECCION[h], family: 4 }] : []), tiempoMs: 1500 });
const url = (ruta: string, host = "tienda.ejemplo.com") => `http://${host}:${puerto}${ruta}`;

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const como = <T = any>(quien: Actor | null, texto: string, args: unknown[] = []) => withActor(pool, quien, (tx) => tx.query(texto, args)).then((r) => r.rows as T[]);
const cola = (topePorPersona?: number) => crearCola({ pool, manejadores: { imagen: manejadorDeImagen({ pool, red: red(), topePorPersona }) } });
// el servidor de mentira es http y la validación del borde (solo https) lo rechazaría: se escribe directo, como lo haría cualquier
// vía que se saltara esa validación, para comprobar que la base y el trabajo se defienden solos
const guardar = (quien: Actor, c: string, datos: object) =>
  withActor(pool, quien, async (tx: Tx) => {
    const r = (await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, area_id, id, $2::jsonb, $3 from collections where id = $1 returning id", [c, JSON.stringify(datos), quien.userId])).rows[0];
    return { recordId: r.id as string };
  });
const cambiar = (quien: Actor, _c: string, recordId: string, _version: number, patch: object) =>
  withActor(pool, quien, (tx: Tx) => tx.query("update records set data = data || $2::jsonb, version = version + 1 where id = $1", [recordId, JSON.stringify(patch)]));
const estado = async (registro: string, campo = "foto", quien: Actor = ana) => (await como(quien, "select * from app.imagen_estado($1, $2)", [registro, campo]))[0];
const procesar = async (tope?: number) => {
  await sql("update jobs set run_at = now() where kind = 'imagen' and state = 'pending'");
  return cola(tope).procesar();
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [cleo, "cleo"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  const esquema = JSON.stringify({ campos: { cosa: { tipo: "texto", requerido: true }, foto: { tipo: "imagen" }, otra: { tipo: "imagen" } } });
  await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'compras', 'Compras') returning id", [ws])).rows[0].id;
    col = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, esquema])).rows[0].id;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
  });
  await withActor(pool, cleo, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Otra') as ws")).rows[0].ws;
    areaDeCleo = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'compras', 'Suyo') returning id", [ws])).rows[0].id;
    colDeCleo = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, areaDeCleo, esquema])).rows[0].id;
  });
  servidor = createServer((req, res) => {
    peticiones.push({ url: req.url ?? "", cabeceras: req.headers });
    (rutas[req.url ?? ""] ?? enviar("text/plain", "no hay", 404))(res);
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  rutas = { "/zapatos.png": enviar("image/png", FOTO) };
});
after(async () => {
  servidor?.close();
  await pool?.end();
  await base?.stop();
});

test("las tablas no se tocan directo y lo que escribe el trabajo pide una persona con sesión", async () => {
  await assert.rejects(como(ana, "select * from imagenes"), /permission denied/);
  await assert.rejects(como(ana, "select * from imagenes_de_registro"), /permission denied/);
  await assert.rejects(como(ana, "insert into imagenes_pedidas (user_id) values ($1)", [ana.userId]), /permission denied/);
  const r = randomUUID();
  await assert.rejects(como(null, "select app.imagen_guardar($1, 'foto', 'https://x.ejemplo.com/a.png', 'image/png', 1, 1, $2, 1000)", [r, Buffer.from([1])]), /sin actor/);
  await assert.rejects(como({ userId: ana.userId, keyId: randomUUID() }, "select app.imagen_fallar($1, 'foto', 'x', 'y')", [r]), /sin actor/);
  await assert.rejects(como(ana, "select app.imagenes_limpiar(now())"), /solo el proceso de trabajos/);
  assert.deepEqual(await como(null, "select * from app.imagen_estado($1, 'foto')", [r]), []);
});

test("el borde solo deja pasar direcciones https sin credenciales", async () => {
  const guardarEnElBorde = (foto: unknown) => withActor(pool, ana, (tx: Tx) => applyChange(tx, { collectionId: col, change: { kind: "create", data: { cosa: "x", foto } }, reason: "prueba" }));
  for (const foto of ["http://cdn.ejemplo.com/a.png", "data:image/png;base64,AAAA", "https://yo:clave@cdn.ejemplo.com/a.png", `https://cdn.ejemplo.com/${"a".repeat(2000)}`, "javascript:alert(1)"]) {
    await assert.rejects(guardarEnElBorde(foto), /imagen/, foto.slice(0, 40));
  }
  const bueno = await guardarEnElBorde("https://cdn.ejemplo.com/a.png");
  assert.equal((await estado(bueno.recordId))?.estado, "pendiente");
  await sql("delete from imagenes_de_registro; delete from jobs where kind = 'imagen'");
});

test("guardar un registro con foto la deja pendiente y encola un solo trabajo; sin foto no hay nada", async () => {
  await sql("delete from imagenes_pedidas");
  const sin = await guardar(ana, col, { cosa: "Nada" });
  assert.equal(await estado(sin.recordId), undefined);
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'imagen'"))[0].n, 0);
  const r = await guardar(ana, col, { cosa: "Zapatos", foto: url("/zapatos.png"), otra: url("/zapatos.png?b=1") });
  assert.deepEqual([(await estado(r.recordId))?.estado, (await estado(r.recordId, "otra"))?.estado], ["pendiente", "pendiente"]);
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'imagen' and key = $1", [`imagen:${r.recordId}`]))[0].n, 1);
  // guardar de nuevo con la misma dirección no vuelve a pedir nada; cambiarla sí
  await cambiar(ana, col, r.recordId, 1, { cosa: "Zapatos rojos" });
  assert.equal((await sql("select count(*)::int as n from imagenes_pedidas where user_id = $1", [ana.userId]))[0].n, 2);
  // quitar la foto suelta el campo
  await cambiar(ana, col, r.recordId, 2, { otra: null });
  assert.equal(await estado(r.recordId, "otra"), undefined);
  await sql("delete from jobs where kind = 'imagen'");
});

test("el trabajo baja la foto, la limpia, la guarda una vez por contenido y la entrega solo a quien puede leer el registro", async () => {
  await sql("delete from imagenes_de_registro");
  peticiones = [];
  const a = await guardar(ana, col, { cosa: "Zapatos", foto: url("/zapatos.png") });
  const b = await guardar(ana, col, { cosa: "Mismos zapatos", foto: url("/zapatos.png", "cdn.ejemplo.com") });
  assert.deepEqual(await procesar(), { hechos: 2, fallidos: 0 });
  assert.equal((await estado(a.recordId))?.estado, "lista");
  assert.equal((await estado(b.recordId))?.estado, "lista");
  const filas = await sql("select tipo, ancho, alto, tamano, datos from imagenes");
  assert.equal(filas.length, 1, "dos registros con la misma foto guardan sus bytes una vez");
  assert.deepEqual([filas[0].tipo, filas[0].ancho, filas[0].alto], ["image/png", 2, 2]);
  assert.ok(!Buffer.from(filas[0].datos).includes("alguien"), "sin los metadatos del original");
  // el servidor de la foto solo ve un agente genérico: nada de cookies, referencia ni cabeceras de la persona
  const c = peticiones[0]!.cabeceras;
  assert.equal(c["user-agent"], "Nodo/1.0");
  assert.equal(c.cookie, undefined);
  assert.equal(c.referer, undefined);
  assert.equal(c.authorization, undefined);
  // quien puede leer el registro la recibe; quien no, ni sabe que existe
  const dueña = (await como(ana, "select * from app.imagen_de($1, 'foto')", [a.recordId]))[0];
  assert.equal(dueña.tipo, "image/png");
  assert.equal((await como(beto, "select * from app.imagen_de($1, 'foto')", [a.recordId])).length, 1, "un miembro con permiso de lectura la ve");
  assert.deepEqual(await como(cleo, "select * from app.imagen_de($1, 'foto')", [a.recordId]), []);
  assert.deepEqual(await como(cleo, "select * from app.imagen_estado($1, 'foto')", [a.recordId]), []);
  assert.deepEqual(await como(null, "select * from app.imagen_de($1, 'foto')", [a.recordId]), []);
  // conocer la huella no sirve de nada: no hay forma de pedir por huella
  assert.deepEqual(await como(cleo, "select * from app.imagen_de($1, 'foto')", [randomUUID()]), []);
  // una llave de agente sin esa área tampoco la ve
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'sin area', 'llave', $2, 'nk_x') returning id", [ana.userId, randomUUID()]))[0].id;
  assert.deepEqual(await como({ userId: ana.userId, keyId: llave }, "select * from app.imagen_de($1, 'foto')", [a.recordId]), []);
});

test("lo que no es una foto, o no se puede bajar, queda con su motivo y el registro se guarda igual", async () => {
  await sql("delete from imagenes_de_registro");
  await sql("delete from imagenes");
  const grande = Buffer.alloc(5 * 1024 * 1024 + 10, 1);
  rutas = {
    "/svg.png": enviar("image/png", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script></svg>'),
    "/pagina.jpg": enviar("image/jpeg", "<html><script>alert(1)</script></html>"),
    "/falta.png": enviar("text/plain", "no", 404),
    "/grande.png": enviar("image/png", grande),
    "/bomba.png": enviar("image/png", png(30000, 30000)),
    "/danada.png": enviar("image/png", FOTO.subarray(0, 30)),
    "/a-lo-interno": (res) => res.writeHead(302, { location: `http://interno.ejemplo.com:${puerto}/secreto.png` }).end(),
    "/secreto.png": enviar("image/png", FOTO),
    "/vueltas": (res) => res.writeHead(302, { location: url("/vueltas") }).end(),
  };
  peticiones = [];
  const casos: [string, RegExp][] = [
    [url("/svg.png"), /SVG no se guarda/],
    [url("/pagina.jpg"), /no es una imagen/],
    [url("/falta.png"), /respondió 404/],
    [url("/grande.png"), /pesa más de 5 MB/],
    [url("/bomba.png"), /demasiados píxeles/],
    [url("/danada.png"), /dañada/],
    [url("/a-lo-interno"), /solo baja imágenes de direcciones https de sitios públicos/],
    [url("/vueltas"), /demasiadas vueltas/],
    [url("/zapatos.png", "interno.ejemplo.com"), /solo baja imágenes de direcciones https/],
    ["http://127.0.0.1/x.png", /solo baja imágenes de direcciones https/],
    ["https://169.254.169.254/latest/meta-data/", /solo baja imágenes de direcciones https/],
    ["https://[::1]/x.png", /solo baja imágenes de direcciones https/],
  ];
  const ids: string[] = [];
  for (const [direccion] of casos) ids.push((await guardar(ana, col, { cosa: "x", foto: direccion })).recordId);
  const r = await procesar();
  assert.deepEqual(r, { hechos: casos.length, fallidos: 0 }, "un fallo de la imagen no es un fallo del trabajo");
  for (const [i, [direccion, esperado]] of casos.entries()) {
    const e = await estado(ids[i]!);
    assert.equal(e?.estado, "fallo", direccion);
    assert.match(e?.motivo ?? "", esperado, direccion);
    assert.ok(!(e?.motivo ?? "").includes("127.0.0.1") && !(e?.motivo ?? "").includes("169.254"), "el motivo no nombra direcciones");
  }
  assert.equal((await sql("select count(*)::int as n from imagenes"))[0].n, 0, "nada de eso se guardó");
  assert.ok(!peticiones.some((p) => p.url === "/secreto.png"), "no se siguió la redirección a una red interna");
  // por omisión (sin las excepciones de las pruebas) una dirección http ni se intenta, ni un puerto raro
  for (const direccion of ["http://cdn.ejemplo.com/x.png", "https://cdn.ejemplo.com:8443/x.png", "https://yo:clave@cdn.ejemplo.com/x.png"]) assert.match(("fallo" in (await bajarFoto(direccion)) ? (await bajarFoto(direccion) as { fallo: string }).fallo : ""), /solo baja imágenes/, direccion);
});

test("un servidor que falla se reintenta; al último intento el campo queda con su motivo", async () => {
  await sql("delete from imagenes_de_registro");
  rutas = { "/cae.png": enviar("text/plain", "mal", 503) };
  const r = await guardar(ana, col, { cosa: "Cae", foto: url("/cae.png") });
  assert.deepEqual(await procesar(), { hechos: 0, fallidos: 1 });
  assert.equal((await estado(r.recordId))?.estado, "pendiente");
  assert.deepEqual(await procesar(), { hechos: 0, fallidos: 1 });
  assert.equal((await estado(r.recordId))?.estado, "pendiente");
  // vuelve a funcionar a la tercera: lista, sin haber perdido el registro
  rutas = { "/cae.png": enviar("image/png", FOTO) };
  assert.deepEqual(await procesar(), { hechos: 1, fallidos: 0 });
  assert.equal((await estado(r.recordId))?.estado, "lista");
  // y si nunca vuelve, el tercer intento lo da por perdido con un motivo que se puede leer
  rutas = { "/siempre.png": enviar("text/plain", "mal", 500) };
  const s = await guardar(ana, col, { cosa: "Siempre", foto: url("/siempre.png") });
  for (let i = 0; i < 3; i++) await procesar();
  const e = await estado(s.recordId);
  assert.equal(e?.estado, "fallo");
  assert.match(e?.motivo ?? "", /Reintenta más tarde/);
});

test("el espacio por persona tiene tope y se dice cuando se alcanza; repetir una foto que ya tiene no lo gasta", async () => {
  await sql("delete from imagenes_de_registro");
  await sql("delete from imagenes");
  rutas = { "/uno.png": enviar("image/png", png(2, 2, 0)), "/dos.png": enviar("image/png", png(3, 3, 400)), "/uno-otra-vez.png": enviar("image/png", png(2, 2, 0)) };
  const tope = png(2, 2, 0).length + 20;
  const a = await guardar(ana, col, { cosa: "Uno", foto: url("/uno.png") });
  await procesar(tope);
  const b = await guardar(ana, col, { cosa: "Dos", foto: url("/dos.png") });
  const c = await guardar(ana, col, { cosa: "Uno otra vez", foto: url("/uno-otra-vez.png") });
  await procesar(tope);
  assert.equal((await estado(a.recordId))?.estado, "lista");
  const e = await estado(b.recordId);
  assert.equal(e?.estado, "fallo");
  assert.match(e?.motivo ?? "", /tope por persona es \d+ MB/);
  assert.equal((await estado(c.recordId))?.estado, "lista", "la misma foto ya guardada no cuenta dos veces");
  // el espacio de cada persona se cuenta aparte: Cleo guarda la misma foto sin que Ana se lo gaste
  const d = await guardar(cleo, colDeCleo, { cosa: "Uno", foto: url("/uno.png") });
  await procesar(tope);
  assert.equal((await estado(d.recordId, "foto", cleo))?.estado, "lista");
  assert.equal((await sql("select count(*)::int as n from imagenes"))[0].n, 1);
});

test("topes por hora: por persona y por llave; pasados, la foto espera su turno y el campo dice por qué", async () => {
  await sql("delete from imagenes_de_registro");
  await sql("delete from imagenes_pedidas");
  await sql("insert into imagenes_pedidas (user_id) select $1 from generate_series(1, 60)", [ana.userId]);
  const r = await guardar(ana, col, { cosa: "Demasiadas", foto: url("/zapatos.png") });
  const e = await estado(r.recordId);
  assert.equal(e?.estado, "pendiente");
  assert.match(e?.motivo ?? "", /En espera/);
  const turno = (await sql("select run_at > now() as despues from jobs where kind = 'imagen' and key = $1", [`imagen:${r.recordId}`]))[0];
  assert.equal(turno.despues, true, "se baja más tarde, no ahora");
  assert.equal((await sql("select count(*)::int as n from records where id = $1", [r.recordId]))[0].n, 1);
  // una llave de agente tiene el suyo, más bajo, aunque la persona aún tenga cupo
  await sql("delete from imagenes_pedidas");
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'compras', 'llave', $2, 'nk_y') returning id", [ana.userId, randomUUID()]))[0].id;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) select $1, id, workspace_id, 'write' from areas where id = $2", [llave, area]);
  await sql("insert into imagenes_pedidas (user_id, llave_id) select $1, $2 from generate_series(1, 30)", [ana.userId, llave]);
  const agente: Actor = { userId: ana.userId, keyId: llave };
  const g = await guardar(agente, col, { cosa: "Del agente", foto: url("/zapatos.png") });
  assert.match((await estado(g.recordId))?.motivo ?? "", /En espera/);
  const h = await guardar(ana, col, { cosa: "De la persona", foto: url("/zapatos.png") });
  assert.equal((await estado(h.recordId))?.estado, "pendiente", "la persona no paga lo que gastó su agente");
  await sql("delete from imagenes_pedidas");
});

test("reintentar: quien puede escribir vuelve a pedirla; quien solo lee o no ve el registro, no", async () => {
  await sql("delete from imagenes_de_registro");
  rutas = { "/tarde.png": enviar("text/plain", "no", 404) };
  const r = await guardar(ana, col, { cosa: "Tarde", foto: url("/tarde.png") });
  await procesar();
  assert.equal((await estado(r.recordId))?.estado, "fallo");
  assert.equal((await como(beto, "select app.imagen_reintentar($1, 'foto') as r", [r.recordId]))[0].r, "nada", "solo lectura");
  assert.equal((await como(cleo, "select app.imagen_reintentar($1, 'foto') as r", [r.recordId]))[0].r, "nada", "ni ve el registro");
  assert.equal((await como(ana, "select app.imagen_reintentar($1, 'cosa') as r", [r.recordId]))[0].r, "nada", "no es un campo de imagen");
  rutas = { "/tarde.png": enviar("image/png", FOTO) };
  assert.equal((await como(ana, "select app.imagen_reintentar($1, 'foto') as r", [r.recordId]))[0].r, "pendiente");
  assert.equal((await como(ana, "select app.imagen_reintentar($1, 'foto') as r", [r.recordId]))[0].r, "pendiente", "pedirla dos veces no la duplica");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'imagen' and key = $1 and state = 'pending'", [`imagen:${r.recordId}`]))[0].n, 1);
  await procesar();
  assert.equal((await estado(r.recordId))?.estado, "lista");
  assert.equal((await como(ana, "select app.imagen_reintentar($1, 'foto') as r", [r.recordId]))[0].r, "lista");
  // un registro cuya fila se perdió (la cuenta de quien la pidió se borró) se recupera con el mismo botón
  await sql("delete from imagenes_de_registro where registro_id = $1", [r.recordId]);
  assert.equal((await como(ana, "select app.imagen_reintentar($1, 'foto') as r", [r.recordId]))[0].r, "pendiente");
});

test("si la dirección cambia mientras se baja, lo bajado se descarta; y si falla el aviso, el registro se guarda igual", async () => {
  const r = await guardar(ana, col, { cosa: "Cambia", foto: url("/zapatos.png") });
  await cambiar(ana, col, r.recordId, 1, { foto: url("/otra.png") });
  const vieja = await como(ana, "select app.imagen_guardar($1, 'foto', $2, 'image/png', 2, 2, $3, 1000000) as r", [r.recordId, url("/zapatos.png"), FOTO]);
  assert.equal(vieja[0].r, "obsoleta");
  assert.equal((await estado(r.recordId))?.estado, "pendiente");
  // sin las tablas de apoyo el trigger falla, pero el registro se guarda
  await sql("alter table imagenes_de_registro rename to imagenes_de_registro_x");
  try {
    const s = await guardar(ana, col, { cosa: "Sin tabla", foto: url("/zapatos.png") });
    assert.equal((await sql("select count(*)::int as n from records where id = $1", [s.recordId]))[0].n, 1);
  } finally {
    await sql("alter table imagenes_de_registro_x rename to imagenes_de_registro");
  }
});

test("la limpieza borra lo que ningún campo usa pasado un día, y las anotaciones de los topes", async () => {
  await sql("delete from imagenes_de_registro");
  await sql("delete from imagenes");
  await sql("delete from imagenes_pedidas");
  const huella = (n: number) => n.toString(16).padStart(64, "0");
  const dato = Buffer.from([1, 2, 3]);
  for (const [n, antes] of [[1, "3 days"], [2, "3 days"], [3, "1 hour"]] as const) {
    await sql(`insert into imagenes (huella, tipo, ancho, alto, tamano, datos, creada_en) values ($1, 'image/png', 1, 1, 3, $2, now() - interval '${antes}')`, [huella(n), dato]);
  }
  const r = await guardar(ana, col, { cosa: "Usa la 1" });
  await sql("insert into imagenes_de_registro (registro_id, campo, user_id, url, huella, estado) values ($1, 'foto', $2, 'https://x.ejemplo.com/a.png', $3, 'lista')", [r.recordId, ana.userId, huella(1)]);
  await sql("insert into imagenes_pedidas (user_id, en) values ($1, now() - interval '3 hours'), ($1, now())", [ana.userId]);
  const [{ n }] = await como(null, "select app.imagenes_limpiar(now()) as n");
  assert.equal(n, 2);
  assert.deepEqual((await sql("select huella from imagenes order by huella")).map((f) => f.huella), [huella(1), huella(3)]);
  assert.equal((await sql("select count(*)::int as n from imagenes_pedidas"))[0].n, 1);
  // tampoco se dejan dos filas con la misma huella en tamaños que no cuadran
  await assert.rejects(sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/svg+xml', 1, 1, 3, $2)", [huella(9), dato]), /check/);
  await assert.rejects(sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, 4, $2)", [huella(9), dato]), /check/);
});
