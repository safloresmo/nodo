import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesCasa } from "@nodo/casa";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";
import { type Renglon, conVoz, contarElDia } from "../src/voz.ts";

// «Anota en Nodo» y «Mi día en Nodo»: lo dictado entra por una llave, escribe solo lo que la llave alcanza y responde con una frase para leer.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let cookie = "";
const areas = { finanzas: "", casa: "", proyectos: "" };
let colecciones: Record<string, string> = {};
const llaves: Record<string, string> = {};

async function pedir(path: string, o: { body?: unknown; crudo?: string; cookie?: string; token?: string } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), origin: ORIGEN, [INVITATION_HEADER]: INVITACION },
    body: o.crudo ?? JSON.stringify(o.body ?? {}),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const ana = async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie })).json;
const voz = (token: string, frase: string, extra: object = {}) => pedir("/api/v1/acciones/nucleo.dictar", { body: { frase, ...extra }, token });
const cuantos = async (clave: string, area: string) => {
  const admin = await base.admin();
  try {
    return Number((await admin.query("select count(*) as n from records r join collections c on c.id = r.collection_id where c.area_id = $1 and c.key = $2 and not r.archived", [area, clave])).rows[0].n);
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
  app = createApp({ pool: appDb, auth, registry: createRegistry(conVoz([...acciones, ...accionesFinanzas, ...accionesCasa, ...accionesProyectos])), origin: ORIGEN, maxPerMinute: 100000 });
  const r = await pedir("/api/auth/sign-up/email", { body: { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba", name: "Ana", username: "ana" } });
  assert.equal(r.status, 200);
  cookie = r.cookie;
  const espacio = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  const f = await ana("finanzas.crear_finanzas", { espacio, motivo: "prueba" });
  areas.finanzas = f.area;
  colecciones = f.colecciones;
  await ana("nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nu", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  areas.casa = (await ana("casa.crear_casa", { espacio, motivo: "prueba" })).area;
  areas.proyectos = (await ana("proyectos.crear_proyectos", { espacio, motivo: "prueba" })).area;
  await ana("proyectos.nuevo_proyecto", { area: areas.proyectos, nombre: "Huerto", motivo: "prueba" });
  const llave = async (nombre: string, a: { area: string; nivel: string }[]) => (llaves[nombre] = (await ana("nucleo.crear_llave", { nombre, areas: a })).token);
  await llave("todo", [{ area: areas.finanzas, nivel: "datos" }, { area: areas.casa, nivel: "datos" }, { area: areas.proyectos, nivel: "datos" }]);
  await llave("lee", [{ area: areas.finanzas, nivel: "leer" }, { area: areas.casa, nivel: "leer" }]);
  await llave("solo_casa", [{ area: areas.casa, nivel: "datos" }, { area: areas.finanzas, nivel: "leer" }]);
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("un gasto dictado cae en «Por confirmar», no en movimientos, y la misma frase no se duplica", async () => {
  const r = await voz(llaves.todo!, "Gasté ochenta pesos en tacos con Nu.");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.hecho, true);
  assert.equal(r.json.que, "gasto");
  assert.match(r.json.decir, /80 pesos en tacos/);
  assert.equal(await cuantos("por_confirmar", areas.finanzas), 1);
  assert.equal(await cuantos("movimientos", areas.finanzas), 0);
  const otra = await voz(llaves.todo!, "Gasté ochenta pesos en tacos con Nu.");
  assert.equal(otra.json.hecho, false);
  assert.match(otra.json.decir, /Ya lo tenía/);
  assert.equal(await cuantos("por_confirmar", areas.finanzas), 1);
});

test("si duda, no escribe nada y pregunta", async () => {
  for (const frase of ["gasté en tacos", "Gasté mil y medio en la cena", "hola qué tal", "gasté 80"]) {
    const r = await voz(llaves.todo!, frase);
    assert.equal(r.json.hecho, false, frase);
    assert.ok(r.json.decir.length > 10, frase);
  }
  assert.equal(await cuantos("por_confirmar", areas.finanzas), 1);
  const ingreso = await voz(llaves.todo!, "me pagaron 5000 de nómina");
  assert.equal(ingreso.json.que, "ingreso");
  assert.equal(ingreso.json.hecho, false);
});

test("el súper junta varias cosas en un lote que se deshace entero", async () => {
  const r = await voz(llaves.todo!, "Agrega leche y dos kilos de tortilla al súper.");
  assert.equal(r.json.hecho, true, JSON.stringify(r.json));
  assert.match(r.json.decir, /leche y tortilla al súper/);
  assert.equal(await cuantos("super", areas.casa), 2);
  const otra = await voz(llaves.todo!, "agrega leche al súper");
  assert.equal(otra.json.hecho, false);
  assert.match(otra.json.decir, /ya estaba leche/i);
  const deshecho = await pedir("/api/v1/acciones/nucleo.deshacer_carga", { body: { lote: r.json.lote, motivo: "prueba" }, token: llaves.todo! });
  assert.equal(deshecho.json.deshechos, 2, JSON.stringify(deshecho.json));
  assert.equal(await cuantos("super", areas.casa), 0);
});

test("una tarea va al único proyecto, con su fecha", async () => {
  const hoy = (await pedir("/api/v1/acciones/nucleo.hoy", { token: llaves.todo! })).json.fecha as string;
  const manana = new Date(Date.parse(`${hoy}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const r = await voz(llaves.todo!, "Recuérdame pagar el agua mañana.");
  assert.equal(r.json.hecho, true, JSON.stringify(r.json));
  assert.match(r.json.decir, /pagar el agua, para mañana/);
  const admin = await base.admin();
  try {
    const t = (await admin.query("select r.data from records r join collections c on c.id = r.collection_id where c.area_id = $1 and c.key = 'tareas' and not r.archived", [areas.proyectos])).rows;
    assert.equal(t.length, 1);
    assert.equal(t[0].data.tarea, "Pagar el agua");
    assert.equal(t[0].data.vence, manana);
  } finally {
    await admin.end();
  }
});

test("la llave solo escribe donde tiene nivel de datos", async () => {
  const lee = await voz(llaves.lee!, "agrega pan al súper");
  assert.equal(lee.status, 403);
  assert.match(lee.json.decir, /no tiene permiso/);
  const antes = await cuantos("por_confirmar", areas.finanzas);
  const gasto = await voz(llaves.solo_casa!, "gasté 50 en café");
  assert.equal(gasto.status, 200);
  assert.equal(gasto.json.hecho, false);
  assert.match(gasto.json.decir, /no llega a Finanzas/);
  assert.equal(await cuantos("por_confirmar", areas.finanzas), antes);
  const tarea = await voz(llaves.solo_casa!, "tarea comprar foco");
  assert.match(tarea.json.decir, /no llega a Proyectos/);
  const sup = await voz(llaves.solo_casa!, "me falta jabón");
  assert.equal(sup.json.hecho, true);
});

test("el ensayo corre todo y no guarda nada", async () => {
  const antes = await cuantos("super", areas.casa);
  const r = await voz(llaves.todo!, "agrega arroz al súper", { prueba: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.prueba, true);
  assert.equal(await cuantos("super", areas.casa), antes);
});

test("los errores también traen «decir» en llano, sin lo técnico", async () => {
  const sinLlave = await pedir("/api/v1/acciones/nucleo.dictar", { body: { frase: "hola" } });
  assert.equal(sinLlave.status, 401);
  assert.match(sinLlave.json.decir, /llave/);
  const malo = await pedir("/api/v1/acciones/nucleo.dictar", { crudo: "{no es json", token: llaves.todo! });
  assert.equal(malo.status, 400);
  assert.match(malo.json.decir, /No entendí lo que mandó el atajo/);
  const sinFrase = await pedir("/api/v1/acciones/nucleo.dictar", { body: {}, token: llaves.todo! });
  assert.equal(sinFrase.status, 400);
  assert.ok(sinFrase.json.decir && !/zod|undefined|\{/.test(sinFrase.json.decir));
  const enorme = await pedir("/api/v1/acciones/nucleo.mi_dia_en_voz", { crudo: JSON.stringify({ x: "a".repeat(1_100_000) }), token: llaves.todo! });
  assert.equal(enorme.status, 413);
  assert.match(enorme.json.decir, /No entendí/);
  const otra = await pedir("/api/v1/acciones/nucleo.quien_soy", { token: "nodo_mala" });
  assert.equal(otra.json.decir, undefined);
});

test("mi día en voz: sin montos por omisión, con ellos si se pide", async () => {
  const hoy = (await pedir("/api/v1/acciones/nucleo.hoy", { token: llaves.todo! })).json.fecha as string;
  const cuenta = await ana("nucleo.crear_registro", { coleccion: colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await ana("nucleo.crear_registro", { coleccion: colecciones.recurrentes, datos: { nombre: "Pagar la luz", monto: "540.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: hoy, cuenta: cuenta.registro, estado: "activo" }, unidad: "pesos", motivo: "cargo" });
  const normal = await pedir("/api/v1/acciones/nucleo.mi_dia_en_voz", { body: {}, token: llaves.todo! });
  assert.equal(normal.status, 200, JSON.stringify(normal.json));
  assert.match(normal.json.decir, /pagar la luz/);
  assert.doesNotMatch(normal.json.decir, /540|\$/);
  const detalle = await pedir("/api/v1/acciones/nucleo.mi_dia_en_voz", { body: { detalle: true }, token: llaves.todo! });
  assert.match(detalle.json.decir, /540/);
  const sinAreas = await pedir("/api/v1/acciones/nucleo.mi_dia_en_voz", { body: {}, token: llaves.lee! });
  assert.doesNotMatch(sinAreas.json.decir, /540/);
});

const r = (texto: string, extra: Partial<Renglon> = {}): Renglon => ({ modulo: "casa", tipo: "casa_turno", texto, fecha: "2026-12-23", urgencia: "hoy", ...extra });

test("la frase del día: privada por omisión, con tope de cosas y sin pendientes", () => {
  assert.equal(contarElDia("2026-12-23", [], false).decir, "Hoy no tienes pendientes.");
  const salud = [r("Metformina, con el desayuno", { modulo: "salud", tipo: "toma" }), r("Losartán, en la noche", { modulo: "salud", tipo: "toma" }), r("Cita con el cardiólogo", { modulo: "salud", tipo: "cita" })];
  const dia = contarElDia("2026-12-23", [...salud, r("Pasaporte para París", { modulo: "viajes", tipo: "viajes_documento" }), r("INE por vencer", { modulo: "documentos", tipo: "documento" })], false).decir;
  assert.match(dia, /dos medicinas/);
  assert.match(dia, /dos documentos por vencer/);
  assert.doesNotMatch(dia, /Metformina|Losartán|cardiólogo|Pasaporte|INE|París/);
  assert.match(contarElDia("2026-12-23", salud, true).decir, /metformina/);
  const cobro = r("Cobraste $5,000.00: aparta $500.00", { modulo: "finanzas", tipo: "aparta" });
  assert.doesNotMatch(contarElDia("2026-12-23", [cobro], false).decir, /5,000|\$/);
  assert.match(contarElDia("2026-12-23", [r("Pago de Nu", { modulo: "finanzas", tipo: "vence", monto: "$1,200.00" })], false).decir, /^Hoy tienes una cosa: pago de Nu\.$/);
  const muchas = Array.from({ length: 8 }, (_, i) => r(`Tarea ${i + 1}`));
  const tope = contarElDia("2026-12-23", [...muchas, r("Llamar a Rosa", { fecha: "2026-12-24" })], false);
  assert.equal(tope.cosas, 5);
  assert.match(tope.decir, /Hoy tienes cinco cosas/);
  assert.match(tope.decir, /Y 4 más en Nodo\.$/);
  assert.match(contarElDia("2026-12-23", [r("Llamar a Rosa", { fecha: "2026-12-24" }), r("Cosa lejana", { fecha: "2026-12-30" }), r("Aviso", { urgencia: "info" })], false).decir, /^Hoy no tienes pendientes\. Mañana: llamar a Rosa\.$/);
  assert.match(contarElDia("2026-12-23", [r("Sacar la basura"), r("Cita", { modulo: "salud", tipo: "cita", hora: "14:00" })], false).decir, /sacar la basura y algo de tu salud/);
});
