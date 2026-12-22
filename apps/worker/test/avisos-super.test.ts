import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { crearTrabajos, generarClavesVapid } from "../src/index.ts";
import { type Receptor, receptor, servicioFalso } from "./receptor.ts";

// El aviso de lo que otra persona agrega al súper, de punta a punta con Postgres real y un servicio de push de mentira.
// El trabajo «aviso_altas» lo programa la base al agregar (migración 0056); casi todas las pruebas lo adelantan para no esperar 5 minutos.

const registro = createRegistry([...acciones, ...accionesCasa]);
let base: Base;
let pool: Pool;
let espacio = "";
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
const AHORA = "2026-12-22T18:00:00Z";

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
let contador = 0;
/** Una casa de Ana, con Beto que escribe si `con` lo dice. */
async function casa(con: Actor[] = [beto]): Promise<string> {
  const { area } = await correr(ana, "casa.crear_casa", { espacio, nombre: `Casa ${++contador}`, motivo: "preparo la prueba" });
  for (const a of con) await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'write')", [espacio, a.userId, area]);
  return area;
}
async function anadir(actor: Actor, area: string, ...cosas: string[]) {
  for (const cosa of cosas) await correr(actor, "casa.anadir_al_super", { area, cosa, motivo: "falta" });
}
/** Cambia lo que programó la base por un trabajo ya vencido por persona, con la ventana que empezó hace un minuto. */
async function encolar(area: string, ...personas: Actor[]) {
  await sql("delete from jobs where kind = 'aviso_altas' and key like $1", [`altas:casa:${area}:%`]);
  const segundo = Math.floor(Date.now() / 1000) - 60;
  for (const p of personas) await sql("insert into jobs (kind, user_id, key, run_at) values ('aviso_altas', $1, $2, $3)", [p.userId, `altas:casa:${area}:${segundo}`, "2026-12-22T17:00:00Z"]);
}
async function sistema() {
  const servicio = servicioFalso();
  const cola = crearTrabajos({ pool, vapid: { ...(await generarClavesVapid()), asunto: "mailto:avisos@ejemplo.test" }, reloj: () => new Date(AHORA), fetch: servicio.fetch });
  return { servicio, procesar: () => cola.procesar() };
}
async function dispositivo(actor: Actor, nombre: string): Promise<Receptor> {
  const r = await receptor(`https://fcm.googleapis.com/push/${nombre}-${randomUUID()}`);
  await correr(actor, "nucleo.suscribir_avisos", { endpoint: r.endpoint, ...r.keys, etiqueta: nombre });
  return r;
}
const recibidos = (s: ReturnType<typeof servicioFalso>, r: Receptor) => Promise.all(s.a(r.endpoint).filter((l) => l.headers.Authorization).map((l) => r.descifrar(l.body)));

before(async () => {
  process.env.VAPID_PUBLICA = (await generarClavesVapid()).publica;
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]);
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("lo que agrega otra persona llega junto a quien comparte la casa, nunca a quien lo agregó, y no se repite", async () => {
  const area = await casa();
  const s = await sistema();
  const telAna = await dispositivo(ana, "ana");
  const telBeto = await dispositivo(beto, "beto");
  await anadir(beto, area, "leche", "pan", "huevo");
  await encolar(area, ana, beto);
  const corrida = await s.procesar();
  assert.deepEqual([corrida.hechos, corrida.fallidos], [2, 0]);

  const para = await recibidos(s.servicio, telAna);
  assert.equal(para.length, 1, "un solo aviso por casa, no uno por cosa");
  assert.equal(para[0].titulo, "Se agregaron 3 cosas al súper");
  assert.doesNotMatch(`${para[0].titulo} ${para[0].cuerpo}`, /leche|pan|huevo/i, "bloqueado no lleva nombres");
  assert.equal(para[0].detalle, "Se agregaron 3 cosas al súper: leche, pan y huevo");
  assert.deepEqual([para[0].ruta, para[0].persona], [`/a/${area}`, ana.userId]);
  assert.equal(s.servicio.a(telBeto.endpoint).length, 0, "quien lo agregó no recibe nada");

  // otra pasada, y el mismo trabajo pedido otra vez: no se repite
  await s.procesar();
  await sql("update jobs set state = 'pending', attempts = 0 where kind = 'aviso_altas' and user_id = $1", [ana.userId]);
  await s.procesar();
  assert.equal((await recibidos(s.servicio, telAna)).length, 1);
});

