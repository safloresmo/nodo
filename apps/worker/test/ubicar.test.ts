import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { crearCola } from "../src/cola.ts";
import type { OpcionesDeRed } from "../src/logos.ts";
import { cajaDeParadas, camposDeParadas, consultaDe, consultasDe, haversineKm, manejadorDeUbicar, normalizar, slugDeRuta } from "../src/ubicar.ts";

// Ubicar casas, sin red real: un servidor de mentira en 127.0.0.1 hace de Nominatim.

let base: Base;
let pool: Pool;
let servidor: Server;
let puerto = 0;
let peticiones: { url: string; cabeceras: IncomingMessage["headers"] }[] = [];
const ana: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
let casas = "";
let paradas = "";

const red = (): OpcionesDeRed => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h) => (h.endsWith(".ejemplo.com") ? [{ address: "127.0.0.1", family: 4 }] : []), tiempoMs: 1500 });
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const como = <T = any>(quien: Actor | null, texto: string, args: unknown[] = []) => withActor(pool, quien, (tx) => tx.query(texto, args)).then((r) => r.rows as T[]);
const guardar = (coleccion: string, datos: object) =>
  withActor(pool, ana, async (tx) => (await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, area_id, id, $2::jsonb, $3 from collections where id = $1 returning id", [coleccion, JSON.stringify(datos), ana.userId])).rows[0].id as string);
const leer = async (id: string) => (await sql("select data from records where id = $1", [id]))[0].data;
const procesar = async () => {
  await sql("update jobs set run_at = now() where kind = 'ubicar' and state = 'pending'");
  return crearCola({ pool, manejadores: { ubicar: manejadorDeUbicar({ pool, red: red(), base: `http://nominatim.ejemplo.com:${puerto}/search`, dormir: async () => {} }) } }).procesar();
};
let respuestas: Record<string, unknown[]> = {};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [cleo, "cleo"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    const area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'casas', 'Casas') returning id", [ws])).rows[0].id;
    const t = { tipo: "texto" };
    const n = { tipo: "numero" };
    const e = { tipo: "enlace" };
    casas = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'casas', 'Casas', $3) returning id", [ws, area, JSON.stringify({ campos: { nombre: { tipo: "texto", requerido: true }, direccion: t, colonia: t, municipio: t, zona: t, lat: n, lng: n, ubicacion: e, parada_5a: t, km_5a: n, a_pie_5a: e, parada_centro: t, km_centro: n, a_pie_centro: e, ver_ruta: e } })])).rows[0].id;
    paradas = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'paradas', 'Paradas', $3) returning id", [ws, area, JSON.stringify({ campos: { nombre: t, ruta: t, lat: n, lng: n } })])).rows[0].id;
  });
  for (const p of [["Lejana", "Ruta 5A", 20.7, -103.5], ["Cercana", "Ruta 5A", 20.67, -103.3401], ["Plaza", "Ruta CENTRO", 20.67, -103.34]] as const) await guardar(paradas, { nombre: p[0], ruta: p[1], lat: p[2], lng: p[3] });
  servidor = createServer((req, res) => {
    peticiones.push({ url: req.url ?? "", cabeceras: req.headers });
    const q = new URL(req.url ?? "", "http://x").searchParams.get("q") ?? "";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(respuestas[q.toLowerCase()] ?? []));
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
});
after(async () => {
  servidor?.close();
  await pool?.end();
  await base?.stop();
});

