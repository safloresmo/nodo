import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, createPool, datosAsociados, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { catalogo } from "@nodo/nucleo";
import { createConnectorRegistry } from "@nodo/plugin-sdk";
import { crearCola } from "../src/cola.ts";
import { buscarLogo, manejadorDeLogo } from "../src/logos.ts";

// Logotipos con logo.dev contra un logo.dev falso: orden de la cadena, caché (una petición por marca), marcador que no se
// guarda, la llave que no sale a ningún lado y la conexión que se quita sin romper lo guardado.

const SECRETO = "sk_llave-falsa-de-logo-dev-5521";
const SECRETO_BETO = "sk_llave-falsa-de-beto-9988";
let base: Base;
let pool: Pool;
let servidor: Server;
let puerto = 0;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
const llavero = Llavero.efimero();

type Modo = "ok" | "404" | "202" | "500" | "html" | "eco";
const modos = new Map<string, Modo>();
const aServicio: { dominio: string; auth: string | undefined }[] = [];
const aDescarga: { dominio: string; auth: string | undefined }[] = [];
let visitasAlSitio = 0;
const SVG = (n: string) => `<svg viewBox="0 0 8 8"><path d="M0 0h8v${n}z"/></svg>`;

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const como = <T = any>(quien: Actor | null, texto: string, args: unknown[] = []) => withActor(pool, quien, (tx) => tx.query(texto, args)).then((r) => r.rows as T[]);
const guardado = async (clave: string) => (await como(null, "select * from app.logo_get($1, now())", [clave]))[0];
const dias = async (clave: string) => Number((await sql("select extract(epoch from (vence_en - guardado_en)) / 86400 as d from logos where clave = $1", [clave]))[0].d);
const llamadasA = (d: string) => aServicio.filter((x) => x.dominio === d).length;

const red = () => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h: string) => (h.endsWith("ejemplo.com") || h === "api.logo.dev" ? [{ address: "127.0.0.1", family: 4 }] : []), tiempoMs: 2000 });
const logoReal = catalogo.get("logo_dev")!;
const conectores = () => createConnectorRegistry([{ ...logoReal, base: () => `http://api.logo.dev:${puerto}` }]);
// un proceso nuevo: otra cola y otro manejador, la misma base
const cola = () => crearCola({ pool, manejadores: { logo: manejadorDeLogo({ pool, conectores: conectores(), llavero, red: red(), sitio: (s) => `http://${s}:${puerto}/`, azar: () => 0.5 }) } });
const buscar = async (quien: Actor, clave: string) => {
  await como(quien, "select app.request_logo($1, now())", [clave]);
  return cola().procesar();
};
async function conectar(quien: Actor, secreto: string): Promise<string> {
  const id = randomUUID();
  const c = llavero.cifrar(secreto, datosAsociados(quien.userId, "logo_dev", id));
  await sql("insert into connections (id, user_id, connector_id, name, secret_enc, secret_version, last_four) values ($1, $2, 'logo_dev', 'Logo.dev', $3, $4, $5)", [id, quien.userId, c.enc, c.version, secreto.slice(-4)]);
  return id;
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [carla, "carla"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  servidor = createServer((req, res) => {
    req.resume();
    const host = (req.headers.host ?? "").split(":")[0]!;
    const url = new URL(req.url!, "http://x");
    if (host === "api.logo.dev") {
      const dominio = url.searchParams.get("domain")!;
      aServicio.push({ dominio, auth: req.headers.authorization });
      const modo = modos.get(dominio) ?? "ok";
      if (modo === "404") return void res.writeHead(404, { "content-type": "application/json" }).end('{"msg":"not found"}');
      if (modo === "202") return void res.writeHead(202, { "content-type": "application/json" }).end('{"msg":"indexando"}');
      if (modo === "500") return void res.writeHead(500, { "content-type": "application/json" }).end("{}");
      if (modo === "eco") return void res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ msg: `tu llave ${req.headers.authorization}` }));
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: { url: `http://cdn.ejemplo.com:${puerto}/img/${modo === "html" ? "pagina" : "logo"}/${dominio}`, etag: "e1" } }));
    }
    if (host === "cdn.ejemplo.com") {
      aDescarga.push({ dominio: url.pathname.split("/").pop()!, auth: req.headers.authorization });
      if (url.pathname.startsWith("/img/pagina/")) return void res.writeHead(200, { "content-type": "text/html" }).end("<html>monograma</html>");
      return void res.writeHead(200, { "content-type": "image/svg+xml" }).end(SVG("6"));
    }
    visitasAlSitio++;
    if (host.startsWith("sinicono") || host.startsWith("www.sinicono")) return void res.writeHead(404).end();
    if (url.pathname === "/") return void res.writeHead(200, { "content-type": "text/html" }).end('<link rel="icon" href="/i.svg">');
    if (url.pathname === "/i.svg") return void res.writeHead(200, { "content-type": "image/svg+xml" }).end(SVG("4"));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
});
after(async () => {
  servidor?.close();
  await pool?.end();
  await base?.stop();
});