test("con los nombres activados, el cuerpo bloqueado los dice; más de tres se cuentan", async () => {
  const area = await casa();
  const s = await sistema();
  const telAna = await dispositivo(ana, "ana");
  await sql("insert into notification_settings (user_id, con_nombres) values ($1, true) on conflict (user_id) do update set con_nombres = true", [ana.userId]);
  await anadir(beto, area, "leche", "pan", "huevo", "café", "arroz");
  await encolar(area, ana);
  await s.procesar();
  const [aviso] = await recibidos(s.servicio, telAna);
  assert.equal(aviso.cuerpo, "leche, pan, huevo y 2 más");
  await sql("update notification_settings set con_nombres = false where user_id = $1", [ana.userId]);
});

test("lo comprado o quitado antes de avisar no cuenta, y si no queda nada no se avisa", async () => {
  const area = await casa();
  const s = await sistema();
  const telAna = await dispositivo(ana, "ana");
  await anadir(beto, area, "leche", "pan", "huevo");
  await correr(ana, "casa.marcar_comprado", { area, producto: "pan", motivo: "ya lo compré" });
  await sql("update records set archived = true where area_id = $1 and data->>'cosa' = 'huevo'", [area]);
  await encolar(area, ana);
  await s.procesar();
  const [aviso] = await recibidos(s.servicio, telAna);
  assert.equal(aviso.detalle, "Se agregó 1 cosa al súper: leche");

  await correr(ana, "casa.marcar_comprado", { area, producto: "leche", motivo: "ya la compré" });
  const otra = await casa();
  await anadir(beto, otra, "sal");
  await correr(ana, "casa.marcar_comprado", { area: otra, producto: "sal", motivo: "ya la compré" });
  await encolar(otra, ana);
  await s.procesar();
  assert.equal((await recibidos(s.servicio, telAna)).length, 1, "todo comprado: ningún aviso nuevo");
});

test("lo agregado con una llave cuenta como de su dueño", async () => {
  const area = await casa();
  const s = await sistema();
  const telBeto = await dispositivo(beto, "beto");
  const telAna = await dispositivo(ana, "ana");
  const llave: Actor = await withActor(pool, beto, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'llave de beto', 'llave', $2, 'nodo_xxxxx') returning id", [beto.userId, randomUUID()])).rows[0].id as string;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, espacio]);
    return { userId: beto.userId, keyId: k };
  });
  await anadir(llave, area, "queso");
  await encolar(area, ana, beto);
  await s.procesar();
  assert.equal(s.servicio.a(telBeto.endpoint).length, 0, "su dueño no recibe lo que su llave agregó");
  assert.equal((await recibidos(s.servicio, telAna)).length, 1);
});

