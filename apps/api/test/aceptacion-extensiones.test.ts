import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, COLECCIONES_DE_GUIA, DEFINICION_DE_EJEMPLO } from "@nodo/nucleo";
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
const ids = {} as Record<"personal" | "casaWs" | "coche" | "finanzas", string>;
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
const nuevaLlave = async (nombre: string, nivel: string, extra: object = {}) => {
  const r = await persona("ana", "ana", "nucleo.crear_llave", { nombre, areas: [{ area: ids.coche, nivel }], ...extra });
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
  ids.personal = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  // un área en blanco, como la que sale de la plantilla «En blanco»
  ids.coche = (await ana("nucleo.crear_area_desde_plantilla", { espacio: ids.personal, plantilla: "blanco", nombre: "Coche", motivo: "m" })).area;
  ids.finanzas = (await ana("nucleo.crear_area", { espacio: ids.personal, nombre: "Finanzas personal", motivo: "m" })).area;
  ids.casaWs = (await ana("nucleo.crear_espacio", { nombre: "Casa" })).espacio;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("el control de mantenimiento del coche, armado por un agente con una llave de definicion en un área en blanco", async () => {
  const mecanico = await nuevaLlave("mecanico", "definicion");
  const c = await cliente(mecanico.token);
  const guia = await herramienta(c, "guia", { tema: "armar" });
  assert.match(guia.json.texto, /ENSAYA/);
  const lista = (await c.listTools()).tools.map((t) => t.name);
  for (const nombre of ["ampliar_area", "armar_area", "exportar_area", "archivar_tablero", "listar_colecciones"]) assert.ok(lista.includes(nombre), nombre);

  // tres fallos a propósito: llegan los tres juntos, cada uno con su arreglo, y no se escribe nada
  const mala = {
    colecciones: { vehiculos: COLECCIONES_DE_GUIA.vehiculos, servicios: { campos: { vehiculo: { tipo: "relacion", coleccion: "coche" }, fecha: { tipo: "fecha" } } } },
    tableros: [{ nombre: "Inicio", bloques: [{ id: "a", tipo: "cifra", opciones: { coleccion: "servicios", operacion: "suma", campo: "gasto" } }, { id: "b", tipo: "pastel", opciones: {} }] }],
  };
  const antes = await libroDe(ids.coche);
  const fallo = await herramienta(c, "ampliar_area", { area: ids.coche, definicion: mala, motivo: "ensayo", prueba: true });
  assert.equal(fallo.error, true);
  assert.equal(fallo.json.error, "invalido");
  assert.equal(fallo.json.detalle.errores.length, 3);
  for (const e of fallo.json.detalle.errores) assert.ok(e.donde && e.mensaje && e.arreglo);
  assert.equal(await libroDe(ids.coche), antes);

  // el ensayo bueno pasa y sigue sin escribir; la misma llamada sin «prueba» lo arma todo de una pasada
  const ensayo = await herramienta(c, "ampliar_area", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO, motivo: "ensayo", prueba: true });
  assert.equal(ensayo.json.prueba, true);
  assert.equal(await libroDe(ids.coche), antes);
  const armado = await herramienta(c, "ampliar_area", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO, motivo: "armo el control del coche" });
  assert.equal(armado.error, false, JSON.stringify(armado.json));
  assert.deepEqual(Object.keys(armado.json.colecciones), ["vehiculos", "servicios"]);

  // con datos, el tablero pinta sus tres gráficas y su calendario
  const coche = await herramienta(c, "crear_registro", { coleccion: armado.json.colecciones.vehiculos, datos: { nombre: "Mi coche" }, motivo: "alta" });
  const hoy = new Date().toISOString().slice(0, 10);
  await herramienta(c, "crear_registros", { coleccion: armado.json.colecciones.servicios, registros: [{ datos: { vehiculo: coche.json.registro, fecha: hoy, tipo: "Aceite", costo: 85000, proximo: hoy } }], motivo: "servicio", unidad: "centavos" });
  const tablero = armado.json.tableros[0].tablero;
  const vista = await herramienta(c, "ver_tablero", { tablero });
  assert.deepEqual(Object.values(vista.json.datos).map((d: any) => d.estado), ["ok", "ok", "ok", "ok", "ok"]);
  assert.deepEqual(vista.json.definicion.bloques.map((b: { tipo: string }) => b.tipo), ["cifra", "composicion", "barras", "linea", "calendario"]);
  // la vista previa de un tablero sin guardar, con los mismos datos
  const previa = await herramienta(c, "ver_tablero", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO.tableros[0] });
  assert.equal(previa.json.datos.gastado.valor, vista.json.datos.gastado.valor);

  // deshace el tablero: queda archivado, con su renglón, y no se pierde nada
  const libro = await herramienta(c, "ver_libro", { objetivo: tablero });
  const alta = libro.json.renglones.find((r: { accion: string }) => r.accion === "create");
  const deshecho = await herramienta(c, "deshacer", { renglon: alta.renglon, motivo: "prefiero otro" });
  assert.equal(deshecho.error, false, JSON.stringify(deshecho.json));
  assert.equal(deshecho.json.archivado, true);
  assert.equal((await herramienta(c, "listar_tableros", { area: ids.coche })).json.tableros.length, 0);
  assert.equal((await herramienta(c, "listar_tableros", { area: ids.coche, archivados: true })).json.tableros.length, 1);
  await c.close();

  // la persona guarda el área como plantilla y la instala en otro espacio: mismas colecciones y tablero, ni un registro
  const plantilla = await ana("nucleo.exportar_area", { area: ids.coche });
  assert.deepEqual(Object.keys(plantilla.definicion.colecciones), ["vehiculos", "servicios"]);
  assert.equal(plantilla.registros, 0);
  const instalada = await ana("nucleo.armar_area", { espacio: ids.casaWs, nombre: "Coche de la casa", definicion: plantilla.definicion, motivo: "instalo la plantilla" });
  assert.deepEqual(Object.keys(instalada.colecciones), ["vehiculos", "servicios"]);
  assert.equal(instalada.registros, 0);
});

