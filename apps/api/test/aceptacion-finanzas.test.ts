import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { type Auth, INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// Finanzas por la API levantada: el Atajo con su llave por REST y un agente por MCP.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let auth: Auth;
let app: Hono;
let cookie = "";
let area = "";
let atajo = "";

async function pedir(path: string, o: { body?: unknown; cookie?: string; token?: string } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), origin: ORIGEN, [INVITATION_HEADER]: INVITACION },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const json: any = await res.json().catch(() => null);
  return { status: res.status, json, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const ana = async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie })).json;
const conLlave = (accion: string, body: unknown) => pedir(`/api/v1/acciones/${accion}`, { body, token: atajo });

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry: createRegistry([...acciones, ...accionesFinanzas]), origin: ORIGEN, maxPerMinute: 1000 });
  const r = await pedir("/api/auth/sign-up/email", { body: { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba", name: "Ana", username: "ana" } });
  assert.equal(r.status, 200);
  cookie = r.cookie;
  const espacio = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  const hecha = await ana("finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  area = hecha.area;
  for (const datos of [{ nombre: "Nómina", clase: "corriente", moneda: "MXN" }, { nombre: "Azul", clase: "credito", moneda: "MXN", terminaciones: ["4242"], dia_corte: 5, dia_pago: 25 }]) {
    const c = await ana("nucleo.crear_registro", { coleccion: hecha.colecciones.cuentas, datos, motivo: "cuenta" });
    assert.ok(c.registro, JSON.stringify(c));
  }
  await ana("finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "10000.00", motivo: "arranque" });
  await ana("nucleo.crear_registro", { coleccion: hecha.colecciones.categorias, datos: { nombre: "Comida" }, motivo: "categoría" });
  atajo = (await ana("nucleo.crear_llave", { nombre: "atajo", areas: [{ area, nivel: "datos" }] })).token;
  assert.ok(atajo);
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("el Atajo registra un aviso con su llave; la persona lo acomoda y lo deshace desde la web", async () => {
  const aviso = await conLlave("finanzas.registrar_pago", { area, comercio: "OXXO", monto: "45.00", terminacion: "4242", motivo: "aviso del teléfono" });
  assert.equal(aviso.status, 200, JSON.stringify(aviso.json));
  assert.equal(aviso.json.cuenta_sugerida, "Azul");
  const otra = await conLlave("finanzas.registrar_pago", { area, comercio: "OXXO", monto: "45.00", terminacion: "4242", motivo: "reintento" });
  assert.equal(otra.json.repetido, true);
  const hecho = await ana("finanzas.acomodar_pago", { area, pago: aviso.json.pago, version: aviso.json.version, categoria: "Comida", motivo: "acomodo el aviso" });
  assert.equal(hecho.saldo, "-45.00");
  const des = await ana("finanzas.deshacer_operacion", { movimiento: hecho.movimiento, motivo: "no era mío" });
  assert.deepEqual(des.saldos.map((s: any) => s.saldo), ["0.00"]);
  // la llave no administra ni cuadra saldos
  assert.equal((await conLlave("finanzas.ajustar_saldo", { area, cuenta: "Nómina", saldo_real: "1.00", motivo: "m" })).status, 403);
  assert.equal((await conLlave("finanzas.crear_finanzas", { espacio: area, motivo: "m" })).status, 403);
});

test("un agente por MCP: ve las herramientas de dinero, no las de cuadrar, y confirma lo grande con el código", async () => {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGEN}/mcp`), {
    fetch: async (url, init) => app.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${atajo}` } })),
  });
  const cliente = new Client({ name: "prueba", version: "1" });
  await cliente.connect(transport);
  const nombres = (await cliente.listTools()).tools.map((t) => t.name);
  for (const n of ["registrar_movimiento", "registrar_traspaso", "pagar_tarjeta", "registrar_compra_a_meses", "deshacer_operacion", "resumen", "validar"]) assert.ok(nombres.includes(n), n);
  for (const n of ["ajustar_saldo", "importar_de_yo", "crear_finanzas"]) assert.ok(!nombres.includes(n), n);
  const llamar = async (name: string, args: object) => {
    const r = (await cliente.callTool({ name, arguments: args as Record<string, unknown> })) as { isError?: boolean; content: { text: string }[] };
    return { error: Boolean(r.isError), json: JSON.parse(r.content[0]!.text) };
  };
  const grande = { area, cuenta: "Nómina", monto: "6000.00", concepto: "Anticipo", motivo: "un gasto grande" };
  const pide = await llamar("registrar_movimiento", grande);
  assert.equal(pide.error, true);
  assert.equal(pide.json.error, "invalido");
  assert.ok(pide.json.detalle.solicitud);
  assert.equal(pide.json.detalle.confirmacion, undefined, "el agente no recibe un código que le sirva");
  const ensayo = await llamar("registrar_movimiento", { ...grande, prueba: true });
  assert.equal(ensayo.json.saldo, "4000.00");
  assert.equal(ensayo.json.prueba, true);
  assert.equal((await llamar("resumen", { area, campos: ["por_moneda"] })).json.por_moneda.MXN.disponible, "10000.00");
  // sin la aprobación de una persona no pasa, aunque repita la llamada con el código por delante
  assert.equal((await llamar("registrar_movimiento", { ...grande, confirmacion: pide.json.detalle.solicitud })).error, true);
  // el agente no ve ni puede llamar la acción de aprobar
  assert.ok(!nombres.includes("aprobar_operacion"));
  assert.equal((await llamar("aprobar_operacion", { solicitud: pide.json.detalle.solicitud, aprobar: true })).json.error, "sin_permiso");
  // la persona, con su sesión, la aprueba desde la web
  const aprobada = await ana("nucleo.aprobar_operacion", { solicitud: pide.json.detalle.solicitud, aprobar: true });
  assert.equal(aprobada.aprobada, true, JSON.stringify(aprobada));
  const hecho = await llamar("registrar_movimiento", grande);
  assert.equal(hecho.json.saldo, "4000.00");
  assert.equal((await llamar("guia", { tema: "finanzas" })).json.tema, "finanzas");
  await cliente.close();
});

