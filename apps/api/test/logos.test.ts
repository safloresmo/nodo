import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { MARCAS } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { contraste, iconoSvg, iconosDelPaquete, rellenoDeIcono } from "../src/logos.ts";

const ORIGEN = "http://localhost:3000";
let base: Base;
let pool: Pool;
let app: Hono;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const guardar = (clave: string, imagen: Buffer | null, hace = "0 days", vigencia = "90 days") =>
  withActor(pool, ana, (tx) => tx.query(`select app.logo_put($1, $2, $3, $4, now() - $5::interval, $6::interval)`, [clave, imagen ? "image/png" : null, imagen, imagen ? "sitio" : null, hace, vigencia]));
const trabajos = async (clave: string) => Number((await sql("select count(*) as n from jobs where kind = 'logo' and key = $1", ["logo:" + clave]))[0].n);
const pedir = (ruta: string, conSesion = false, extra: Record<string, string> = {}, quien: Actor = ana) => app.request(ORIGEN + ruta, { headers: { ...(conSesion ? { cookie: `sesion=${quien.userId}` } : {}), ...extra } });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]));
  // la sesión de las pruebas es la cookie «sesion=<id>»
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

// ---------------------------------------------------------------- los iconos del paquete

test("cada icono del paquete es de una marca del catálogo, con color, y sale saneado en los dos temas", () => {
  assert.ok(iconosDelPaquete().length >= 50);
  for (const id of iconosDelPaquete()) {
    const marca = MARCAS.find((m) => m.id === id);
    assert.ok(marca?.color, `${id} no está en el catálogo o no tiene color`);
    for (const tema of ["claro", "oscuro"] as const) {
      const v = iconoSvg(id, tema);
      assert.ok(v, `${id} (${tema}) no se pudo sanear`);
      const svg = v.bytes.toString();
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24" fill="#[0-9A-F]{6}">/);
      assert.doesNotMatch(svg, /<title|<script|href|on\w+=/i);
    }
  }
  assert.equal(iconoSvg("no-esta", "claro"), null);
});

test("el color del icono se lee sobre la hoja de cada tema: el de la marca si contrasta 3 a 1 y, si no, la tinta", () => {
  assert.equal(rellenoDeIcono("000000", "oscuro"), "#F1F3F5");
  assert.equal(rellenoDeIcono("000000", "claro"), "#000000");
  assert.equal(rellenoDeIcono("FFFC00", "claro"), "#161616");
  assert.equal(rellenoDeIcono("FFFC00", "oscuro"), "#FFFC00");
  assert.equal(rellenoDeIcono(undefined, "claro"), "#161616");
  for (const m of MARCAS.filter((m) => m.color)) {
    assert.ok(contraste(rellenoDeIcono(m.color, "claro").slice(1), "FFFFFF") >= 3, `${m.id} claro`);
    assert.ok(contraste(rellenoDeIcono(m.color, "oscuro").slice(1), "1A1D21") >= 3, `${m.id} oscuro`);
  }
});

// ---------------------------------------------------------------- la ruta

test("un icono del paquete se sirve sin sesión, sin cookies, sin poder ejecutar nada y con caché larga", async () => {
  const res = await pedir("/api/logo/netflix");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/svg+xml");
  assert.match(res.headers.get("cache-control")!, /^public, max-age=2592000/);
  assert.equal(res.headers.get("set-cookie"), null);
  assert.match(res.headers.get("content-security-policy")!, /default-src 'none'.*sandbox/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(await res.text(), /^<svg /);
  const etag = res.headers.get("etag")!;
  assert.equal((await pedir("/api/logo/netflix", false, { "if-none-match": etag })).status, 304);
});

test("el tema cambia el color de un icono negro y se pide con ?t=oscuro", async () => {
  assert.match(await (await pedir("/api/logo/github")).text(), /fill="#181717"/);
  assert.match(await (await pedir("/api/logo/github?t=oscuro")).text(), /fill="#F1F3F5"/);
  assert.match(await (await pedir("/api/logo/github?t=otro")).text(), /fill="#181717"/);
});

test("claves que no valen se rechazan sin tocar la base ni la red", async () => {
  for (const clave of ["..", "NETFLIX", "a", "x".repeat(90) + ".com", "a%2Fb", "a b.com", "inventada", "-malo.com", "a..b.com", "1.2.3.4", "localhost"]) {
    const res = await pedir(`/api/logo/${clave}`, true);
    assert.equal(res.status, 404, clave);
  }
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'logo'"))[0].n, 0);
});

test("una marca del catálogo sin icono: sin sesión no pide nada; con sesión se encarga la búsqueda en segundo plano", async () => {
  assert.equal((await pedir("/api/logo/bbva")).status, 404);
  assert.equal(await trabajos("bbva"), 0);
  const res = await pedir("/api/logo/bbva", true);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("x-logo"), "pendiente");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(await trabajos("bbva"), 1);
  await pedir("/api/logo/bbva", true);
  assert.equal(await trabajos("bbva"), 1, "un solo trabajo");
});

