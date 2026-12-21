import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// Enlaces públicos de solo lectura (docs/adr/0013): contra la API levantada y Postgres real.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let appConIp: Hono;
const ids = {} as Record<"casaWs" | "casa" | "tableroCasa" | "finanzas" | "tableroFinanzas", string>;
const cookie = {} as Record<"ana" | "beto" | "carla" | "dani", string>;

async function pedir(path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string>; en?: Hono } = {}) {
  const res = await (o.en ?? app).request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, headers: res.headers, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const como = (quien: keyof typeof cookie) => async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: cookie[quien] })).json;
const ana = como("ana");
const beto = como("beto");
const carla = como("carla");
const sql = async (texto: string, args: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  const registry = createRegistry(acciones);
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });
  appConIp = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000, ipHeader: "x-ip" });
  for (const nombre of ["ana", "beto", "carla", "dani"] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    cookie[nombre] = r.cookie;
  }
  ids.casaWs = (await ana("nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  ids.casa = (await ana("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Casa", motivo: "m" })).area;
  // Beto solo lee; Carla puede escribir pero no definir
  for (const [quien, nivel] of [[beto, "leer"], [carla, "datos"]] as const) {
    const inv = await ana("nucleo.invitar", { espacio: ids.casaWs, rol: "miembro", areas: [{ area: ids.casa, nivel }], motivo: "x" });
    await quien("nucleo.aceptar_invitacion", { token: inv.token });
  }
  const super_ = (await ana("nucleo.crear_coleccion", { area: ids.casa, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true }, comprado: { tipo: "booleano" }, nota_privada: { tipo: "texto" } }, motivo: "m" })).coleccion;
  for (const cosa of ["leche", "pan"]) await ana("nucleo.crear_registro", { coleccion: super_, datos: { cosa, comprado: false, nota_privada: "no publicar esto" }, motivo: "m" });
  ids.tableroCasa = (await ana("nucleo.crear_tablero", {
    area: ids.casa,
    nombre: "Casa",
    definicion: { bloques: [
      { id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion: super_, campos: ["cosa", "comprado"] } },
      { id: "cuantos", tipo: "cifra", opciones: { titulo: "Cosas", coleccion: super_, operacion: "cuenta" } },
      { id: "reservado", tipo: "lista", opciones: { titulo: "Reservado", coleccion: super_, campos: ["nota_privada"] } },
    ] },
    motivo: "m",
  })).tablero;

  // un área con dinero, solo de Ana
  const personal = (await ana("nucleo.listar_espacios")).espacios.find((e: any) => e.tipo === "personal").espacio;
  ids.finanzas = (await ana("nucleo.crear_area", { espacio: personal, nombre: "Plata", motivo: "m" })).area;
  const gastos = (await ana("nucleo.crear_coleccion", { area: ids.finanzas, clave: "gastos", nombre: "Gastos", campos: { concepto: { tipo: "texto" }, monto: { tipo: "dinero", moneda: "MXN" } }, motivo: "m" })).coleccion;
  await ana("nucleo.crear_registro", { coleccion: gastos, datos: { concepto: "renta", monto: 1234500 }, unidad: "centavos", motivo: "m" });
  ids.tableroFinanzas = (await ana("nucleo.crear_tablero", {
    area: ids.finanzas,
    nombre: "Plata",
    definicion: { bloques: [
      { id: "total", tipo: "cifra", opciones: { titulo: "Gastado", coleccion: gastos, campo: "monto", operacion: "suma" } },
      { id: "lista", tipo: "lista", opciones: { titulo: "Gastos", coleccion: gastos, campos: ["concepto", "monto"] } },
    ] },
    motivo: "m",
  })).tablero;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

const crear = async (extra: Record<string, unknown> = {}, quien = ana) =>
  (await quien("nucleo.crear_enlace_publico", { tablero: ids.tableroCasa, bloques: ["super"], motivo: "prueba", ...extra })) as { enlace: string; token: string; direccion: string; titulo: string; caduca: string | null; error?: string };
const abrir = (token: string, body: unknown = {}, en?: Hono, headers?: Record<string, string>) => pedir(`/e/${token}/datos`, { body, en, headers });

test("un enlace muestra solo los bloques elegidos y nada que identifique el resto", async () => {
  const e = await crear({ titulo: "Lista del súper" });
  assert.match(e.token, /^nodo_e_[A-Za-z0-9]{40}$/);
  assert.equal(e.direccion, `/e/${e.token}`);
  assert.ok(e.caduca, "caduca a los 90 días por omisión");
  const r = await abrir(e.token);
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.titulo, r.json.bloques.map((b: any) => b.id)], ["Lista del súper", ["super"]]);
  assert.equal(r.json.bloques[0].datos.total, 2);
  // ni el otro bloque, ni los campos que ningún bloque elegido nombra, ni ids, ni nombres de áreas o de otras personas
  assert.doesNotMatch(r.texto, /cuantos|reservado|no publicar esto|nota_privada|Plata|renta|"ana"|"Ana"/);
  assert.doesNotMatch(r.texto, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, "ningún id de registro, colección o área");
  assert.doesNotMatch(r.texto, /"version":[1-9]/);
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.match(r.headers.get("x-robots-tag")!, /noindex/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.cookie, "", "sin cookies");
  assert.equal(r.headers.get("set-cookie"), null);
  // lo que sale dentro de la política de contenido de la web: sin recursos de nadie
  assert.match(r.headers.get("content-security-policy")!, /default-src 'self'/);
});

