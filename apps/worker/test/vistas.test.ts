import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";
import { after, before, test } from "node:test";
import { type Actor, type Pool, type Tx, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { crearCola } from "../src/cola.ts";
import type { OpcionesDeRed } from "../src/logos.ts";
import { normalizarFoto } from "@nodo/core";
import { manejadorDeVista } from "../src/vistas.ts";

// La vista previa de los enlaces, de punta a punta y sin red real: la base anota lo pendiente al guardar, el trabajo lee de un
// servidor de mentira en 127.0.0.1 (los nombres falsos se resuelven hacia él) y la base entrega el resultado solo a quien puede
// leer el registro.

let base: Base;
let pool: Pool;
let servidor: Server;
let puerto = 0;
let peticiones: { url: string; cabeceras: IncomingMessage["headers"] }[] = [];
let rutas: Record<string, (res: ServerResponse) => void> = {};
const ana: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
let col = "";

const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const trozo = (t: string, d: Buffer) => Buffer.concat([be32(d.length), Buffer.from(t), d, be32(crc32(Buffer.concat([Buffer.from(t), d])))]);
const FOTO = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", Buffer.concat([be32(2), be32(2), Buffer.from([8, 0, 0, 0, 0])])), trozo("IDAT", deflateSync(Buffer.alloc(2))), trozo("IEND", Buffer.alloc(0))]);
const enviar = (tipo: string, cuerpo: Buffer | string, estado = 200) => (res: ServerResponse) => {
  res.writeHead(estado, { "content-type": tipo });
  res.end(cuerpo);
};
const pagina = (cabeza: string) => enviar("text/html; charset=utf-8", `<html><head>${cabeza}</head><body>hola</body></html>`);

const red = (): OpcionesDeRed => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h) => (h.endsWith(".ejemplo.com") ? [{ address: "127.0.0.1", family: 4 }] : []), tiempoMs: 1500 });
const url = (ruta: string) => `http://tienda.ejemplo.com:${puerto}${ruta}`;
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const como = <T = any>(quien: Actor | null, texto: string, args: unknown[] = []) => withActor(pool, quien, (tx) => tx.query(texto, args)).then((r) => r.rows as T[]);
// el servidor de mentira es http y el borde (solo https) lo rechazaría: se escribe directo, como lo haría cualquier vía que se lo saltara
const guardar = (datos: object) =>
  withActor(pool, ana, async (tx: Tx) => (await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, area_id, id, $2::jsonb, $3 from collections where id = $1 returning id", [col, JSON.stringify(datos), ana.userId])).rows[0].id as string);
const estado = async (registro: string, quien: Actor = ana) => (await como(quien, "select * from app.vista_estado($1, 'enlace')", [registro]))[0];
// las páginas proponen fotos https y el servidor de mentira es http: la miniatura se baja de una descarga inyectada
const bajar = async (direccion: string) => {
  assert.match(direccion, /^(https:\/\/cdn\.ejemplo\.com\/|http:\/\/tienda\.ejemplo\.com:)/);
  if (direccion.endsWith("/mala.png")) return { fallo: "No es una imagen." };
  const n = normalizarFoto(FOTO);
  return "foto" in n ? n : { fallo: "x" };
};
const procesar = async () => {
  await sql("update jobs set run_at = now() where kind = 'vista' and state = 'pending'");
  return crearCola({ pool, manejadores: { vista: manejadorDeVista({ pool, red: red(), bajar }) } }).procesar();
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [cleo, "cleo"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    const area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'compras', 'Compras') returning id", [ws])).rows[0].id;
    col = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, JSON.stringify({ campos: { cosa: { tipo: "texto", requerido: true }, enlace: { tipo: "enlace" } } })])).rows[0].id;
  });
  servidor = createServer((req, res) => {
    peticiones.push({ url: req.url ?? "", cabeceras: req.headers });
    (rutas[req.url ?? ""] ?? enviar("text/plain", "no hay", 404))(res);
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  rutas = {
    "/zapatos": pagina(`<meta property="og:title" content="Zapatos rojos"><meta property="og:site_name" content="Tienda"><meta property="og:image" content="https://cdn.ejemplo.com/foto.png">`),
    "/foto.png": enviar("image/png", FOTO),
    "/sin-foto": pagina(`<title>Solo texto</title>`),
    "/mala-foto": pagina(`<meta property="og:title" content="Mala"><meta property="og:image" content="https://cdn.ejemplo.com/mala.png">`),
    "/mala.png": enviar("text/plain", "no soy una imagen"),
    "/caida": enviar("text/plain", "no", 503),
    "/privada": enviar("text/plain", "no", 404),
  };
});
after(async () => {
  servidor?.close();
  await pool?.end();
  await base?.stop();
});