test("abusos: sin el permiso no crea áreas; con él, no en un espacio ajeno ni más que su persona; una definición enorme se rechaza", async () => {
  const definicion = { colecciones: { vehiculos: COLECCIONES_DE_GUIA.vehiculos } };
  const entrada = (espacio: string) => ({ espacio, nombre: "Nueva", definicion, motivo: "armo" });
  const sin = await cliente((await nuevaLlave("sin-permiso", "definicion")).token);
  const antes = await libroDe(ids.coche);
  const r = await herramienta(sin, "armar_area", entrada(ids.personal));
  assert.deepEqual([r.error, r.json.error], [true, "sin_permiso"]);
  assert.equal(await libroDe(ids.coche), antes);
  await sin.close();

  const con = await cliente((await nuevaLlave("con-permiso", "definicion", { crear_areas: [ids.personal] })).token);
  // un espacio que no es de su persona no existe para ella
  const betoPersonal = (await persona("beto", "beto", "nucleo.listar_espacios", {})).espacios[0].espacio;
  assert.equal((await herramienta(con, "armar_area", entrada(betoPersonal))).json.error, "no_existe");
  // «Casa» es de Ana, pero la llave no tiene allí permiso ni áreas
  assert.equal((await herramienta(con, "armar_area", entrada(ids.casaWs))).json.error, "no_existe");
  // Beto no puede dar a su llave un permiso que no tiene sobre el espacio de Ana: la llave de nadie supera a su persona
  const hogar = (await ana("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Hogar", motivo: "m" })).area;
  const inv = await ana("nucleo.invitar", { espacio: ids.casaWs, rol: "miembro", areas: [{ area: hogar, nivel: "definicion" }], motivo: "Beto" });
  assert.ok((await persona("beto", "beto", "nucleo.aceptar_invitacion", { token: inv.token })).espacio);
  const intruso = await persona("beto", "beto", "nucleo.crear_llave", { nombre: "intruso", areas: [{ area: hogar, nivel: "definicion" }], crear_areas: [ids.casaWs] });
  assert.equal(intruso.error, "sin_permiso", JSON.stringify(intruso));
  // con el permiso, una definición enorme se rechaza con un error claro y nada se escribe
  const enorme = { colecciones: { x: { campos: { a: { tipo: "texto", etiqueta: "x".repeat(300_000) } } } } };
  const grande = await herramienta(con, "armar_area", { ...entrada(ids.personal), definicion: enorme });
  assert.equal(grande.json.error, "invalido");
  assert.match(grande.json.mensaje, /la definición pesa \d+ caracteres y el tope es 262144/);
  // y con el permiso sí crea el área, a nombre de Ana
  const hecha = await herramienta(con, "armar_area", entrada(ids.personal));
  assert.equal(hecha.error, false, JSON.stringify(hecha.json));
  assert.equal((await ana("nucleo.listar_areas")).areas.find((a: { area: string }) => a.area === hecha.json.area).nombre, "Nueva");
  await con.close();
});