test("la autoría solo sale si se elige", async () => {
  const sin = await abrir((await crear()).token);
  assert.doesNotMatch(sin.texto, /autor/);
  const con = await abrir((await crear({ con_autores: true })).token);
  assert.match(con.texto, /"autor":"ana"/);
});

test("un enlace revocado, uno caducado y uno inexistente responden exactamente igual", async () => {
  const revocado = await crear();
  const caducado = await crear();
  assert.equal((await abrir(revocado.token)).status, 200);
  await ana("nucleo.revocar_enlace_publico", { enlace: revocado.enlace });
  await sql("update agent_keys set expires_at = now() - interval '1 second' where token_hash is not null and prefix = $1", [caducado.token.slice(0, 12)]);
  const inventado = `nodo_e_${"a".repeat(40)}`;
  const malFormado = "nodo_e_corto";
  const respuestas = await Promise.all([revocado.token, caducado.token, inventado, malFormado].map((t) => abrir(t)));
  for (const r of respuestas) {
    assert.equal(r.status, 404);
    assert.equal(r.texto, respuestas[2]!.texto);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
  // el token de un widget o de una llave tampoco: es lo mismo que no existir
  const llave = (await ana("nucleo.crear_llave", { nombre: "x", areas: [{ area: ids.casa, nivel: "leer" }] })).token;
  assert.equal((await abrir(llave)).texto, respuestas[2]!.texto);
});

test("el token de un enlace no sirve en la API, en /mcp ni como widget, no sale entre las llaves y un agente no los crea", async () => {
  const e = await crear();
  assert.equal((await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, headers: { authorization: `Bearer ${e.token}` } })).status, 401);
  assert.equal((await pedir("/mcp", { body: {}, headers: { authorization: `Bearer ${e.token}`, accept: "application/json, text/event-stream" } })).status, 401);
  assert.equal((await pedir(`/w/${e.token}.json`)).status, 404);
  const nombres = (await ana("nucleo.listar_llaves")).llaves.map((l: any) => l.nombre);
  assert.ok(nombres.every((n: string) => !/^enlace /.test(n)), "los enlaces no salen entre las llaves");
  const llave = await ana("nucleo.crear_llave", { nombre: "agente-de-enlaces", areas: [{ area: ids.casa, nivel: "definicion" }] });
  const r = await pedir("/api/v1/acciones/nucleo.crear_enlace_publico", { body: { tablero: ids.tableroCasa, bloques: ["super"], motivo: "m" }, headers: { authorization: `Bearer ${llave.token}` } });
  assert.equal(r.status, 403);
});

test("con contraseña: sin ella o con otra no se ve nada, con la buena sí, y los intentos tienen tope", async () => {
  const e = await crear({ clave: "tres-palabras" });
  const sin = await abrir(e.token);
  assert.deepEqual([sin.status, sin.json.error], [401, "clave"]);
  assert.doesNotMatch(sin.texto, /Súper|bloques/);
  assert.equal((await abrir(e.token, { clave: "otra" })).status, 401);
  const bien = await abrir(e.token, { clave: "tres-palabras" });
  assert.equal(bien.status, 200);
  assert.equal(bien.json.bloques[0].id, "super");
  // la contraseña no se guarda en claro
  assert.doesNotMatch(JSON.stringify(await sql("select pass_hash from public_links where id = $1", [e.enlace])), /tres-palabras/);
  const e2 = await crear({ clave: "otra-clave" });
  const estados: number[] = [];
  for (let i = 0; i < 10; i++) estados.push((await abrir(e2.token, { clave: `mala-${i}` })).status);
  assert.deepEqual(estados, [401, 401, 401, 401, 401, 401, 401, 401, 429, 429]);
});

test("límite de uso por enlace y por dirección", async () => {
  const e = await crear();
  const estados: number[] = [];
  for (let i = 0; i < 62; i++) estados.push((await abrir(e.token)).status);
  assert.equal(estados.filter((s) => s === 200).length, 60);
  assert.deepEqual(estados.slice(60), [429, 429]);

  // adivinar enlaces: 20 fallos por minuto y por dirección, y entonces ni el 404 de siempre
  const fallos: number[] = [];
  for (let i = 0; i < 22; i++) fallos.push((await abrir(`nodo_e_${String(i).padStart(40, "b")}`, {}, appConIp, { "x-ip": "203.0.113.7" })).status);
  assert.deepEqual([fallos.slice(0, 20).every((s) => s === 404), fallos.slice(20)], [true, [429, 429]]);
  // otra dirección no paga por ella
  assert.equal((await abrir(`nodo_e_${"c".repeat(40)}`, {}, appConIp, { "x-ip": "203.0.113.8" })).status, 404);
});

