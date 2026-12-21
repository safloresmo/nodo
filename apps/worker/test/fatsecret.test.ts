import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, catalogo, configurarConexiones, iniciarAutorizacion, terminarAutorizacion } from "@nodo/nucleo";
import { type ConnectorRegistry, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { type ConfigDeSync, sincronizarConexion } from "../src/sincronizar.ts";

// FatSecret de punta a punta contra un FatSecret falso que VERIFICA las firmas OAuth 1.0a (HMAC-SHA1) con su propia
// implementación de la especificación: los tres pasos de la autorización y cada petición firmada del diario.
const ORIGEN = "https://nodo.prueba.test";
const RETORNO = `${ORIGEN}/api/conexiones/oauth/retorno`;
const CK = "consumer-key-fatsecret";
const CS = "consumer-secret-fatsecret-9988";
let base: Base;
let pool: Pool;
let servidor: http.Server;
let puerto = 0;
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry([...acciones, ...accionesSalud]);
const anillo = Llavero.efimero();
const real = catalogo.get("fatsecret")!;
let conectores: ConnectorRegistry;
const red = () => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 });
const config = (): ConfigDeSync => ({ pool, conectores, llavero: anillo, red: red() });

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** La firma esperada, calculada aparte de la librería de Nodo. */
function firma(metodo: string, url: URL, params: [string, string][], consumerSecret: string, tokenSecret: string): string {
  const todos = [...url.searchParams.entries(), ...params].filter(([k]) => k !== "oauth_signature").map(([k, v]) => [enc(k), enc(v)] as const).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  const base = [metodo, enc(`${url.protocol}//${url.host}${url.pathname}`), enc(todos.map(([k, v]) => `${k}=${v}`).join("&"))].join("&");
  return createHmac("sha1", `${enc(consumerSecret)}&${enc(tokenSecret)}`).update(base).digest("base64");
}

// el estado del servicio
const peticionesDeToken = new Map<string, { secreto: string; callback: string }>();
const autorizados = new Map<string, string>(); // token de petición -> verificador
let tokenDeAcceso = "";
let secretoDeAcceso = "";
let firmasBuenas = 0;
let firmasMalas = 0;
let errorEnLasLlamadas = false;
interface Dia { date_int: number; calories: unknown; carbohydrate: unknown; protein: unknown; fat: unknown }
let dias: Dia[] = [];
const llamadas: string[] = [];

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const correr = (actor: Actor, id: string, entrada: unknown): Promise<any> => runAction(pool, registro, actor, id, entrada);

before(async () => {
  servidor = http.createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (t: Buffer) => partes.push(t));
    req.on("end", () => {
      const url = new URL(req.url!, `http://${req.headers.host}`);
      const cuerpo = Buffer.concat(partes).toString();
      const q = new Map([...url.searchParams, ...new URLSearchParams(cuerpo)]);
      const todos: [string, string][] = [...new URLSearchParams(cuerpo)];
      const texto = (c: string) => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end(c);
      };
      const json = (c: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(c));
      };
      llamadas.push(`${req.method} ${url.pathname}`);
      const verifica = (secretoDelToken: string): boolean => {
        const ok = q.get("oauth_signature_method") === "HMAC-SHA1" && q.get("oauth_consumer_key") === CK && q.get("oauth_signature") === firma(req.method!, url, todos, CS, secretoDelToken);
        if (ok) firmasBuenas++;
        else firmasMalas++;
        return ok;
      };
      if (url.pathname === "/oauth/request_token" && req.method === "POST") {
        if (!verifica("")) return texto("error");
        const token = `rt-${randomBytes(6).toString("hex")}`;
        const secreto = `rs-${randomBytes(6).toString("hex")}`;
        peticionesDeToken.set(token, { secreto, callback: q.get("oauth_callback") ?? "" });
        return texto(`oauth_callback_confirmed=true&oauth_token=${token}&oauth_token_secret=${secreto}`);
      }
      if (url.pathname === "/oauth/access_token" && req.method === "GET") {
        const t = peticionesDeToken.get(q.get("oauth_token") ?? "");
        if (!t || !verifica(t.secreto) || autorizados.get(q.get("oauth_token")!) !== q.get("oauth_verifier")) {
          res.writeHead(401);
          return res.end("invalid");
        }
        tokenDeAcceso = `at-${randomBytes(6).toString("hex")}`;
        secretoDeAcceso = `as-${randomBytes(6).toString("hex")}`;
        return texto(`oauth_token=${tokenDeAcceso}&oauth_token_secret=${secretoDeAcceso}`);
      }
      if (url.pathname === "/rest/food-entries/month/v2" && req.method === "GET") {
        if (q.get("oauth_token") !== tokenDeAcceso || !verifica(secretoDeAcceso)) return json({ error: { code: 8, message: "Invalid signature" } });
        if (errorEnLasLlamadas) return json({ error: { code: 13, message: "Invalid token" } });
        const d = new Date(Number(q.get("date")) * 86_400_000);
        const delMes = dias.filter((x) => new Date(x.date_int * 86_400_000).getUTCMonth() === d.getUTCMonth() && new Date(x.date_int * 86_400_000).getUTCFullYear() === d.getUTCFullYear());
        // un solo día viene como objeto y ninguno, sin la lista (así lo dice la documentación de la versión 1)
        return json({ month: { from_date_int: 1, to_date_int: 2, ...(delMes.length === 0 ? {} : { day: delMes.length === 1 ? delMes[0] : delMes }) } });
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  conectores = new Map([["fatsecret", {
    ...real,
    base: () => `http://platform.fatsecret.com:${puerto}`,
    oauth1: { ...real.oauth1!, tokenDePeticion: `http://authentication.fatsecret.com:${puerto}/oauth/request_token`, tokenDeAcceso: `http://authentication.fatsecret.com:${puerto}/oauth/access_token` },
  }]]);
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  configurarConexiones({ llavero: anillo, registro: conectores, origen: ORIGEN, pool, red: red() });
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  await sql("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await correr(ana, "nucleo.configurar_aplicacion_de_api", { conector: "fatsecret", client_id: CK, secreto: CS });
});
after(async () => {
  await pool?.end();
  await base?.stop();
  await new Promise((r) => servidor.close(r));
});

const hoyUtc = Math.floor(Date.now() / 86_400_000);
const dia = (atras: number, cal: unknown, c: unknown, p: unknown, f: unknown): Dia => ({ date_int: hoyUtc - atras, calories: cal, carbohydrate: c, protein: p, fat: f });
const fechaDe = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);

