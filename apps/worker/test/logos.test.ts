import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { crearCola } from "../src/cola.ts";
import { manejadorDeLogo } from "../src/logos.ts";

let base: Base;
let pool: Pool;
let servidor: Server;
let puerto = 0;
let visitas = 0;
let pagina = '<link rel="icon" href="/i.svg">';
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const SVG = '<svg viewBox="0 0 8 8"><script>alert(1)</script><path d="M0 0h8v8z"/></svg>';

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const como = <T = any>(quien: Actor | null, texto: string, args: unknown[] = []) => withActor(pool, quien, (tx) => tx.query(texto, args)).then((r) => r.rows as T[]);
const pedir = (quien: Actor, clave: string) => como(quien, "select app.request_logo($1, now())", [clave]);
const guardado = async (clave: string) => (await como(null, "select * from app.logo_get($1, now())", [clave]))[0];

const cola = () =>
  crearCola({
    pool,
    manejadores: {
      logo: manejadorDeLogo({
        pool,
        red: { esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h) => (h.endsWith("ejemplo.com") ? [{ address: "127.0.0.1", family: 4 }] : []), tiempoMs: 1500 },
        sitio: (s) => `http://${s}:${puerto}/`,
      }),
    },
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  servidor = createServer((req, res) => {
    visitas++;
    if (req.url === "/") res.writeHead(200, { "content-type": "text/html" }).end(pagina);
    else if (req.url === "/i.svg") res.writeHead(200, { "content-type": "image/svg+xml" }).end(SVG);
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
});
after(async () => {
  servidor?.close();
  await pool?.end();
  await base?.stop();
});

test("la tabla no se toca directo: solo por las funciones, y las de escribir piden una persona con sesión", async () => {
  await assert.rejects(como(ana, "select * from logos"), /permission denied/);
  await assert.rejects(como(ana, "insert into logos (clave, hallado, vence_en) values ('x.ejemplo.com', false, now())"), /permission denied/);
  await assert.rejects(como(null, "select app.logo_put('a.ejemplo.com', null, null, null, now(), '1 day')"), /sin actor/);
  await assert.rejects(como(null, "select app.request_logo('a.ejemplo.com', now())"), /sin actor/);
  // una llave de agente tampoco: un trabajo es de una persona
  const agente: Actor = { userId: ana.userId, keyId: randomUUID() };
  await assert.rejects(como(agente, "select app.request_logo('a.ejemplo.com', now())"), /sin actor/);
  await assert.rejects(como(ana, "select app.request_logo('NO VALE', now())"), /clave no válida/);
});

test("guardar y leer: sin sesión se lee, el tipo y el tamaño tienen tope y lo vencido se marca", async () => {
  await como(ana, "select app.logo_put($1, 'image/png', $2, 'sitio', now(), '90 days')", ["a.ejemplo.com", Buffer.from([1, 2, 3])]);
  const fila = await guardado("a.ejemplo.com");
  assert.deepEqual([fila.tipo, fila.hallado, fila.vencido, [...fila.imagen]], ["image/png", true, false, [1, 2, 3]]);
  await assert.rejects(como(ana, "select app.logo_put($1, 'text/html', $2, 'sitio', now(), '1 day')", ["b.ejemplo.com", Buffer.from("x")]), /check/);
  await assert.rejects(como(ana, "select app.logo_put($1, 'image/png', $2, 'sitio', now(), '1 day')", ["b.ejemplo.com", Buffer.alloc(200_001)]), /check/);
  await assert.rejects(como(ana, "select app.logo_put($1, 'image/png', $2, 'otro', now(), '1 day')", ["b.ejemplo.com", Buffer.from([1])]), /check/);
  // «no hay» se recuerda sin imagen; lo que venció se marca para renovarlo
  await como(ana, "select app.logo_put($1, null, null, null, now(), '3 days')", ["c.ejemplo.com"]);
  assert.deepEqual([(await guardado("c.ejemplo.com")).hallado, (await guardado("c.ejemplo.com")).imagen], [false, null]);
  await como(ana, "select app.logo_put($1, null, null, null, now() - interval '5 days', '3 days')", ["d.ejemplo.com"]);
  assert.equal((await guardado("d.ejemplo.com")).vencido, true);
  assert.equal(await guardado("nunca.ejemplo.com"), undefined);
});

test("pedir dos veces es un solo trabajo; si ya terminó, se vuelve a encolar", async () => {
  await pedir(ana, "e.ejemplo.com");
  await pedir(ana, "e.ejemplo.com");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'logo' and key = 'logo:e.ejemplo.com'"))[0].n, 1);
  await sql("update jobs set state = 'done', attempts = 1 where key = 'logo:e.ejemplo.com'");
  await pedir(ana, "e.ejemplo.com");
  const t = (await sql("select state, attempts from jobs where key = 'logo:e.ejemplo.com'"))[0];
  assert.deepEqual([t.state, t.attempts], ["pending", 0]);
  // lo que está en marcha no se pisa
  await sql("update jobs set state = 'running', attempts = 1 where key = 'logo:e.ejemplo.com'");
  await pedir(ana, "e.ejemplo.com");
  assert.equal((await sql("select state from jobs where key = 'logo:e.ejemplo.com'"))[0].state, "running");
  // cada persona tiene el suyo y no ve el de la otra
  await pedir(beto, "e.ejemplo.com");
  assert.equal((await como(beto, "select * from jobs where kind = 'logo'")).length, 1);
});

test("el trabajo busca en el sitio, guarda la imagen saneada y otra persona que pide lo mismo no repite la descarga", async () => {
  // la prueba anterior deja trabajos pendientes: aquí se cuentan solo los de esta
  await sql("delete from jobs where kind = 'logo'");
  visitas = 0;
  await pedir(ana, "tienda.ejemplo.com");
  assert.deepEqual(await cola().procesar(), { hechos: 1, fallidos: 0 });
  const fila = await guardado("tienda.ejemplo.com");
  assert.equal(fila.hallado, true);
  assert.equal(fila.tipo, "image/svg+xml");
  assert.doesNotMatch(Buffer.from(fila.imagen).toString(), /script|alert/);
  assert.equal((await sql("select fuente from logos where clave = 'tienda.ejemplo.com'"))[0].fuente, "sitio");
  const antes = visitas;
  await pedir(beto, "tienda.ejemplo.com");
  assert.deepEqual(await cola().procesar(), { hechos: 1, fallidos: 0 });
  assert.equal(visitas, antes, "estaba vigente: no se descargó otra vez");
});

test("sin icono se recuerda que no hay; sin red se reintenta y al final se anota", async () => {
  pagina = "<html></html>";
  await pedir(ana, "vacio.ejemplo.com");
  assert.deepEqual(await cola().procesar(), { hechos: 1, fallidos: 0 });
  assert.equal((await guardado("vacio.ejemplo.com")).hallado, false);
  // una clave que no es un dominio ni una marca no sale a ninguna parte
  visitas = 0;
  await sql("insert into jobs (kind, user_id, key) values ('logo', $1, 'logo:rara')", [ana.userId]);
  await cola().procesar();
  assert.equal(visitas, 0);
  // un dominio que no resuelve: falla el intento y la cola lo reintenta
  await pedir(ana, "caido.otro.net");
  const r = await cola().procesar();
  assert.equal(r.fallidos, 1);
  const t = (await sql("select state, attempts, last_error from jobs where key = 'logo:caido.otro.net'"))[0];
  assert.deepEqual([t.state, t.attempts], ["pending", 1]);
  assert.doesNotMatch(String(t.last_error), /https?:\/\//);
  assert.equal(await guardado("caido.otro.net"), undefined);
});