test("el iPhone puede mandar solo la llave: el área sale de ella, sin comercio queda «Pago con tarjeta» y la cabecera perdona cómo se pegó", async () => {
  const mandar = (authorization: string, body: object) => app.request(`${ORIGEN}/api/v1/acciones/finanzas.registrar_pago`, { method: "POST", headers: { "content-type": "application/json", authorization }, body: JSON.stringify({ motivo: "Apple Pay", ...body }) });
  for (const [i, cabecera] of [`Bearer ${atajo}`, atajo, `Bearer${atajo}`, `Bearer Bearer ${atajo}`].entries()) {
    const r = await mandar(cabecera, { comercio: "", monto: `$${20 + i}.50`, tarjeta: "Azul" });
    const json: any = await r.json();
    assert.equal(r.status, 200, `${i}: ${JSON.stringify(json)}`);
    assert.equal(json.cuenta_sugerida, "Azul");
    const guardado = (await ana("nucleo.leer_registros", { registro: json.pago })).registros?.[0];
    if (guardado) assert.equal(guardado.datos.concepto, "Pago con tarjeta");
  }
  assert.equal((await mandar("Bearer nodo_no_existe", { monto: "$5.00" })).status, 401);
  assert.equal((await mandar(`Basic ${atajo}`, { monto: "$5.00" })).status, 401);
  assert.equal((await mandar(`Bearer ${atajo}`, { comercio: "", monto: "" })).status, 400, "sin monto no se anota nada");

  // con dos áreas de Finanzas a la vista hay que decir cuál
  const espacio = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  const otra = (await ana("finanzas.crear_finanzas", { espacio, nombre: "Finanzas 2", motivo: "otra" })).area;
  const doble = (await ana("nucleo.crear_llave", { nombre: "dos áreas", areas: [{ area, nivel: "datos" }, { area: otra, nivel: "datos" }] })).token;
  const r = await mandar(`Bearer ${doble}`, { comercio: "X", monto: "$5.00", tarjeta: "Azul" });
  assert.equal(r.status, 400);
  assert.match(((await r.json()) as any).mensaje, /más de un área/);
  assert.equal((await mandar(`Bearer ${atajo}`, { comercio: "Y", monto: "$6.00", tarjeta: "Azul" })).status, 200, "la llave de una sola sigue igual");
});