let contador = 0;
async function area() {
  const n = ++contador;
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const { area, colecciones } = await correr(ana, "salud.crear_salud", { espacio, nombre: `Salud ${n}`, motivo: "prueba" });
  return { n, area, colecciones, comidas: async () => (await sql("select data, fingerprint, version from records where collection_id = $1 and not archived order by data->>'fecha'", [colecciones.comidas])) };
}
async function conectar(a: { area: string }, nombre: string, sesion = "s") {
  const { url } = await iniciarAutorizacion(pool, { userId: ana.userId, sesion, conector: "fatsecret", nombre, area: a.area });
  const token = new URL(url).searchParams.get("oauth_token")!;
  const verificador = randomBytes(4).toString("hex");
  autorizados.set(token, verificador);
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion, consulta: new URLSearchParams({ oauth_token: token, oauth_verifier: verificador }) });
  assert.equal(r.ok, true, r.mensaje);
  const [c] = await sql("select id, key_id from connections where user_id = $1 and name = $2", [ana.userId, nombre]);
  return { url, token, verificador, conexion: c.id as string, actor: { userId: ana.userId, keyId: c.key_id } as Actor };
}

test("los tres pasos de OAuth 1.0a con la firma verificada por el servicio: token de petición, autorización y token de acceso", async () => {
  const a = await area();
  firmasBuenas = firmasMalas = 0;
  const c = await conectar(a, `FatSecret ${a.n}`);
  const u = new URL(c.url);
  assert.equal(`${u.origin}${u.pathname}`, "https://authentication.fatsecret.com/oauth/authorize");
  assert.deepEqual([...u.searchParams.keys()], ["oauth_token"]);
  assert.equal(peticionesDeToken.get(c.token)!.callback, RETORNO, "la vuelta es la dirección fija de la instancia");
  assert.deepEqual([firmasBuenas, firmasMalas], [2, 0]);
  const [f] = await sql("select credential, status, secret_enc from connections where id = $1", [c.conexion]);
  assert.deepEqual([f.credential, f.status], ["oauth1", "activa"]);
  assert.ok(!f.secret_enc.includes(Buffer.from(tokenDeAcceso)) && !f.secret_enc.includes(Buffer.from(secretoDeAcceso)), "cifrados");
  // probar firma una petición con el token de acceso
  const p = await correr(ana, "nucleo.probar_conexion", { conexion: c.conexion });
  assert.deepEqual([p.ok, p.estado], [true, 200]);
  assert.equal(firmasMalas, 0);
});

