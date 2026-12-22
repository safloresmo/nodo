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

// Enlaces de widget: contra la API levantada y Postgres real.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let appConLog: Hono;
const ids = {} as Record<"casa" | "casaWs" | "privada" | "tableroCasa" | "tableroPrivado" | "betoId", string>;
const cookie = {} as Record<"ana" | "beto", string>;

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
const como = (quien: "ana" | "beto") => async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: cookie[quien] })).json;
const ana = como("ana");
const beto = como("beto");

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  const registry = createRegistry(acciones);
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });
  appConLog = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000, registro: true });
  for (const nombre of ["ana", "beto"] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    cookie[nombre] = r.cookie;
    if (nombre === "beto") ids.betoId = r.json.user.id;
  }
  const personal = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  const finanzas = (await ana("nucleo.crear_area", { espacio: personal, nombre: "Privada", motivo: "m" })).area;
  ids.privada = (await ana("nucleo.crear_coleccion", { area: finanzas, clave: "gastos", nombre: "Gastos", campos: { concepto: { tipo: "texto" } }, motivo: "m" })).coleccion;
  await ana("nucleo.crear_registro", { coleccion: ids.privada, datos: { concepto: "secreto de Ana" }, motivo: "m" });
  ids.tableroPrivado = (await ana("nucleo.crear_tablero", { area: finanzas, nombre: "Privado", definicion: { bloques: [{ id: "gastos", tipo: "lista", opciones: { coleccion: ids.privada, campos: ["concepto"] } }] }, motivo: "m" })).tablero;

  ids.casaWs = (await ana("nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  ids.casa = (await ana("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Casa", motivo: "m" })).area;
  const inv = await ana("nucleo.invitar", { espacio: ids.casaWs, rol: "miembro", areas: [{ area: ids.casa, nivel: "leer" }], motivo: "Beto" });
  await beto("nucleo.aceptar_invitacion", { token: inv.token });
  const col = (await ana("nucleo.crear_coleccion", { area: ids.casa, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true }, comprado: { tipo: "booleano" } }, motivo: "m" })).coleccion;
  for (const cosa of ["leche", "pan"]) await ana("nucleo.crear_registro", { coleccion: col, datos: { cosa, comprado: false }, motivo: "m" });
  ids.tableroCasa = (await ana("nucleo.crear_tablero", {
    area: ids.casa,
    nombre: "Casa",
    definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion: col, campos: ["cosa", "comprado"] } }, { id: "cuantos", tipo: "cifra", opciones: { titulo: "Cosas", coleccion: col, operacion: "cuenta" } }] },
    motivo: "m",
  })).tablero;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

const crear = async (bloque = "super", quien = ana, tablero = ids.tableroCasa) => (await quien("nucleo.crear_widget", { tablero, bloque, nombre: bloque })) as { widget: string; token: string; direcciones: { json: string; txt: string } };

test("el enlace da el .json y el .txt de su bloque, y solo de ese", async () => {
  const w = await crear("super");
  assert.match(w.token, /^nodo_w_[A-Za-z0-9]{40}$/);
  const j = await pedir(w.direcciones.json);
  assert.equal(j.status, 200);
  assert.equal(j.headers.get("referrer-policy"), "no-referrer");
  assert.match(j.headers.get("cache-control")!, /private, max-age=60/);
  assert.match(j.headers.get("content-type")!, /^application\/json/);
  assert.deepEqual([j.json.v, j.json.estado, j.json.tipo, j.json.nombre, j.json.area], [1, "ok", "lista", "super", "Casa"]);
  assert.equal(j.json.datos.total, 2);
  // nada que permita escribir ni rastrear, ni lo de otros bloques o áreas
  assert.doesNotMatch(j.texto, /"registro"|"version"|secreto de Ana|cuantos/);
  assert.equal(j.json.lineas[0], "super");
  const t = await pedir(w.direcciones.txt);
  assert.match(t.headers.get("content-type")!, /^text\/plain/);
  assert.deepEqual(t.texto.trim().split("\n").slice(0, 1), ["super"]);
  assert.match(t.texto, /^pan$/m);
  // ETag: sin cambios, 304
  const otra = await pedir(w.direcciones.json, { headers: { "if-none-match": j.headers.get("etag")! } });
  assert.equal(otra.status, 304);

  const cifra = await pedir((await crear("cuantos")).direcciones.json);
  assert.deepEqual([cifra.json.tipo, cifra.json.datos.valor, cifra.json.texto, cifra.json.lineas], ["cifra", 2, "cuantos: 2", ["cuantos", "2"]]);
});

