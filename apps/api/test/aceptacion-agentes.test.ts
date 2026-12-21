import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// El recorrido de aceptación con llaves, contra la API levantada y Postgres real.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const registry = createRegistry(acciones);

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
const ids = {} as Record<"casa" | "casaWs" | "finanzas" | "privada", string>;
const sesion = {} as Record<"ana" | "beto", { cookie: string; userId: string }>;

async function pedir(path: string, o: { app?: Hono; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const res = await (o.app ?? app).request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), headers: res.headers };
}
const persona = async (id: "ana" | "beto", nombre: string, accion: string, body: unknown) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: sesion[id].cookie })).json;
const ana = (accion: string, body: unknown = {}) => persona("ana", "ana", accion, body);
const conLlave = (token: string, accion: string, body: unknown = {}, en?: Hono) => pedir(`/api/v1/acciones/${accion}`, { body, headers: { authorization: `Bearer ${token}` }, app: en });
const nuevaLlave = async (nombre: string, nivel: string, quien: "ana" | "beto" = "ana", area = ids.casa) => {
  const r = await persona(quien, quien, "nucleo.crear_llave", { nombre, areas: [{ area, nivel }] });
  assert.ok(r.token, JSON.stringify(r));
  return r as { llave: string; token: string };
};

async function cliente(token: string, en: Hono = app) {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGEN}/mcp`), {
    fetch: async (url, init) => en.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${token}` } })),
  });
  const client = new Client({ name: "prueba", version: "1" });
  await client.connect(transport);
  return client;
}
async function herramienta(c: Client, name: string, args: unknown = {}) {
  const r = (await c.callTool({ name, arguments: args as Record<string, unknown> })) as { isError?: boolean; content: { text: string }[] };
  return { error: Boolean(r.isError), json: JSON.parse(r.content[0]!.text) };
}
const libroDe = async (area: string) => Number((await withActor(appDb, { userId: sesion.ana.userId }, (tx) => tx.query("select count(*) as n from ledger where area_id = $1", [area]))).rows[0].n);

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });

  for (const nombre of ["ana", "beto"] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    sesion[nombre] = { cookie: r.cookie, userId: r.json.user.id };
  }
  const personal = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  ids.finanzas = (await ana("nucleo.crear_area", { espacio: personal, nombre: "Finanzas personal", motivo: "m" })).area;
  ids.privada = (await ana("nucleo.crear_coleccion", { area: ids.finanzas, clave: "movimientos", nombre: "Movimientos", campos: { concepto: { tipo: "texto" } }, motivo: "m" })).coleccion;
  await ana("nucleo.crear_registro", { coleccion: ids.privada, datos: { concepto: "secreto de Ana" }, motivo: "m" });
  ids.casaWs = (await ana("nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  ids.casa = (await ana("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Casa", motivo: "m" })).area;
  const inv = await ana("nucleo.invitar", { espacio: ids.casaWs, rol: "miembro", areas: [{ area: ids.casa, nivel: "leer" }], motivo: "Beto" });
  assert.ok((await persona("beto", "beto", "nucleo.aceptar_invitacion", { token: inv.token })).espacio);
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("1. una llave de definicion crea la lista del súper por MCP, con su nombre en el libro", async () => {
  const k = await nuevaLlave("mandados", "definicion");
  assert.match(k.token, /^nodo_[A-Za-z0-9]{40}$/);
  const c = await cliente(k.token);
  const quien = await herramienta(c, "quien_soy");
  assert.equal(quien.json.llave.nombre, "mandados");
  const col = await herramienta(c, "crear_coleccion", { area: ids.casa, clave: "super", nombre: "Lista del súper", campos: { cosa: { tipo: "texto", requerido: true }, cantidad: { tipo: "entero" }, comprado: { tipo: "booleano" } }, motivo: "lista del súper" });
  assert.equal(col.error, false, JSON.stringify(col.json));
  const alta = await herramienta(c, "crear_registros", { coleccion: col.json.coleccion, registros: [{ datos: { cosa: "leche", cantidad: 2, comprado: false } }, { datos: { cosa: "huevos", comprado: false } }, { datos: { cosa: "pan", comprado: false } }], motivo: "a la lista" });
  assert.equal(alta.json.registros.length, 3);
  const tablero = await herramienta(c, "crear_tablero", { area: ids.casa, nombre: "Casa", definicion: { bloques: [{ id: "info", tipo: "lista", opciones: { coleccion: col.json.coleccion, campos: ["cosa"] } }] }, motivo: "que se vea" });
  assert.equal(tablero.error, false, JSON.stringify(tablero.json));
  const cambio = await herramienta(c, "cambiar_tablero", { operacion: "poner", tablero: tablero.json.tablero, version: tablero.json.version, bloque: { id: "super", tipo: "lista", opciones: { coleccion: col.json.coleccion, campos: ["cosa", "comprado"] } }, motivo: "la lista del súper" });
  assert.equal(cambio.error, false, JSON.stringify(cambio.json));
  await c.close();

  const visto = await ana("nucleo.ver_tablero", { tablero: tablero.json.tablero });
  assert.equal(visto.datos.super.total, 3);
  const libro = await ana("nucleo.ver_libro", { area: ids.casa, llave: k.llave });
  assert.equal(libro.renglones.length, 6);
  assert.ok(libro.renglones.every((r: any) => r.autor.llave === "mandados" && r.autor.persona === "ana"));

  // 8. la persona deshace desde la web lo que hizo el agente; el renglón inverso queda a su nombre
  const alta0 = libro.renglones.find((r: any) => r.accion === "create" && r.tipo === "record");
  const deshecho = await ana("nucleo.deshacer", { renglon: alta0.renglon, motivo: "ese no" });
  assert.equal(deshecho.archivado, true);
  const inverso = (await ana("nucleo.ver_libro", { area: ids.casa, limite: 1 })).renglones[0];
  assert.deepEqual([inverso.autor, inverso.deshace], [{ persona: "ana", llave: null }, alta0.renglon]);
  // deshacer la carga entera: todo o nada, así que se prueba con un lote que nadie ha tocado
  const c2 = await cliente(k.token);
  const otra = await herramienta(c2, "crear_registros", { coleccion: col.json.coleccion, registros: [{ datos: { cosa: "sal" } }, { datos: { cosa: "arroz" } }], motivo: "más cosas" });
  await c2.close();
  assert.equal((await ana("nucleo.deshacer_carga", { lote: otra.json.lote, motivo: "toda la carga" })).deshechos, 2);
  assert.equal((await ana("nucleo.deshacer_carga", { lote: alta.json.lote, motivo: "con un registro ya archivado" })).error, "conflicto");
});

test("2. una llave de lectura lee y no escribe, y el libro no cambia", async () => {
  const k = await nuevaLlave("lector", "leer");
  const c = await cliente(k.token);
  const nombres = (await c.listTools()).tools.map((t) => t.name);
  assert.ok(nombres.includes("leer_registros") && !nombres.includes("crear_registro") && !nombres.includes("crear_coleccion"));
  const antes = await libroDe(ids.casa);
  const r = await herramienta(c, "crear_registro", { coleccion: ids.privada, datos: { concepto: "x" }, motivo: "m" });
  // el nivel se exige antes de mirar nada: la respuesta es la misma exista o no lo que pide, así que no delata nada
  assert.equal(r.json.error, "sin_permiso", "ni siquiera sabe que existe lo que no es suyo");
  const inventada = await herramienta(c, "crear_registro", { coleccion: "00000000-0000-7000-8000-000000000001", datos: { concepto: "x" }, motivo: "m" });
  assert.equal(inventada.json.error, r.json.error);
  const col = (await ana("nucleo.listar_areas")).areas.find((a: any) => a.area === ids.casa).colecciones.find((c: any) => c.clave === "super").coleccion;
  const sin = await herramienta(c, "crear_registro", { coleccion: col, datos: { cosa: "x" }, motivo: "m" });
  assert.deepEqual([sin.error, sin.json.error], [true, "sin_permiso"]);
  assert.equal((await conLlave(k.token, "nucleo.crear_registro", { coleccion: col, datos: { cosa: "x" }, motivo: "m" })).status, 403);
  assert.equal((await herramienta(c, "leer_registros", { coleccion: col })).error, false);
  assert.equal(await libroDe(ids.casa), antes);
  await c.close();
});

test("3. con datos añade registros pero no define, aunque Ana sea la dueña", async () => {
  const k = await nuevaLlave("de-datos", "datos");
  const col = (await ana("nucleo.listar_areas")).areas.find((a: any) => a.area === ids.casa).colecciones.find((c: any) => c.clave === "super").coleccion;
  const r = await conLlave(k.token, "nucleo.crear_registro", { coleccion: col, datos: { cosa: "sal" }, motivo: "m" });
  assert.equal(r.status, 200);
  const def = await conLlave(k.token, "nucleo.crear_coleccion", { area: ids.casa, clave: "otra", nombre: "Otra", campos: { a: { tipo: "texto" } }, motivo: "m" });
  assert.equal(def.status, 403);
  assert.equal(def.json.error, "sin_permiso");
});

test("4. una llave revocada o caducada deja de servir en la siguiente petición", async () => {
  const k = await nuevaLlave("efimera", "leer");
  const c = await cliente(k.token);
  assert.equal((await herramienta(c, "quien_soy")).error, false);
  assert.equal((await ana("nucleo.revocar_llave", { llave: k.llave })).llave, k.llave);
  await assert.rejects(herramienta(c, "quien_soy"));
  const r = await conLlave(k.token, "nucleo.quien_soy");
  assert.deepEqual([r.status, r.json.error], [401, "sin_sesion"]);
  assert.equal((await pedir("/mcp", { body: {}, headers: { authorization: `Bearer ${k.token}` } })).status, 401);

  const otra = await nuevaLlave("caduca", "leer");
  const admin = await base.admin();
  try {
    await admin.query("update agent_keys set expires_at = now() - interval '1 minute' where id = $1", [otra.llave]);
  } finally {
    await admin.end();
  }
  assert.equal((await conLlave(otra.token, "nucleo.quien_soy")).status, 401);
  assert.equal((await conLlave("nodo_" + "z".repeat(40), "nucleo.quien_soy")).status, 401);
  assert.equal((await conLlave("basura", "nucleo.quien_soy")).status, 401);
});

test("5. una llave de Casa no ve Finanzas, ni por SQL directo", async () => {
  const k = await nuevaLlave("solo-casa", "definicion");
  const r = await conLlave(k.token, "nucleo.leer_registros", { coleccion: ids.privada });
  assert.deepEqual([r.status, r.json.error], [404, "no_existe"]);
  assert.deepEqual((await conLlave(k.token, "nucleo.listar_areas")).json.areas.map((a: any) => a.nombre), ["Casa"]);
  const filas = await withActor(appDb, { userId: sesion.ana.userId, keyId: k.llave }, async (tx) => ({
    registros: (await tx.query("select count(*) as n from records where area_id = $1", [ids.finanzas])).rows[0].n,
    areas: (await tx.query("select count(*) as n from areas where id = $1", [ids.finanzas])).rows[0].n,
  }));
  assert.deepEqual(filas, { registros: "0", areas: "0" });
});

test("6. una llave nunca supera a la persona, y si la persona pierde el área la llave la pierde", async () => {
  const mas = await persona("beto", "beto", "nucleo.crear_llave", { nombre: "de-mas", areas: [{ area: ids.casa, nivel: "datos" }] });
  assert.equal(mas.error, "sin_permiso");
  const k = await nuevaLlave("lee-casa", "leer", "beto");
  assert.equal((await conLlave(k.token, "nucleo.listar_areas")).json.areas.length, 1);
  const beto = (await ana("nucleo.listar_miembros", { espacio: ids.casaWs })).miembros.find((m: any) => m.nombre_de_usuario === "beto");
  await ana("nucleo.cambiar_permiso", { espacio: ids.casaWs, usuario: beto.usuario, areas: [{ area: ids.casa, nivel: null }], motivo: "ya no" });
  assert.equal((await conLlave(k.token, "nucleo.listar_areas")).json.areas.length, 0);
});

test("7. con una llave de definicion no se administra nada", async () => {
  const k = await nuevaLlave("sin-admin", "definicion");
  const c = await cliente(k.token);
  const nombres = (await c.listTools()).tools.map((t) => t.name);
  for (const oculta of ["invitar", "cambiar_permiso", "crear_llave", "archivar_area", "crear_area", "quitar_miembro"]) assert.ok(!nombres.includes(oculta), oculta);
  await c.close();
  for (const [accion, cuerpo] of [["nucleo.invitar", { espacio: ids.casaWs, rol: "administrador", motivo: "m" }], ["nucleo.cambiar_permiso", { espacio: ids.casaWs, usuario: sesion.beto.userId, rol: "administrador", motivo: "m" }], ["nucleo.crear_llave", { nombre: "hija", areas: [{ area: ids.casa, nivel: "leer" }] }], ["nucleo.archivar_area", { area: ids.casa, version: 1, motivo: "m" }]] as const) {
    const r = await conLlave(k.token, accion, cuerpo);
    assert.deepEqual([r.status, r.json.error], [403, "sin_permiso"], accion);
  }
});

test("9. una llave no escribe reglas; una propuesta sí", async () => {
  const k = await nuevaLlave("notas", "definicion");
  const c = await cliente(k.token);
  const notas = await herramienta(c, "leer_notas");
  const casa = notas.json.areas.find((a: any) => a.area === ids.casa);
  const regla = await herramienta(c, "crear_registro", { coleccion: casa.coleccion, datos: { clase: "regla", texto: "x" }, motivo: "m" });
  assert.deepEqual([regla.error, regla.json.error], [true, "sin_permiso"]);
  assert.equal((await conLlave(k.token, "nucleo.crear_registro", { coleccion: casa.coleccion, datos: { clase: "regla", texto: "x" }, motivo: "m" })).status, 403);
  const propuesta = await herramienta(c, "crear_registro", { coleccion: casa.coleccion, datos: { clase: "propuesta", texto: "comprar los sábados" }, motivo: "creo que conviene" });
  assert.equal(propuesta.error, false, JSON.stringify(propuesta.json));
  // una regla de la persona no se toca, y la guía manda leer las notas primero
  const mia = await ana("nucleo.crear_registro", { coleccion: casa.coleccion, datos: { clase: "regla", texto: "de Ana" }, motivo: "m" });
  const cambio = await herramienta(c, "cambiar_registro", { coleccion: casa.coleccion, registro: mia.registro, campos: { texto: "otra" }, version: mia.version, motivo: "m" });
  assert.equal(cambio.json.error, "sin_permiso");
  const guia = await herramienta(c, "guia");
  assert.match(guia.json.instrucciones, /leer_notas/);
  assert.ok(guia.json.temas.includes("notas"));
  await c.close();
});

test("11. la llamada 121 en un minuto da limite, por llave", async () => {
  const limitada = createApp({ pool: appDb, auth, registry, origin: ORIGEN });
  const k = await nuevaLlave("rapida", "leer");
  const otra = await nuevaLlave("tranquila", "leer");
  for (let i = 0; i < 120; i++) assert.equal((await conLlave(k.token, "nucleo.quien_soy", {}, limitada)).status, 200, `llamada ${i + 1}`);
  const r = await conLlave(k.token, "nucleo.quien_soy", {}, limitada);
  assert.deepEqual([r.status, r.json.error], [429, "limite"]);
  assert.equal((await conLlave(otra.token, "nucleo.quien_soy", {}, limitada)).status, 200, "otra llave no se ve afectada");
  const c = await cliente(k.token, limitada);
  assert.equal((await herramienta(c, "quien_soy")).json.error, "limite");
  await c.close();
});

test("el tope por acción: crear_registros admite pocas llamadas por minuto", async () => {
  const limitada = createApp({ pool: appDb, auth, registry, origin: ORIGEN });
  const k = await nuevaLlave("carga", "datos");
  const col = (await ana("nucleo.listar_areas")).areas.find((a: any) => a.area === ids.casa).colecciones.find((c: any) => c.clave === "super").coleccion;
  const estados: number[] = [];
  for (let i = 0; i < 21; i++) estados.push((await conLlave(k.token, "nucleo.crear_registros", { coleccion: col, registros: [{ datos: { cosa: `x${i}` } }], motivo: "m" }, limitada)).status);
  assert.deepEqual([estados.slice(0, 20).every((s) => s === 200), estados[20]], [true, 429]);
});

test("/mcp no acepta la cookie de sesión, ni un origen ajeno, ni llaves malas en exceso", async () => {
  const sinLlave = await pedir("/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" }, cookie: sesion.ana.cookie });
  assert.equal(sinLlave.status, 401);
  assert.match(sinLlave.headers.get("www-authenticate") ?? "", /Bearer/);
  const k = await nuevaLlave("origen", "leer");
  const ajeno = await pedir("/mcp", { body: {}, headers: { authorization: `Bearer ${k.token}`, origin: "https://malo.example" } });
  assert.equal(ajeno.status, 403);
  const limitada = createApp({ pool: appDb, auth, registry, origin: ORIGEN, ipHeader: "x-ip" });
  const estados: number[] = [];
  for (let i = 0; i < 22; i++) estados.push((await pedir("/mcp", { app: limitada, body: {}, headers: { authorization: "Bearer nodo_" + "q".repeat(40), "x-ip": "9.9.9.9" } })).status);
  assert.deepEqual([estados[0], estados[20], estados[21]], [401, 429, 429]);
  assert.equal((await pedir("/mcp", { app: limitada, body: {}, headers: { authorization: `Bearer ${k.token}`, "x-ip": "1.1.1.1" } })).status !== 429, true, "otra IP no se ve afectada");
});