test("haversine, slug, consulta y enlaces de las paradas", () => {
  assert.ok(Math.abs(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) - 111.19) < 0.1);
  assert.equal(haversineKm({ lat: 20, lng: -103 }, { lat: 20, lng: -103 }), 0);
  assert.equal(slugDeRuta("Ruta 5A"), "5a");
  assert.equal(slugDeRuta("Ruta CENTRO"), "centro");
  assert.equal(slugDeRuta("  RUTA  Cén Tro "), "centro");
  assert.equal(normalizar("  Av.  Cañas   #12 "), "av. canas #12");
  assert.deepEqual(consultaDe({ direccion: "Calle 1", colonia: "Centro", municipio: "Zapopan", zona: "Jalisco" }), { q: "Calle 1, Zapopan", aproximada: false });
  assert.deepEqual(consultaDe({ colonia: "Colonia Dos", municipio: "Guadalajara", zona: "Colonia Uno y alrededores (Guadalajara)" }), { q: "Colonia Dos, Guadalajara", aproximada: true });
  assert.deepEqual(consultaDe({ zona: "Tlaquepaque" }), { q: "Tlaquepaque", aproximada: true });
  const enlace = "https://www.google.com/maps/search/?api=1&query=Calle+Inventada+100,+Colonia+Uno,+Guadalajara";
  assert.deepEqual(consultaDe({ colonia: "Colonia Uno", municipio: "Guadalajara", ubicacion: enlace }), { q: "Calle Inventada 100, Colonia Uno, Guadalajara", aproximada: false });
  assert.equal(consultaDe({ colonia: "Centro", ubicacion: "https://www.google.com/maps?q=20.6,-103.3" })?.aproximada, true, "unas coordenadas no son dirección");
  assert.equal(cajaDeParadas([{ lat: 20.5, lng: -103.4 }, { lat: 20.7, lng: -103.2 }]), "-103.6000,20.9000,-103.0000,20.3000");
  assert.equal(cajaDeParadas([]), undefined);
  assert.deepEqual(consultasDe({ colonia: "Colonia Uno", municipio: "Guadalajara", ubicacion: enlace }).map((c) => c.q), ["Calle Inventada 100, Colonia Uno, Guadalajara", "Calle Inventada, Colonia Uno, Guadalajara", "Colonia Uno, Guadalajara"]);
  assert.deepEqual(consultaDe({ colonia: "Centro", municipio: "Zapopan" }), { q: "Centro, Zapopan", aproximada: true });
  assert.equal(consultaDe({ nombre: "x" }), null);
  const ps = [
    { nombre: "Lejana", ruta: "Ruta 5A", lat: 20.7, lng: -103.5 },
    { nombre: "Cercana", ruta: "Ruta 5A", lat: 20.67, lng: -103.34 },
    { nombre: "Plaza", ruta: "Ruta CENTRO", lat: 20.68, lng: -103.35 },
  ];
  const campos = { parada_5a: {}, km_5a: {}, a_pie_5a: {}, parada_centro: {}, ver_ruta: {} };
  const c = camposDeParadas({ lat: 20.671, lng: -103.341 }, { parada_centro: "ya estaba" }, campos, ps);
  assert.equal(c.parada_5a, "Cercana");
  assert.equal(c.km_5a, Math.round(haversineKm({ lat: 20.671, lng: -103.341 }, ps[1]!) * 100) / 100);
  assert.equal(c.a_pie_5a, "https://www.google.com/maps/dir/?api=1&origin=20.671,-103.341&destination=20.67,-103.34&travelmode=walking");
  assert.equal("parada_centro" in c, false);
  assert.equal("km_centro" in c, false);
  assert.equal(c.ver_ruta, "https://www.google.com/maps/dir/?api=1&origin=20.67,-103.34&destination=20.68,-103.35&waypoints=20.671,-103.341&travelmode=walking");
  assert.equal("ver_ruta" in camposDeParadas({ lat: 1, lng: 1 }, {}, campos, ps.slice(0, 2)), false);
});