test("un título de bloque de más de 60 letras no rompe: el nombre se recorta sin partir palabras", async () => {
  const titulo = "Lo que compramos cada semana para la casa y también lo que se acaba";
  const col = (await ana("nucleo.listar_colecciones", { area: ids.casa })).colecciones[0].coleccion;
  const hecho = await ana("nucleo.crear_tablero", { area: ids.casa, nombre: "Largo", definicion: { bloques: [{ id: "largo", tipo: "cifra", opciones: { titulo, coleccion: col, operacion: "cuenta" } }] }, motivo: "m" });
  const t = hecho.tablero as string;
  assert.ok(t, JSON.stringify(hecho));
  const w = await ana("nucleo.crear_widget", { tablero: t, bloque: "largo" });
  assert.equal(w.nombre, "Lo que compramos cada semana para la casa y también lo que…");
  assert.ok(w.nombre.length <= 60);
  assert.equal((await ana("nucleo.crear_widget", { tablero: t, bloque: "largo", nombre: "x".repeat(61) })).error, "invalido");
});

test("el token del widget no sirve en la API ni en /mcp, ni a la inversa", async () => {
  const w = await crear();
  const api = await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, headers: { authorization: `Bearer ${w.token}` } });
  assert.equal(api.status, 401);
  const mcp = await pedir("/mcp", { body: {}, headers: { authorization: `Bearer ${w.token}`, accept: "application/json, text/event-stream" } });
  assert.equal(mcp.status, 401);
  const llave = await ana("nucleo.crear_llave", { nombre: "api", areas: [{ area: ids.casa, nivel: "leer" }] });
  assert.equal((await pedir(`/w/${llave.token}.json`)).status, 404, "una llave de API no abre un widget");
  // los widgets no salen entre las llaves ni cuentan como llave de API
  assert.deepEqual((await ana("nucleo.listar_llaves")).llaves.map((l: any) => l.nombre), ["api"]);
});

test("otra cuenta no puede crear un widget sobre un área ajena", async () => {
  const r = await beto("nucleo.crear_widget", { tablero: ids.tableroPrivado, bloque: "gastos" });
  assert.equal(r.error, "no_existe");
  assert.equal((await beto("nucleo.listar_widgets")).widgets.length, 0);
  // quien sí la ve (con «leer») puede, y no ve los widgets de Ana
  const suyo = await crear("super", beto);
  assert.ok(suyo.token);
  assert.equal((await pedir(suyo.direcciones.json)).json.datos.total, 2);
  assert.ok((await ana("nucleo.listar_widgets")).widgets.every((w: any) => w.widget !== suyo.widget));
  // un agente no administra enlaces
  const llave = await ana("nucleo.crear_llave", { nombre: "agente", areas: [{ area: ids.casa, nivel: "definicion" }] });
  const r2 = await pedir("/api/v1/acciones/nucleo.crear_widget", { body: { tablero: ids.tableroCasa, bloque: "super" }, headers: { authorization: `Bearer ${llave.token}` } });
  assert.equal(r2.status, 403);
});

test("revocado y no existente responden igual, y la lista nunca trae el enlace", async () => {
  const w = await crear();
  const lista = (await ana("nucleo.listar_widgets")).widgets.find((x: any) => x.widget === w.widget);
  assert.equal(lista.bloque_existe, true);
  assert.doesNotMatch(JSON.stringify(lista), new RegExp(w.token));
  assert.equal((await pedir(w.direcciones.json)).status, 200);
  assert.equal((await ana("nucleo.revocar_widget", { widget: w.widget })).widget, w.widget);
  const revocado = await pedir(w.direcciones.json);
  const falso = await pedir(`/w/nodo_w_${"a".repeat(40)}.json`);
  const raro = await pedir("/w/lo-que-sea.json");
  for (const r of [revocado, raro]) {
    assert.deepEqual([r.status, r.texto], [falso.status, falso.texto]);
    assert.equal(r.headers.get("cache-control"), falso.headers.get("cache-control"));
  }
  assert.equal(falso.status, 404);
  assert.equal((await ana("nucleo.revocar_widget", { widget: w.widget })).error, "no_existe");
});

test("el límite de peticiones corta al pasar de 30 por minuto", async () => {
  const w = await crear();
  const estados: number[] = [];
  for (let i = 0; i < 31; i++) estados.push((await pedir(w.direcciones.txt)).status);
  assert.equal(estados.filter((s) => s === 200).length, 30);
  assert.equal(estados[30], 429);
});

test("el token no aparece en la línea de registro", async () => {
  const w = await crear();
  const lineas: string[] = [];
  const original = console.log;
  console.log = (...a: unknown[]) => void lineas.push(a.join(" "));
  try {
    await pedir(w.direcciones.json, { en: appConLog });
    await pedir(`/w/nodo_w_${"b".repeat(40)}.txt`, { en: appConLog });
  } finally {
    console.log = original;
  }
  assert.equal(lineas.length, 2);
  assert.ok(lineas.every((l) => l.startsWith("GET /w/… ") && !l.includes("nodo_w_")), lineas.join("\n"));
});