test("área no compartida, persona sin acceso, tipo apagado, resumen apagado y antes de su hora: sin aviso", async () => {
  const s = await sistema();
  const telAna = await dispositivo(ana, "ana");
  const telCaro = await dispositivo(caro, "caro");

  const sola = await casa([]);
  await anadir(ana, sola, "jabón");
  await encolar(sola, ana);
  await s.procesar();
  assert.equal(s.servicio.a(telAna.endpoint).length, 0, "una casa de una sola persona: nadie más a quien avisar");

  const area = await casa();
  await anadir(beto, area, "agua");
  await encolar(area, caro);
  await s.procesar();
  assert.equal(s.servicio.a(telCaro.endpoint).length, 0, "sin acceso al área no ve ni sabe de ella");

  await encolar(area, ana);
  await sql("insert into notification_settings (user_id, apagados) values ($1, '{casa_super}') on conflict (user_id) do update set apagados = '{casa_super}'", [ana.userId]);
  await s.procesar();
  assert.equal(s.servicio.a(telAna.endpoint).length, 0, "apagado como un tipo más");

  const otra = await casa();
  await anadir(beto, otra, "sopa");
  await sql("update notification_settings set apagados = '{resumen}' where user_id = $1", [ana.userId]);
  await encolar(otra, ana);
  await s.procesar();
  assert.equal(s.servicio.a(telAna.endpoint).length, 0, "con el resumen apagado se apaga todo");

  const tarde = await casa();
  await anadir(beto, tarde, "atún");
  await sql("update notification_settings set apagados = '{}', hora = '20:00' where user_id = $1", [ana.userId]);
  await encolar(tarde, ana);
  await s.procesar();
  assert.equal(s.servicio.a(telAna.endpoint).length, 0, "a las 12:00 en México no se avisa a quien eligió las 20:00");
  await sql("update notification_settings set hora = '07:00' where user_id = $1", [ana.userId]);
  await sql("update jobs set state = 'pending', attempts = 0 where kind = 'aviso_altas' and user_id = $1 and key like $2", [ana.userId, `altas:casa:${tarde}:%`]);
  await s.procesar();
  assert.equal((await recibidos(s.servicio, telAna)).length, 1, "con su hora ya pasada sí llega, y solo lo de esa casa");
});

test("la base programa un solo trabajo por persona y ventana, a los 5 minutos, y solo a quien le toca", async () => {
  const area = await casa([beto, caro]);
  const trabajos = () => sql("select user_id, key, state, extract(epoch from run_at)::int as sale from jobs where kind = 'aviso_altas' and key like $1 order by key, user_id", [`altas:casa:${area}:%`]);
  for (const a of [ana, beto, caro]) await dispositivo(a, "tel");
  await anadir(beto, area, "leche", "pan");
  const primeros = await trabajos();
  assert.deepEqual(primeros.map((t) => t.user_id).sort(), [ana.userId, caro.userId].sort(), "a todas menos a quien lo agregó, una vez");
  for (const t of primeros) assert.equal(t.sale, Number(t.key.split(":")[3]) + 305);

  // la ventana ya pasó: lo nuevo abre otra
  await sql("update jobs set state = 'done', key = 'altas:casa:' || $1::text || ':' || (split_part(key, ':', 4)::bigint - 301) where kind = 'aviso_altas' and key like $2", [area, `altas:casa:${area}:%`]);
  await anadir(beto, area, "huevo");
  assert.equal((await trabajos()).filter((t) => t.state === "pending").length, 2);

  // sin acceso o sin dispositivo no se programa nada; algo ya comprado u otra colección tampoco
  await sql("delete from jobs where kind = 'aviso_altas'");
  await sql("delete from area_grants where area_id = $1 and user_id = $2", [area, caro.userId]);
  await sql("delete from push_subscriptions where user_id = $1", [ana.userId]);
  await anadir(beto, area, "café");
  assert.deepEqual(await trabajos(), []);
  await dispositivo(ana, "ana");
  const colecciones = await sql("select id, key from collections where area_id = $1", [area]);
  const de = (clave: string) => colecciones.find((c) => c.key === clave)!.id;
  await correr(beto, "nucleo.crear_registro", { coleccion: de("super"), datos: { cosa: "té", comprado: true }, motivo: "ya comprado" });
  await correr(beto, "nucleo.crear_registro", { coleccion: de("quehaceres"), datos: { tarea: "barrer" }, motivo: "otra colección" });
  assert.deepEqual(await trabajos(), []);
});

test("de la alta al aviso, con lo que programó la base", async () => {
  const area = await casa();
  const telAna = await dispositivo(ana, "ana");
  await sql("update notification_settings set apagados = '{}', con_nombres = false where user_id = $1", [ana.userId]);
  await anadir(beto, area, "avena");
  await sql("update jobs set run_at = '2026-12-22T17:00:00Z' where kind = 'aviso_altas' and key like $1", [`altas:casa:${area}:%`]);
  const s = await sistema();
  await s.procesar();
  const [aviso] = await recibidos(s.servicio, telAna);
  assert.equal(aviso.detalle, "Se agregó 1 cosa al súper: avena");
});