test("lo guardado se sirve a cualquiera, con caché pública, y no pide nada", async () => {
  await guardar("santander", PNG);
  const res = await pedir("/api/logo/santander");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.match(res.headers.get("cache-control")!, /^public/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  assert.equal(await trabajos("santander"), 0);
  assert.equal((await pedir("/api/logo/santander", false, { "if-none-match": res.headers.get("etag")! })).status, 304);
});

test("un dominio libre pide sesión para todo, también para ver lo ya guardado, y su caché es privada", async () => {
  await guardar("miclub.com.mx", PNG);
  assert.equal((await pedir("/api/logo/miclub.com.mx")).status, 404);
  // se sirve a quien ya lo pidió: su trabajo terminó
  await sql("insert into jobs (kind, user_id, key, state, attempts, finished_at) values ('logo', $1, 'logo:miclub.com.mx', 'done', 1, now())", [ana.userId]);
  const res = await pedir("/api/logo/miclub.com.mx", true);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control")!, /^private/);
  assert.equal((await pedir("/api/logo/otro.com.mx")).status, 404);
  assert.equal(await trabajos("otro.com.mx"), 0);
});

test("lo caducado se sigue mostrando y se renueva; lo que no existe se recuerda hasta vencer", async () => {
  await guardar("banorte", PNG, "100 days", "90 days");
  const res = await pedir("/api/logo/banorte", true);
  assert.equal(res.status, 200);
  assert.equal(await trabajos("banorte"), 1);
  await guardar("inbursa", null, "0 days", "3 days");
  const no = await pedir("/api/logo/inbursa", true);
  assert.equal(no.status, 404);
  assert.match(no.headers.get("cache-control")!, /max-age=86400/);
  assert.equal(await trabajos("inbursa"), 0);
  // vencido el «no hay», se vuelve a buscar
  await guardar("afirme", null, "5 days", "3 days");
  assert.equal(((await pedir("/api/logo/afirme", true)).headers.get("x-logo")), "pendiente");
  assert.equal(await trabajos("afirme"), 1);
});

test("un dominio libre ya buscado por otra cuenta se contesta igual que uno que nadie ha pedido", async () => {
  // ana pidió y el trabajo terminó con imagen; beto no ha pedido nada
  await guardar("unico-de-ana.mx", PNG);
  await sql("insert into jobs (kind, user_id, key, state, attempts, finished_at) values ('logo', $1, 'logo:unico-de-ana.mx', 'done', 1, now())", [ana.userId]);
  assert.equal((await pedir("/api/logo/unico-de-ana.mx", true)).status, 200);
  const huella = async (clave: string) => {
    const r = await pedir(`/api/logo/${clave}`, true, {}, beto);
    return [r.status, r.headers.get("x-logo"), r.headers.get("cache-control"), r.headers.get("content-type")];
  };
  const otra = await huella("unico-de-ana.mx");
  const nadie = await huella("nadie-lo-pidio.mx");
  assert.deepEqual(otra, nadie);
  assert.deepEqual(otra, [404, "pendiente", "no-store", null]);
  // y lo de «se buscó y no hay» tampoco se filtra
  await guardar("sin-logo-de-ana.mx", null, "0 days", "3 days");
  await sql("insert into jobs (kind, user_id, key, state, attempts, finished_at) values ('logo', $1, 'logo:sin-logo-de-ana.mx', 'done', 1, now())", [ana.userId]);
  assert.deepEqual(await huella("sin-logo-de-ana.mx"), nadie);
  // beto queda con su propio trabajo, y entonces sí lo ve cuando termina
  assert.equal(await trabajos("unico-de-ana.mx"), 2);
  await sql("update jobs set state = 'done', finished_at = now() where user_id = $1 and key = 'logo:unico-de-ana.mx'", [beto.userId]);
  assert.equal((await pedir("/api/logo/unico-de-ana.mx", true, {}, beto)).status, 200);
});

test("hay tope de búsquedas nuevas por persona y minuto", async () => {
  const antes = Number((await sql("select count(*) as n from jobs where kind = 'logo'"))[0].n);
  for (let i = 0; i < 80; i++) await pedir(`/api/logo/sitio${i}.ejemplo.com`, true);
  const nuevos = Number((await sql("select count(*) as n from jobs where kind = 'logo'"))[0].n) - antes;
  assert.ok(nuevos > 0 && nuevos <= 60, `se encolaron ${nuevos}`);
  // y de 10 en cola o en curso por persona, aunque la cuota por minuto aún alcanzara
  assert.equal(Number((await sql("select count(*) as n from jobs where kind = 'logo' and user_id = $1 and state in ('pending', 'running')", [ana.userId]))[0].n), 10);
});

test("la política de contenido de la web sigue permitiendo solo imágenes propias y data:", async () => {
  const { politicaDeContenido } = await import("../src/politica.ts");
  assert.match(politicaDeContenido(), /img-src 'self' data:(;|$)/);
});

// ---------------------------------------------------------------- logo.dev como fuente principal

const guardarDe = (clave: string, fuente: "sitio" | "servicio", imagen: Buffer) =>
  withActor(pool, ana, (tx) => tx.query("select app.logo_put($1, 'image/png', $2, $3, now(), '180 days'::interval)", [clave, imagen, fuente]));

test("lo guardado de logo.dev gana sobre el icono del paquete; el icono de un sitio, no", async () => {
  await guardarDe("netflix", "sitio", PNG);
  const peor = await pedir("/api/logo/netflix");
  assert.equal(peor.headers.get("content-type"), "image/svg+xml");
  assert.match(await peor.text(), /^<svg /);
  await guardarDe("netflix", "servicio", PNG);
  const res = await pedir("/api/logo/netflix");
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  // el navegador lo guarda un mes y revalida con la huella: sin tocar la base de nuevo ni a logo.dev
  assert.match(res.headers.get("cache-control")!, /^public, max-age=2592000, stale-while-revalidate/);
  assert.equal((await pedir("/api/logo/netflix", false, { "if-none-match": res.headers.get("etag")! })).status, 304);
});

test("en el tema oscuro un logotipo guardado va sobre una placa clara, para que uno oscuro no se pierda", async () => {
  const claro = await pedir("/api/logo/netflix");
  const res = await pedir("/api/logo/netflix?t=oscuro");
  assert.equal(res.headers.get("content-type"), "image/svg+xml");
  const svg = await res.text();
  assert.match(svg, /fill="#FFFFFF"/);
  assert.match(svg, /<image href="data:image\/png;base64,/);
  assert.match(res.headers.get("content-security-policy")!, /img-src data:/);
  assert.match(res.headers.get("content-security-policy")!, /sandbox/);
  assert.notEqual(res.headers.get("etag"), claro.headers.get("etag"));
});

test("un icono del paquete sin nada guardado pide a logo.dev solo si la instancia tiene una conexión", async () => {
  const carla: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'carla', 'Carla')", [carla.userId]));
  // sin conexión de nadie: no se encarga nada
  await pedir("/api/logo/github", true, {}, beto);
  assert.equal(await trabajos("github"), 0);
  // el operador conecta logo.dev
  await sql("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await sql("insert into connections (user_id, connector_id, name, secret_enc, secret_version, last_four) values ($1, 'logo_dev', 'Logo.dev', '\\x01'::bytea, 'x', '1234')", [ana.userId]);
  const res = await pedir("/api/logo/github", true, {}, carla);
  // el icono del paquete sirve ya, mientras el trabajo lo busca en segundo plano
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/svg+xml");
  assert.equal(await trabajos("github"), 1);
  // lo ya preguntado (también un «no») no se vuelve a encargar
  const otro = iconosDelPaquete().find((id) => id !== "github" && id !== "netflix")!;
  await withActor(pool, carla, (tx) => tx.query("select app.logo_put($1, null, null, null, now(), '30 days'::interval)", [otro]));
  await pedir(`/api/logo/${otro}`, true, {}, carla);
  assert.equal(await trabajos(otro), 0);
});