test("la vuelta de OAuth 1.0a se ata a la sesión y es de un solo uso; sin verificador (o con uno malo) no hay conexión", async () => {
  const a = await area();
  const vuelve = (sesion: string, q: Record<string, string>) => terminarAutorizacion(pool, { userId: ana.userId, sesion, consulta: new URLSearchParams(q) });
  // otra sesión
  const { url } = await iniciarAutorizacion(pool, { userId: ana.userId, sesion: "a", conector: "fatsecret", nombre: "Sesión ajena", area: a.area });
  const token = new URL(url).searchParams.get("oauth_token")!;
  autorizados.set(token, "v1");
  const ajena = await vuelve("b", { oauth_token: token, oauth_verifier: "v1" });
  assert.equal(ajena.ok, false);
  assert.match(ajena.mensaje, /otra sesión/);
  assert.equal((await vuelve("a", { oauth_token: token, oauth_verifier: "v1" })).ok, false, "quemado");
  // la persona no concedió el acceso: sin verificador
  const b = await iniciarAutorizacion(pool, { userId: ana.userId, sesion: "a", conector: "fatsecret", nombre: "Sin verificador", area: a.area });
  const sin = await vuelve("a", { oauth_token: new URL(b.url).searchParams.get("oauth_token")! });
  assert.equal(sin.ok, false);
  assert.match(sin.mensaje, /no devolvió el código de autorización/);
  // un verificador equivocado: el servicio rechaza el canje
  const c = await iniciarAutorizacion(pool, { userId: ana.userId, sesion: "a", conector: "fatsecret", nombre: "Verificador malo", area: a.area });
  const tc = new URL(c.url).searchParams.get("oauth_token")!;
  autorizados.set(tc, "bueno");
  const malo = await vuelve("a", { oauth_token: tc, oauth_verifier: "malo" });
  assert.equal(malo.ok, false);
  assert.equal((await sql("select count(*)::int as n from connections where name in ('Sesión ajena', 'Sin verificador', 'Verificador malo')"))[0].n, 0);
  // un token inventado
  assert.equal((await vuelve("a", { oauth_token: "inventado", oauth_verifier: "x" })).ok, false);
});

test("sincroniza el total de cada día: números como texto, un día suelto como objeto, el de hoy como parcial; sin duplicar", async () => {
  // hoy y ayer (este mes o el anterior): un total que cuadra con sus macros (4×proteína + 4×carbohidratos + 9×grasa)
  dias = [dia(1, "2000.5", "250", "100", "70"), dia(0, 1500, 180, 80, 50), dia(40, 1800, 200, 90, 60)];
  const a = await area();
  const c = await conectar(a, `FatSecret ${a.n}`);
  llamadas.length = 0;
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.equal(llamadas.filter((l) => l.includes("/rest/")).length, 3, "tres meses la primera vez");
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [3, 0, 0]);
  const p = await a.comidas();
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((x) => x.data.fecha), [fechaDe(hoyUtc - 40), fechaDe(hoyUtc - 1), fechaDe(hoyUtc)]);
  const ayer = p.find((x) => x.data.fecha === fechaDe(hoyUtc - 1))!;
  assert.deepEqual([ayer.data.calorias, ayer.data.proteina, ayer.data.carbohidratos, ayer.data.grasa, ayer.data.origen], [2000.5, 100, 250, 70, "fatsecret"]);
  assert.equal(ayer.fingerprint, `conector:${c.conexion}:${fechaDe(hoyUtc - 1)}`);
  assert.equal(firmasMalas, 0, "cada petición salió bien firmada");

  llamadas.length = 0;
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados], [0, 0, 0]);
  assert.equal(llamadas.filter((l) => l.includes("/rest/")).length, 2, "después, el mes en curso y el anterior");
  // el total de hoy se movió en FatSecret: se aplica con la versión leída
  dias = [dia(1, "2000.5", "250", "100", "70"), dia(0, 1800, 200, 100, 70), dia(40, 1800, 200, 90, 60)];
  const cambio = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([cambio.creados, cambio.cambiados], [0, 1]);
  assert.equal((await a.comidas()).length, 3);
});

test("lo importado de «yo» con su huella de FatSecret se reconoce y no se duplica", async () => {
  dias = [dia(1, 2000, 250, 100, 70)];
  const a = await area();
  await withActor(pool, ana, async (tx) => {
    await applyChange(tx, { collectionId: a.colecciones.comidas!, change: { kind: "create", data: { fecha: fechaDe(hoyUtc - 1), momento: "Día", calorias: 1900, origen: "fatsecret" } }, reason: "traído de yo", fingerprint: `fatsecret|${fechaDe(hoyUtc - 1)}` });
  });
  const c = await conectar(a, `FatSecret ${a.n}`);
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.cambiados], [0, 1]);
  const p = await a.comidas();
  assert.equal(p.length, 1);
  assert.equal(p[0].data.calorias, 2000);
});