test("las tablas no se tocan directo, el trabajo pide una persona y los mapas no se piden", async () => {
  await assert.rejects(como(ana, "select * from vistas_de_enlace"), /permission denied/);
  await assert.rejects(como(ana, "insert into vistas_pedidas (user_id) values ($1)", [ana.userId]), /permission denied/);
  await assert.rejects(como(null, "select app.vista_guardar($1, 'enlace', 'x', null, null, null, null, null, null, 1000)", [randomUUID()]), /sin actor/);
  for (const mapa of ["https://www.google.com/maps/place/x", "https://maps.app.goo.gl/abc", "https://goo.gl/maps/abc", "https://waze.com/ul?q=1", "https://www.google.com.mx/maps?q=1"]) {
    assert.equal((await como(null, "select app.enlace_sin_vista($1) as v", [mapa]))[0].v, true, mapa);
  }
  assert.equal((await como(null, "select app.enlace_sin_vista('https://tienda.ejemplo.com/google/maps') as v"))[0].v, false);
  const r = await guardar({ cosa: "Ruta", enlace: "https://maps.app.goo.gl/abc" });
  assert.equal(await estado(r), undefined);
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'vista'"))[0].n, 0);
});

test("una página con título, sitio y foto queda lista y solo la ve quien puede leer el registro", async () => {
  peticiones = [];
  const r = await guardar({ cosa: "Zapatos", enlace: url("/zapatos") });
  assert.equal((await estado(r))?.estado, "pendiente");
  assert.deepEqual(await procesar(), { hechos: 1, fallidos: 0 });
  const e = await estado(r);
  assert.deepEqual([e.estado, e.titulo, e.sitio, e.tipo], ["lista", "Zapatos rojos", "Tienda", "image/png"]);
  const bytes = (await como(ana, "select * from app.vista_imagen($1, 'enlace')", [r]))[0].datos as Buffer;
  assert.ok(Buffer.from(bytes).equals(FOTO));
  assert.equal(peticiones[0]!.cabeceras.cookie, undefined);
  assert.equal(peticiones[0]!.cabeceras.referer, undefined);
  // otra cuenta ni sabe que existe, ni por estado ni por imagen
  assert.deepEqual(await como(cleo, "select * from app.vista_estado($1, 'enlace')", [r]), []);
  assert.deepEqual(await como(cleo, "select * from app.vista_imagen($1, 'enlace')", [r]), []);
  assert.deepEqual(await como(null, "select * from app.vista_estado($1, 'enlace')", [r]), []);
});

test("sin foto la vista queda lista; una foto que no sirve no impide la vista; si el enlace es una imagen, ella es la miniatura", async () => {
  const a = await guardar({ cosa: "A", enlace: url("/sin-foto") });
  const b = await guardar({ cosa: "B", enlace: url("/mala-foto") });
  const c = await guardar({ cosa: "C", enlace: url("/foto.png") });
  await procesar();
  assert.deepEqual([(await estado(a))?.estado, (await estado(a))?.titulo, (await estado(a))?.huella], ["lista", "Solo texto", null]);
  assert.deepEqual([(await estado(b))?.estado, (await estado(b))?.titulo, (await estado(b))?.huella], ["lista", "Mala", null]);
  const ec = await estado(c);
  assert.deepEqual([ec.estado, ec.tipo, ec.titulo], ["lista", "image/png", null]);
});

test("un fallo permanente deja un motivo sin la dirección y uno transitorio reintenta con la cola", async () => {
  const f = await guardar({ cosa: "F", enlace: url("/privada") });
  await procesar();
  const e = await estado(f);
  assert.equal(e.estado, "fallo");
  const motivo = (await sql("select motivo from vistas_de_enlace where registro_id = $1", [f]))[0].motivo as string;
  assert.match(motivo, /respondió 404/);
  assert.ok(!motivo.includes("ejemplo.com") && !motivo.includes(String(puerto)));
  const t = await guardar({ cosa: "T", enlace: url("/caida") });
  assert.deepEqual(await procesar(), { hechos: 0, fallidos: 1 });
  assert.equal((await estado(t))?.estado, "pendiente");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'vista' and state = 'pending' and attempts > 0"))[0].n, 1);
  // no sale a la red para lo que no es https en producción
  const interno = await guardar({ cosa: "I", enlace: "https://127.0.0.1/x" });
  await sql("update jobs set run_at = now() where kind = 'vista'");
  await crearCola({ pool, manejadores: { vista: manejadorDeVista({ pool }) } }).procesar();
  assert.equal((await estado(interno))?.estado, "fallo");
});

test("la limpieza no borra una imagen que una vista usa, y los topes dejan el motivo", async () => {
  const r = await guardar({ cosa: "L", enlace: url("/zapatos") });
  await procesar();
  const huella = (await estado(r)).huella;
  await sql("update imagenes set creada_en = now() - interval '3 days'");
  await sql("select app.imagenes_limpiar(now())");
  assert.equal((await sql("select count(*)::int as n from imagenes where huella = $1", [huella]))[0].n, 1);
  await sql("delete from vistas_de_enlace");
  await sql("select app.imagenes_limpiar(now())");
  assert.equal((await sql("select count(*)::int as n from imagenes where huella = $1", [huella]))[0].n, 0);
  await sql("insert into vistas_pedidas (user_id) select $1 from generate_series(1, 120)", [ana.userId]);
  const tope = await guardar({ cosa: "Tope", enlace: url("/zapatos") });
  assert.equal((await estado(tope))?.estado, "fallo");
  assert.match((await sql("select motivo from vistas_de_enlace where registro_id = $1", [tope]))[0].motivo, /máximo es 120/);
});