test("sin conexión la cadena es la de siempre: el icono del sitio, y a logo.dev no se le pregunta nada", async () => {
  assert.deepEqual(await buscar(ana, "cero.ejemplo.com"), { hechos: 1, fallidos: 0 });
  const f = await guardado("cero.ejemplo.com");
  assert.equal(f.fuente, "sitio");
  assert.equal(aServicio.length, 0);
  assert.equal(Math.round(await dias("cero.ejemplo.com")), 90);
});

test("con la conexión del operador, logo.dev va primero: llave solo en la API, nunca en la descarga, y se guarda la imagen", async () => {
  await sql("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await conectar(ana, SECRETO);
  visitasAlSitio = 0;
  // otra persona pide: usa la conexión de la instancia
  assert.deepEqual(await buscar(beto, "uno.ejemplo.com"), { hechos: 1, fallidos: 0 });
  const f = await guardado("uno.ejemplo.com");
  assert.deepEqual([f.hallado, f.fuente, f.tipo], [true, "servicio", "image/svg+xml"]);
  assert.match(Buffer.from(f.imagen).toString(), /v6z/);
  assert.deepEqual(aServicio.filter((x) => x.dominio === "uno.ejemplo.com"), [{ dominio: "uno.ejemplo.com", auth: `Bearer ${SECRETO}` }]);
  assert.deepEqual(aDescarga.filter((x) => x.dominio === "uno.ejemplo.com"), [{ dominio: "uno.ejemplo.com", auth: undefined }]);
  assert.equal(visitasAlSitio, 0, "con logo.dev no se visita el sitio");
  // 180 días más un reparto al azar (aquí 15) para que no venzan todos el mismo día
  assert.equal(Math.round(await dias("uno.ejemplo.com")), 195);
});

test("cada logotipo se pide una sola vez: muchas lecturas, otras cuentas, otras suscripciones y reiniciar no vuelven a preguntar", async () => {
  const antes = [llamadasA("uno.ejemplo.com"), aDescarga.length];
  for (let i = 0; i < 20; i++) await guardado("uno.ejemplo.com");
  for (const quien of [ana, beto, carla]) {
    // varias suscripciones de la misma marca y un proceso nuevo cada vez
    await buscar(quien, "uno.ejemplo.com");
    await buscar(quien, "uno.ejemplo.com");
  }
  assert.deepEqual([llamadasA("uno.ejemplo.com"), aDescarga.length], antes);
  assert.equal(llamadasA("uno.ejemplo.com"), 1);
  // otra marca: también exactamente una
  await buscar(ana, "once.ejemplo.com");
  await buscar(carla, "once.ejemplo.com");
  await buscar(beto, "once.ejemplo.com");
  assert.equal(llamadasA("once.ejemplo.com"), 1);
});

test("la conexión propia de la persona tiene prioridad sobre la del operador, para lo que ella pide", async () => {
  await conectar(beto, SECRETO_BETO);
  await buscar(beto, "dueno.ejemplo.com");
  assert.equal(aServicio.find((x) => x.dominio === "dueno.ejemplo.com")?.auth, `Bearer ${SECRETO_BETO}`);
  await buscar(carla, "carla.ejemplo.com");
  assert.equal(aServicio.find((x) => x.dominio === "carla.ejemplo.com")?.auth, `Bearer ${SECRETO}`);
});

test("«no lo tengo» de logo.dev se guarda: el icono del sitio sirve mientras y se reintenta a los 30 días, no antes", async () => {
  modos.set("dos.ejemplo.com", "404");
  await buscar(ana, "dos.ejemplo.com");
  const f = await guardado("dos.ejemplo.com");
  assert.deepEqual([f.hallado, f.fuente], [true, "sitio"]);
  assert.equal(Math.round(await dias("dos.ejemplo.com")), 30);
  for (let i = 0; i < 3; i++) await buscar(beto, "dos.ejemplo.com");
  assert.equal(llamadasA("dos.ejemplo.com"), 1);
  // pasado el plazo se pregunta otra vez
  await sql("update logos set vence_en = now() - interval '1 day' where clave = 'dos.ejemplo.com'");
  modos.set("dos.ejemplo.com", "ok");
  await buscar(ana, "dos.ejemplo.com");
  assert.equal(llamadasA("dos.ejemplo.com"), 2);
  assert.equal((await guardado("dos.ejemplo.com")).fuente, "servicio");
});

test("sin logo.dev ni sitio se recuerda un día que no hay, después se puede volver a buscar", async () => {
  modos.set("sinicono.ejemplo.com", "404");
  await buscar(ana, "sinicono.ejemplo.com");
  assert.equal((await guardado("sinicono.ejemplo.com")).hallado, false);
  assert.equal(Math.round(await dias("sinicono.ejemplo.com")), 1);
  await buscar(beto, "sinicono.ejemplo.com");
  assert.equal(llamadasA("sinicono.ejemplo.com"), 1);
});

test("un marcador que no es imagen, una indexación en curso o un error no se guardan como logotipo", async () => {
  modos.set("html.ejemplo.com", "html");
  modos.set("indexando.ejemplo.com", "202");
  modos.set("roto.ejemplo.com", "500");
  for (const d of ["html.ejemplo.com", "indexando.ejemplo.com", "roto.ejemplo.com"]) {
    await buscar(ana, d);
    const f = await guardado(d);
    // lo que se guarda es el icono del sitio, nunca lo de logo.dev; y se vuelve a preguntar a logo.dev al día siguiente
    assert.equal(f.fuente, "sitio", d);
    assert.equal(Math.round(await dias(d)), 1, d);
  }
  // si lo que dio logo.dev no es imagen no queda nada suyo guardado
  assert.equal((await sql("select count(*)::int as n from logos where fuente = 'servicio' and clave in ('html.ejemplo.com', 'indexando.ejemplo.com', 'roto.ejemplo.com')"))[0].n, 0);
});

test("la llave no aparece en lo que devuelve la búsqueda, en el trabajo ni en la base aunque el servicio la repita", async () => {
  modos.set("eco.ejemplo.com", "eco");
  const r = await buscarLogo("eco.ejemplo.com", { red: red(), sitio: (s) => `http://${s}:${puerto}/`, logoDev: { def: createConnectorRegistry([{ ...logoReal, base: () => `http://api.logo.dev:${puerto}` }]).get("logo_dev")!, secreto: SECRETO } });
  assert.equal(r.logoDev, "fallo");
  assert.doesNotMatch(JSON.stringify(r), /sk_llave|Bearer/);
  await buscar(ana, "eco.ejemplo.com");
  assert.equal((await sql("select count(*)::int as n from jobs where last_error like '%sk_%'"))[0].n, 0);
  assert.equal((await sql("select count(*)::int as n from logos where encode(coalesce(imagen, ''::bytea), 'escape') like '%sk_%'"))[0].n, 0);
  // y la conexión no se lee sin un trabajo en curso: ni siquiera la propia persona obtiene el cifrado así
  assert.deepEqual(await como(ana, "select * from app.logo_connection()"), []);
  assert.deepEqual(await como(null, "select * from app.logo_connection()"), []);
});

test("si la renovación falla o halla algo peor, se conserva el logotipo anterior", async () => {
  const antes = Buffer.from((await guardado("uno.ejemplo.com")).imagen);
  await sql("update logos set vence_en = now() - interval '1 day' where clave = 'uno.ejemplo.com'");
  modos.set("uno.ejemplo.com", "500");
  await buscar(ana, "uno.ejemplo.com");
  const f = await guardado("uno.ejemplo.com");
  assert.deepEqual([f.hallado, f.fuente, f.vencido], [true, "servicio", false]);
  assert.ok(antes.equals(Buffer.from(f.imagen)), "la imagen sigue siendo la de antes (el sitio tiene un icono, pero peor)");
  assert.equal(Math.round(await dias("uno.ejemplo.com")), 1);
  modos.set("uno.ejemplo.com", "ok");
});

test("quitar la conexión no borra ni rompe lo guardado, y las marcas nuevas vuelven al sitio", async () => {
  await sql("delete from connections where connector_id = 'logo_dev'");
  const f = await guardado("uno.ejemplo.com");
  assert.equal(f.hallado, true);
  const llamadas = aServicio.length;
  await buscar(ana, "uno.ejemplo.com");
  await buscar(ana, "nueva.ejemplo.com");
  assert.equal(aServicio.length, llamadas, "sin conexión no se pregunta a logo.dev");
  assert.equal((await guardado("nueva.ejemplo.com")).fuente, "sitio");
  // y si vence lo de logo.dev sin conexión, no se baja de calidad
  await sql("update logos set vence_en = now() - interval '1 day' where clave = 'uno.ejemplo.com'");
  await buscar(ana, "uno.ejemplo.com");
  assert.equal((await guardado("uno.ejemplo.com")).fuente, "servicio");
});

test("al conectar logo.dev el operador, lo que vino de fuentes peores se renueva repartido; lo de logo.dev no se toca", async () => {
  await conectar(ana, SECRETO);
  const servicio = (await sql("select vence_en from logos where clave = 'uno.ejemplo.com'"))[0].vence_en;
  assert.equal(await como(beto, "select app.logo_refresh(now()) as n").then((r) => r[0].n), 0, "quien no es operador no renueva nada");
  const n = (await como(ana, "select app.logo_refresh(now()) as n"))[0].n;
  assert.ok(n >= 1);
  assert.equal((await sql("select count(*)::int as n from logos where fuente = 'sitio' and vence_en > now() + interval '3 days'"))[0].n, 0);
  assert.deepEqual((await sql("select vence_en from logos where clave = 'uno.ejemplo.com'"))[0].vence_en, servicio);
  // «sin red» ni la imagen cambian: lo renovado se sigue sirviendo
  assert.equal((await guardado("nueva.ejemplo.com")).hallado, true);
});

test("«Volver a buscar»: fuerza una marca, no más de una vez por hora; y hay tope de búsquedas por persona", async () => {
  await buscar(ana, "forzar.ejemplo.com");
  const ahora = llamadasA("forzar.ejemplo.com");
  // guardado hace un momento: no se vence
  await como(ana, "select app.logo_recheck('forzar.ejemplo.com', now())");
  assert.equal((await guardado("forzar.ejemplo.com")).vencido, false);
  await cola().procesar();
  assert.equal(llamadasA("forzar.ejemplo.com"), ahora);
  // pasada la hora sí
  await sql("update logos set guardado_en = now() - interval '2 hours' where clave = 'forzar.ejemplo.com'");
  await como(ana, "select app.logo_recheck('forzar.ejemplo.com', now())");
  assert.equal((await guardado("forzar.ejemplo.com")).vencido, true);
  await cola().procesar();
  assert.equal(llamadasA("forzar.ejemplo.com"), ahora + 1);
  assert.equal((await guardado("forzar.ejemplo.com")).vencido, false);
  // el tope de 10 por persona sigue valiendo
  const resultados: boolean[] = [];
  for (let i = 0; i < 11; i++) resultados.push((await como(carla, "select app.request_logo($1, now()) as ok", [`tope${i}.ejemplo.com`]))[0].ok);
  assert.deepEqual([resultados.filter(Boolean).length, resultados[10]], [10, false]);
});