test("una casa nueva se ubica, llena sus paradas y deja su libro; la misma consulta no se repite", async () => {
  respuestas = { "calle uno 5, zapopan": [{ lat: "20.670123", lon: "-103.340234" }] };
  const a = await guardar(casas, { nombre: "A", direccion: "Calle Uno 5", municipio: "Zapopan", zona: "Jalisco", colonia: "Centro" });
  peticiones = [];
  assert.deepEqual(await procesar(), { hechos: 1, fallidos: 0 });
  const d = await leer(a);
  assert.deepEqual([d.lat, d.lng], [20.670123, -103.340234]);
  assert.equal(d.ubicacion, "https://www.google.com/maps?q=20.670123,-103.340234");
  assert.equal(d.parada_5a, "Cercana");
  assert.equal(d.parada_centro, "Plaza");
  assert.equal(typeof d.km_5a, "number");
  assert.match(d.ver_ruta, /waypoints=20\.670123,-103\.340234&travelmode=walking$/);
  assert.equal(peticiones.length, 1);
  assert.equal(peticiones[0]!.cabeceras["user-agent"], "Nodo (https://nodo.safloresmo.com)");
  assert.match(peticiones[0]!.url, /^\/search\?format=jsonv2&limit=1&countrycodes=mx&q=/);
  const libro = await sql("select reason, actor_user_id from ledger where target_id = $1 order by at desc, id desc limit 1", [a]);
  assert.deepEqual([libro[0].reason, libro[0].actor_user_id], ["Ubicada con OpenStreetMap", ana.userId]);
  // otra casa con la misma dirección escrita distinto: sale de la caché y no pisa lo que ya tiene
  const b = await guardar(casas, { nombre: "B", direccion: "  CALLE uno 5 ", municipio: "Zapopan", zona: "Jalisco", km_5a: 9 });
  assert.deepEqual(await procesar(), { hechos: 1, fallidos: 0 });
  assert.equal(peticiones.length, 1);
  const e = await leer(b);
  assert.equal(e.km_5a, 9);
  assert.equal(e.lat, 20.670123);
  // una que ya trae sus coordenadas no se encola
  const antes = (await sql("select count(*)::int as n from jobs where kind = 'ubicar'"))[0].n;
  await guardar(casas, { nombre: "C", direccion: "Calle Uno 5", lat: 1, lng: 2 });
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'ubicar'"))[0].n, antes);
});

test("sin dirección se ubica por colonia y el motivo lo dice; sin resultado no escribe nada ni reintenta", async () => {
  respuestas = { "centro, guadalajara": [{ lat: "20.6767", lon: "-103.3475" }] };
  const a = await guardar(casas, { nombre: "D", colonia: "Centro", municipio: "Guadalajara" });
  assert.deepEqual(await procesar(), { hechos: 1, fallidos: 0 });
  assert.equal((await leer(a)).lat, 20.6767);
  assert.equal((await sql("select reason from ledger where target_id = $1 order by at desc, id desc limit 1", [a]))[0].reason, "Ubicada con OpenStreetMap (aproximada por colonia)");
  peticiones = [];
  const b = await guardar(casas, { nombre: "E", direccion: "Ninguna parte 0" });
  const c = await guardar(casas, { nombre: "F", direccion: "ninguna parte 0" });
  assert.deepEqual(await procesar(), { hechos: 2, fallidos: 0 });
  assert.deepEqual(peticiones.map((p) => new URL(p.url, "http://x").searchParams.get("q")), ["Ninguna parte 0", "Ninguna parte"], "prueba la calle sin número y no repite la misma consulta");
  for (const id of [b, c]) assert.deepEqual([(await leer(id)).lat, (await leer(id)).ubicacion], [undefined, undefined]);
});

test("la caché y el turno: otra cuenta no los lee, nada se toca directo y el ritmo es de 1 por segundo", async () => {
  await assert.rejects(como(ana, "select * from ubicaciones_cache"), /permission denied/);
  await assert.rejects(como(ana, "select * from ubicar_reloj"), /permission denied/);
  await assert.rejects(como(ana, "insert into ubicar_pedidas (user_id) values ($1)", [ana.userId]), /permission denied/);
  assert.equal((await como(ana, "select * from app.ubicar_cache('centro, guadalajara')")).length, 1);
  assert.deepEqual(await como(cleo, "select * from app.ubicar_cache('centro, guadalajara')"), []);
  assert.deepEqual(await como(null, "select * from app.ubicar_cache('centro, guadalajara')"), []);
  await assert.rejects(como(null, "select app.ubicar_guardar('x', 1, 1)"), /sin actor/);
  await assert.rejects(como(null, "select app.ubicar_turno()"), /sin actor/);
  const primero = (await como(ana, "select app.ubicar_turno() as ms"))[0].ms as number;
  const segundo = (await como(cleo, "select app.ubicar_turno() as ms"))[0].ms as number;
  assert.ok(segundo > primero && segundo > 900, `${primero} ${segundo}`);
});

test("tope de 60 trabajos por hora por persona: el resto se programa más tarde", async () => {
  await sql("delete from ubicar_pedidas");
  for (let i = 0; i < 62; i++) await guardar(casas, { nombre: `M${i}`, direccion: `Calle ${i}` });
  const hoy = (await sql("select count(*)::int as n from jobs where kind = 'ubicar' and run_at > now() + interval '30 seconds'"))[0].n;
  assert.ok(hoy >= 2, String(hoy));
});