test("si la persona pierde el área, el widget responde sin acceso sin decir por qué; un bloque borrado se avisa", async () => {
  const w = await crear("super", beto);
  await ana("nucleo.cambiar_permiso", { espacio: ids.casaWs, usuario: ids.betoId, areas: [{ area: ids.casa, nivel: null }], motivo: "ya no" });
  const r = await pedir(w.direcciones.json);
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.estado, r.json.datos, r.json.area, r.json.texto], ["sin_acceso", null, null, "super: Sin acceso"]);

  const b = await crear("cuantos");
  const t = (await ana("nucleo.ver_tablero", { tablero: ids.tableroCasa }));
  await ana("nucleo.cambiar_tablero", { operacion: "quitar", tablero: ids.tableroCasa, version: t.version, bloque: "cuantos", motivo: "fuera" });
  const borrado = await pedir(b.direcciones.json);
  assert.deepEqual([borrado.json.estado, borrado.json.texto], ["error", "cuantos: Bloque borrado"]);
  assert.equal((await ana("nucleo.listar_widgets")).widgets.find((x: any) => x.widget === b.widget).bloque_existe, false);
});

test("un bloque de calendario se suscribe como .ics; otro bloque no", async () => {
  const col = (await ana("nucleo.crear_coleccion", { area: ids.casa, clave: "vence", nombre: "Vence", campos: { cosa: { tipo: "texto", requerido: true }, cuando: { tipo: "fecha" } }, motivo: "m" })).coleccion;
  const mes = new Date().toISOString().slice(0, 7);
  for (const [cosa, cuando] of [["Luz, recibo", `${mes}-05`], ["Tarjeta", `${mes}-20`]]) await ana("nucleo.crear_registro", { coleccion: col, datos: { cosa, cuando }, motivo: "m" });
  const creado = await ana("nucleo.crear_tablero", { area: ids.casa, nombre: "Vence", definicion: { bloques: [{ id: "cal", tipo: "calendario", opciones: { coleccion: col, campo_fecha: "cuando", campo_titulo: "cosa", vista: "mes" } }] }, motivo: "m" });
  const tablero = creado.tablero;
  assert.ok(tablero, JSON.stringify(creado));
  const w = await crear("cal", ana, tablero);
  const r = await pedir(`${w.direcciones.json.replace(/\.json$/, "")}.ics`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type")!, /^text\/calendar/);
  assert.match(r.headers.get("cache-control")!, /private, max-age=900/);
  assert.equal(r.headers.get("referrer-policy"), "no-referrer");
  assert.equal((r.texto.match(/BEGIN:VEVENT/g) ?? []).length, 2);
  assert.match(r.texto, new RegExp(`DTSTART;VALUE=DATE:${mes.replace("-", "")}05\\r\\n`));
  assert.match(r.texto, /SUMMARY:Luz\\, recibo/);
  assert.doesNotMatch(r.texto, /[0-9a-f]{8}-[0-9a-f]{4}-7/, "el id del registro no sale");
  const otra = await pedir(`/w/${w.token}.ics`);
  assert.deepEqual([...r.texto.matchAll(/UID:(\S+)/g)].map((m) => m[1]), [...otra.texto.matchAll(/UID:(\S+)/g)].map((m) => m[1]));
  // el .json del mismo enlace sigue sirviendo
  assert.equal((await pedir(w.direcciones.json)).json.tipo, "calendario");

  const lista = await crear("super");
  const no = await pedir(`/w/${lista.token}.ics`);
  assert.deepEqual([no.status, no.json.error], [400, "invalido"]);
  await ana("nucleo.revocar_widget", { widget: w.widget });
  const revocado = await pedir(`/w/${w.token}.ics`);
  const falso = await pedir(`/w/nodo_w_${"a".repeat(40)}.ics`);
  assert.deepEqual([revocado.status, revocado.texto], [falso.status, falso.texto]);
});

test("el guion de Scriptable se sirve sin enlace, con su caché y sin ejecutarse en un navegador", async () => {
  const r = await pedir("/w/scriptable.js");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type")!, /^text\/javascript/);
  assert.equal(r.headers.get("cache-control"), "no-cache");
  assert.match(r.headers.get("content-security-policy")!, /default-src 'none'/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.texto, /Script\.setWidget/);
  assert.doesNotMatch(r.texto, /nodo_w_[A-Za-z0-9]{40}|__COLORES__/);
  assert.equal((await pedir("/w/scriptable.js", { headers: { "if-none-match": r.headers.get("etag")! } })).status, 304);
});