test("la caché del servidor es corta y revocar corta al instante", async () => {
  const e = await crear();
  const a = await abrir(e.token);
  const b = await abrir(e.token);
  assert.equal(a.json.actualizado, b.json.actualizado);
  await ana("nucleo.revocar_enlace_publico", { enlace: e.enlace });
  assert.equal((await abrir(e.token)).status, 404, "la caché no sobrevive a la revocación");
});

test("cuenta las aperturas por día, sin guardar nada de quien abre", async () => {
  const e = await crear();
  await abrir(e.token, { abierta: true });
  await abrir(e.token, { abierta: true });
  await abrir(e.token);
  const l = (await ana("nucleo.listar_enlaces_publicos")).enlaces.find((x: any) => x.enlace === e.enlace);
  assert.deepEqual([l.aperturas, l.aperturas_30_dias, l.estado, l.con_clave, l.bloques], [2, 2, "vigente", false, ["super"]]);
  assert.doesNotMatch(JSON.stringify(l), /nodo_e_[A-Za-z0-9]{40}/, "la lista nunca trae el enlace");
  const columnas = (await sql("select column_name from information_schema.columns where table_name = 'public_link_days' order by 1")).map((r) => r.column_name);
  assert.deepEqual(columnas, ["day", "link_id", "opens"]);
});

test("quien solo lee o solo escribe un área no puede publicarla, ni ver ni revocar los enlaces de otra persona", async () => {
  for (const quien of [beto, carla]) {
    const r = await crear({}, quien);
    assert.equal(r.error, "sin_permiso");
  }
  // y una cuenta sin ningún acceso ni siquiera sabe que el tablero existe
  const dani = como("dani");
  assert.equal((await crear({}, dani)).error, "no_existe");
  const e = await crear();
  assert.deepEqual((await beto("nucleo.listar_enlaces_publicos")).enlaces, []);
  assert.equal((await beto("nucleo.revocar_enlace_publico", { enlace: e.enlace })).error, "no_existe");
  assert.equal((await abrir(e.token)).status, 200, "el enlace de Ana sigue vivo");
  // y un bloque que no existe se rechaza
  assert.equal((await crear({ bloques: ["nada"] })).error, "invalido");
});

test("si quien lo creó deja de definir el área, el enlace deja de existir para todos", async () => {
  const e = await crear();
  assert.equal((await abrir(e.token)).status, 200);
  await sql("update memberships set role = 'member' where user_id = (select user_id from profiles where username = 'ana') and workspace_id = $1", [ids.casaWs]);
  const r = await abrir(e.token);
  await sql("update memberships set role = 'owner' where user_id = (select user_id from profiles where username = 'ana') and workspace_id = $1", [ids.casaWs]);
  assert.equal(r.status, 404);
});

test("un área con dinero pide confirmación y, por omisión, el enlace no muestra montos", async () => {
  const pedido = { tablero: ids.tableroFinanzas, bloques: ["total", "lista"], motivo: "prueba" };
  const primera = await ana("nucleo.crear_enlace_publico", pedido);
  assert.equal(primera.error, "invalido");
  assert.ok(primera.detalle.confirmacion);
  const e = await ana("nucleo.crear_enlace_publico", { ...pedido, confirmacion: primera.detalle.confirmacion });
  assert.match(e.token, /^nodo_e_/);
  const r = await abrir(e.token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.bloques[0].datos, { estado: "oculto", motivo: "montos" });
  assert.deepEqual(r.json.bloques[1].datos.columnas.map((c: any) => c.campo), ["concepto"]);
  assert.match(r.texto, /renta/);
  assert.doesNotMatch(r.texto, /12345|123\.45|1234500|MXN/);
  // con montos, si se pide expresamente
  const pedido2 = { ...pedido, con_montos: true };
  const c2 = (await ana("nucleo.crear_enlace_publico", pedido2)).detalle.confirmacion;
  const conMontos = await abrir((await ana("nucleo.crear_enlace_publico", { ...pedido2, confirmacion: c2 })).token);
  assert.equal(conMontos.json.bloques[0].datos.valor, 1234500);
});

test("un enlace con caducidad propia y uno que no caduca", async () => {
  const corto = await crear({ dias: 1 });
  const largo = await crear({ dias: null });
  assert.ok(corto.caduca && Date.parse(corto.caduca) - Date.now() < 86_500_000);
  assert.equal(largo.caduca, null);
});

test("el área registra que hay un enlace, sin el enlace", async () => {
  const e = await crear();
  const libro = (await ana("nucleo.ver_libro", { area: ids.casa, limite: 50, detalle: true })).renglones.filter((r: any) => r.tipo === "public_link");
  assert.ok(libro.some((r: any) => r.accion === "public_link_create" && r.objetivo === e.enlace));
  assert.doesNotMatch(JSON.stringify(libro), /nodo_e_[A-Za-z0-9]{40}/);
});