test("si FatSecret contesta con un error (aun con 200) la corrida falla sin datos; los secretos nunca salen en el error ni en los registros", async () => {
  dias = [dia(1, 2000, 250, 100, 70)];
  const a = await area();
  const c = await conectar(a, `FatSecret ${a.n}`);
  errorEnLasLlamadas = true;
  await assert.rejects(sincronizarConexion(config(), c.actor, c.conexion), /FatSecret respondió el error 13/);
  errorEnLasLlamadas = false;
  const [f] = await sql("select failures, last_error from connections where id = $1", [c.conexion]);
  assert.equal(f.failures, 1);
  const todo = JSON.stringify([f, await sql("select error from connection_uses")]);
  for (const s of [CS, tokenDeAcceso, secretoDeAcceso]) assert.ok(!todo.includes(s));
  assert.equal((await sincronizarConexion(config(), c.actor, c.conexion)).creados, 1);
});

test("desconectar borra el token de acceso; FatSecret no ofrece revocar y no avisa de datos nuevos", async () => {
  const a = await area();
  const c = await conectar(a, `FatSecret ${a.n}`);
  assert.deepEqual(await correr(ana, "nucleo.desconectar_conexion", { conexion: c.conexion }), { conexion: c.conexion, revocada: null });
  const [f] = await sql("select status, secret_enc from connections where id = $1", [c.conexion]);
  assert.deepEqual([f.status, f.secret_enc], ["desconectada", null]);
  assert.equal(real.webhook, undefined);
  await assert.rejects(correr(ana, "nucleo.probar_conexion", { conexion: c.conexion }));
});

test("el total de un día migrado con otra huella (mismo día, «Día» y origen) se adopta sin duplicarse ni pisar lo editado", async () => {
  dias = [dia(1, 2000, 250, 100, 70)];
  const a = await area();
  await withActor(pool, ana, async (tx) => {
    await applyChange(tx, { collectionId: a.colecciones.comidas!, change: { kind: "create", data: { fecha: fechaDe(hoyUtc - 1), momento: "Día", calorias: 1900, origen: "fatsecret" } }, reason: "migrado", fingerprint: "salud|d1" });
  });
  const c = await conectar(a, `FatSecret ${a.n}`);
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.adoptados, r.saltados], [0, 1, 0]);
  const p = await a.comidas();
  assert.equal(p.length, 1);
  assert.equal(p[0].data.calorias, 1900, "lo que ya tenía no se pisa");
  assert.equal(p[0].data.proteina, 100, "lo que le faltaba se completa");
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.saltados], [0, 0, 0]);
});

test("un total del día migrado sin «momento» se adopta y, si una corrida vieja ya lo duplicó, se archiva el migrado", async () => {
  dias = [dia(1, 2000, 250, 100, 70), dia(2, 1800, 200, 90, 60)];
  const a = await area();
  const c = await conectar(a, `FatSecret ${a.n}`);
  await withActor(pool, ana, async (tx) => {
    // ayer: migrado sin momento, aún sin duplicar; antes de ayer: migrado y ya duplicado por una corrida vieja
    await applyChange(tx, { collectionId: a.colecciones.comidas!, change: { kind: "create", data: { fecha: fechaDe(hoyUtc - 1), calorias: 1900, origen: "fatsecret" } }, reason: "migrado", fingerprint: "salud|s1" });
    await applyChange(tx, { collectionId: a.colecciones.comidas!, change: { kind: "create", data: { fecha: fechaDe(hoyUtc - 2), calorias: 1800, origen: "fatsecret" } }, reason: "migrado", fingerprint: "salud|s2" });
    await applyChange(tx, { collectionId: a.colecciones.comidas!, change: { kind: "create", data: { fecha: fechaDe(hoyUtc - 2), momento: "Día", calorias: 1800, proteina: 90, carbohidratos: 200, grasa: 60, origen: "fatsecret" } }, reason: "corrida vieja", fingerprint: `conector:${c.conexion}:${fechaDe(hoyUtc - 2)}` });
  });
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.adoptados, r.reparados], [0, 1, 1]);
  const p = await a.comidas();
  assert.equal(p.length, 2);
  assert.equal(p.find((x) => x.fingerprint === "salud|s1")!.data.momento, "Día");
  assert.deepEqual([...new Set(p.map((x) => x.data.fecha))].length, 2);
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.reparados], [0, 0, 0]);
});
