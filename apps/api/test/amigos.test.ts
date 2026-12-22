import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, findKeyByToken, hashFriendToken, looksLikeKey, looksLikePublicLink, looksLikeWidget, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as finanzas } from "@nodo/finanzas";
import { acciones as nucleo } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";

// La página pública de una cuenta entre amigos (migración 0063), contra la API levantada y Postgres real: qué lee quien tiene el enlace, qué escribe
// (solo un aviso pendiente) y que el token no sirva para nada más.

const ORIGEN = "http://localhost:3000";
const registro = createRegistry([...nucleo, ...finanzas]);
let base: Base;
let pool: Pool;
let app: Hono;
let appConIp: Hono;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let area = "";
let ws = "";
const f = (n: string) => `finanzas.${n}`;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const SECRETO = "GPSLatitud-19.4326";
/** Un JPEG mínimo con un segmento EXIF que lleva una ubicación inventada. */
function jpegConExif(ancho: number, alto: number): Buffer {
  const exif = Buffer.from(`Exif\0\0${SECRETO}`);
  const largo = exif.length + 2;
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, largo >> 8, largo & 255]), exif, Buffer.from([0xff, 0xc0, 0, 11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 3, 0xff, 0xd9])]);
}
const authFalso = {
  api: { getSession: async ({ headers }: { headers: Headers }) => { const id = /sesion=([\w-]+)/.exec(headers.get("cookie") ?? "")?.[1]; return id ? { user: { id } } : null; } },
  handler: async () => new Response("auth"),
} as never;
const SIN = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const pedir = (ruta: string, o: { body?: unknown; origin?: string | null; en?: Hono; headers?: Record<string, string> } = {}) =>
  (o.en ?? app).request(ORIGEN + ruta, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.origin === null ? {} : { origin: o.origin ?? ORIGEN }), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
const datos = (token: string, body: object = { abierta: true }, o: { origin?: string | null; en?: Hono; headers?: Record<string, string> } = {}) => pedir(`/c/${token}/datos`, { body, ...o });
const avisar = (token: string, body: object, o: { origin?: string | null; en?: Hono; headers?: Record<string, string> } = {}) => pedir(`/c/${token}/avisar`, { body, ...o });

/** Una cuenta con un gasto de $4,000 que pagó Mariana (tú) entre cuatro y otro de $2,000 que pagó Celia. Nada anotado en movimientos. */
async function cuenta(nombre: string) {
  await correr(ana, f("crear_cuenta_de_amigos"), { area, nombre, tu_nombre: "Mariana", amigos: ["Bruno", "Celia", "Diego"], motivo: "preparo" });
  await correr(ana, f("anotar_gasto_de_amigos"), { area, grupo: nombre, concepto: "Casa", monto: "4000", division: "igual", anotar: false, fecha: "2026-12-19", motivo: "preparo" });
  await correr(ana, f("anotar_gasto_de_amigos"), { area, grupo: nombre, concepto: "Súper <b>x</b>", monto: "2000", division: "igual", pago: "Celia", anotar: false, fecha: "2026-12-19", motivo: "preparo" });
  const e = await correr(ana, f("compartir_cuenta_de_amigos"), { area, grupo: nombre, motivo: "comparto" });
  return e.token as string;
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  ws = (await withActor(pool, ana, async (tx) => (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws)) as string;
  area = (await correr(ana, f("crear_finanzas"), { espacio: ws, motivo: "preparo" })).area;
  app = createApp({ pool, auth: authFalso, registry: registro, origin: ORIGEN });
  appConIp = createApp({ pool, auth: authFalso, registry: registro, origin: ORIGEN, ipHeader: "x-ip" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("quien abre el enlace ve solo esa cuenta: nombres, gastos y lo que cada quien debe; nada interno", async () => {
  const token = await cuenta("Playa");
  const otra = await cuenta("Cena");
  const r = await datos(token);
  assert.equal(r.status, 200);
  for (const [k, v] of Object.entries(SIN)) assert.equal(r.headers.get(k), v);
  assert.match(r.headers.get("x-robots-tag") ?? "", /noindex/);
  const texto = await r.text();
  const v = JSON.parse(texto);
  assert.equal(v.nombre, "Playa");
  assert.equal(v.organiza, "Mariana");
  assert.deepEqual(v.personas.map((p: any) => p.nombre), ["Mariana", "Bruno", "Celia", "Diego"]);
  assert.equal(v.gastos.length, 2);
  assert.equal(v.gastos[1].concepto, "Súper <b>x</b>", "el texto llega tal cual: la página lo pinta como texto");
  assert.deepEqual(v.saldos, [{ n: 1, saldo: 250000 }, { n: 2, saldo: -150000 }, { n: 3, saldo: 50000 }, { n: 4, saldo: -150000 }]);
  assert.equal(v.saldos.reduce((s: number, x: any) => s + x.saldo, 0), 0);
  assert.equal(v.liquidacion.reduce((s: number, t: any) => s + t.monto, 0), v.saldos.filter((x: any) => x.saldo < 0).reduce((s: number, x: any) => s - x.saldo, 0));
  // nada que no sea de esta cuenta: ni uuids, ni la otra cuenta, ni la cuenta bancaria o el área, ni el correo
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(texto), "ningún id interno");
  for (const prohibido of ["Cena", area, ws, "Amigos Playa", "Banco", "ana@", "cuenta", "saldo_cuenta", "version", "lote", "anotado", "movimiento", "tuyo"]) assert.ok(!texto.includes(prohibido), `no debe salir «${prohibido}»`);
  // el otro enlace es de la otra cuenta
  assert.equal((await (await datos(otra)).json() as any).nombre, "Cena");
  // contó las aperturas
  assert.equal((await sql("select opens from friend_links where token_hash = $1", [hashFriendToken(token)]))[0].opens, 1);
});

test("un token falso, uno de otra forma, uno apagado y uno vencido dan exactamente lo mismo", async () => {
  const token = await cuenta("Depa");
  const falso = `nodo_c_${"a".repeat(40)}`;
  const raro = await datos("algo");
  const noHay = await datos(falso);
  assert.equal(noHay.status, 404);
  const cuerpo = await noHay.text();
  assert.equal(raro.status, 404);
  assert.equal(await raro.text(), cuerpo);
  await correr(ana, f("cambiar_enlace_de_amigos"), { area, grupo: "Depa", apagar: true, motivo: "ya no" });
  for (const ruta of [`/c/${token}/datos`, `/c/${token}/avisar`, `/c/${token}/foto`]) {
    const r = await pedir(ruta, { body: ruta.endsWith("foto") ? undefined : { de: 2, a: 1 } });
    assert.equal(r.status, 404, ruta);
    assert.equal(await r.text(), cuerpo, "apagado se ve igual que inexistente");
  }
  // vencido: quedaron a mano hace más de 30 días
  const t2 = (await correr(ana, f("compartir_cuenta_de_amigos"), { area, grupo: "Depa", motivo: "otra vez" })).token as string;
  for (const [de, a] of [["Bruno", "yo"], ["Diego", "yo"], ["Bruno", "Celia"], ["Diego", "Celia"]]) await correr(ana, f("anotar_pago_de_amigos"), { area, grupo: "Depa", de, a, anotar: false, motivo: "pagó" }).catch(() => {});
  assert.equal((await (await datos(t2, {})).json() as any).a_mano, true);
  assert.equal((await sql("select settled_at is not null as m from friend_links where token_hash = $1", [hashFriendToken(t2)]))[0].m, true);
  await sql("update friend_links set settled_at = now() - interval '31 days' where token_hash = $1", [hashFriendToken(t2)]);
  const v = await datos(t2, {});
  assert.equal(v.status, 404);
  assert.equal(await v.text(), cuerpo);
  assert.equal((await pedir(`/c/${t2}/foto`)).status, 404);
  // y dentro de los 30 días sigue abriendo
  await sql("update friend_links set settled_at = now() - interval '29 days' where token_hash = $1", [hashFriendToken(t2)]);
  assert.equal((await datos(t2, {})).status, 200);
  // un gasto nuevo lo reabre: ya no está a mano
  await sql("update friend_links set settled_at = now() - interval '31 days' where token_hash = $1", [hashFriendToken(t2)]);
  await correr(ana, f("anotar_gasto_de_amigos"), { area, grupo: "Depa", concepto: "Pizza", monto: "400", division: "igual", anotar: false, motivo: "más" });
  assert.equal((await datos(t2, {})).status, 200);
});

test("«ya le pagué»: solo deja un aviso; el monto lo pone el servidor, una pareja no repite y no cambia ningún saldo", async () => {
  await sql("delete from friend_notices");
  const token = await cuenta("Cabaña");
  const antes = JSON.stringify((await correr(ana, f("ver_cuentas_de_amigos"), { area, grupo: "Cabaña" })).cuentas[0].personas);
  const v = await (await datos(token, {})).json() as any;
  const t = v.liquidacion.find((x: any) => x.a === 1)!;
  // montos o textos manipulados, personas que no son del grupo y parejas que no deben nada
  assert.equal((await avisar(token, { de: t.de, a: t.a, monto: 1 })).status, 400, "no se acepta un monto");
  assert.equal((await avisar(token, { de: t.de, a: t.a, nota: "hola" })).status, 400, "no se acepta texto");
  assert.equal((await avisar(token, { de: t.de, a: 9 })).status, 400);
  assert.equal((await avisar(token, { de: 1, a: t.de })).status, 400, "quien recibe no puede avisar que pagó");
  assert.equal((await avisar(token, { de: "2", a: 1 })).status, 400);
  assert.equal((await avisar(token, { de: 2.5, a: 1 })).status, 400);
  assert.equal((await avisar(token, { de: -1, a: 1 })).status, 400);
  assert.equal((await avisar(token, { de: 2, a: 2 })).status, 400);
  assert.equal((await sql("select count(*)::int as n from friend_notices"))[0].n, 0);
  // sin Origin o con otro, no escribe
  assert.equal((await avisar(token, { de: t.de, a: t.a }, { origin: null })).status, 404);
  assert.equal((await avisar(token, { de: t.de, a: t.a }, { origin: "https://otro.example" })).status, 404);
  assert.equal((await sql("select count(*)::int as n from friend_notices"))[0].n, 0);
  // el bueno, y repetirlo no duplica
  assert.equal((await avisar(token, { de: t.de, a: t.a })).status, 200);
  assert.equal((await avisar(token, { de: t.de, a: t.a })).status, 200);
  const filas = await sql("select from_n, to_n, amount from friend_notices");
  assert.equal(filas.length, 1);
  assert.equal(Number(filas[0].amount), t.monto);
  assert.equal(JSON.stringify((await correr(ana, f("ver_cuentas_de_amigos"), { area, grupo: "Cabaña" })).cuentas[0].personas), antes, "el aviso no cambia ningún saldo");
  assert.equal(((await (await datos(token, {})).json()) as any).pendientes.length, 1);
  // quien comparte lo ve y lo confirma: ahí sí baja lo que faltaba, y el aviso se va
  const ver = (await correr(ana, f("ver_cuentas_de_amigos"), { area, grupo: "Cabaña" })).cuentas[0];
  assert.equal(ver.avisos.length, 1);
  assert.equal(ver.avisos[0].a_nombre, "Mariana");
  const c = await correr(ana, f("confirmar_aviso_de_amigos"), { area, grupo: "Cabaña", aviso: ver.avisos[0].aviso, anotar: false, motivo: "me llegó" });
  assert.equal(c.monto, (t.monto / 100).toFixed(2));
  assert.equal((await sql("select count(*)::int as n from friend_notices"))[0].n, 0);
  // los topes por minuto son de cada servidor: uno nuevo parte de cero
  const nuevo = createApp({ pool, auth: authFalso, registry: registro, origin: ORIGEN });
  assert.equal((await avisar(token, { de: t.de, a: t.a }, { en: nuevo })).status, 400, "ya no falta nada de ese pago");
  await avisar(token, { de: 4, a: 1 }, { en: nuevo });
  const pend = (await correr(ana, f("ver_cuentas_de_amigos"), { area, grupo: "Cabaña" })).cuentas[0].avisos;
  if (pend.length) await correr(ana, f("descartar_aviso_de_amigos"), { area, grupo: "Cabaña", aviso: pend[0].aviso, motivo: "no fue" });
  assert.equal((await sql("select count(*)::int as n from friend_notices"))[0].n, 0);
});

test("avisos apagados, tope de pendientes y el token de una cuenta no sirve en otra", async () => {
  await sql("delete from friend_notices");
  const t1 = await cuenta("Rancho");
  const t2 = await cuenta("Feria");
  const v1 = await (await datos(t1, {})).json() as any;
  const par = v1.liquidacion[0];
  await correr(ana, f("cambiar_enlace_de_amigos"), { area, grupo: "Rancho", avisos: false, motivo: "sin avisos" });
  assert.equal((await avisar(t1, { de: par.de, a: par.a })).status, 403);
  assert.equal((await sql("select count(*)::int as n from friend_notices"))[0].n, 0);
  // el aviso de la pareja de Rancho con el enlace de Feria cae en Feria (su propio reparto), nunca en Rancho
  assert.equal((await avisar(t2, { de: par.de, a: par.a })).status, 200);
  const filas = await sql("select g.data->>'nombre' as grupo from friend_notices n join records g on g.id = n.group_id");
  assert.deepEqual(filas, [{ grupo: "Feria" }]);
});

test("el token no abre nada más: ni la API, ni MCP, ni los enlaces de tablero ni los widgets", async () => {
  const token = await cuenta("Isla");
  for (const ruta of [`/api/v1/acciones/finanzas.ver_cuentas_de_amigos`]) {
    const r = await app.request(ORIGEN + ruta, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}`, origin: ORIGEN }, body: JSON.stringify({ area }) });
    assert.ok(r.status === 401 || r.status === 403, `${ruta} → ${r.status}`);
  }
  // ni MCP ni los widgets ni los enlaces de tablero lo reconocen como suyo
  assert.ok(!looksLikeKey(token) && !looksLikeWidget(token) && !looksLikePublicLink(token));
  assert.equal(await findKeyByToken(pool, token), null);
  assert.equal((await pedir(`/e/${token}/datos`, { body: {} })).status, 404);
  assert.equal((await pedir(`/w/${token}.json`)).status, 404);
  // y no es una llave: la base no la conoce en agent_keys
  assert.equal((await sql("select count(*)::int as n from agent_keys where token_hash = $1", [hashFriendToken(token)]))[0].n, 0);
  // el token que se guarda es el hash: el enlace en claro no está en la base
  const todo = JSON.stringify(await sql("select * from friend_links"));
  assert.ok(!todo.includes(token));
});

test("quien no es dueño del enlace ni lo ve ni lo apaga, y las llaves no tocan nada de esto", async () => {
  await cuenta("Lago");
  const comoBeto = await withActor(pool, beto, (tx) => tx.query("select 1 from friend_links"));
  assert.equal(comoBeto.rowCount, 0);
  await assert.rejects(correr(beto, f("cambiar_enlace_de_amigos"), { area, grupo: "Lago", apagar: true, motivo: "x" }), (e) => e instanceof DomainError);
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'k', 'llave', $2, 'nodo_xxxxxx') returning id", [ana.userId, randomUUID()]))[0].id as string;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [llave, area, ws]);
  await withActor(pool, { userId: ana.userId, keyId: llave }, async (tx) => {
    assert.equal((await tx.query("select 1 from friend_links")).rowCount, 0);
    assert.equal((await tx.query("select 1 from friend_notices")).rowCount, 0);
  });
  await assert.rejects(correr({ userId: ana.userId, keyId: llave }, f("compartir_cuenta_de_amigos"), { area, grupo: "Lago", motivo: "x" }), (e) => e instanceof DomainError);
});

test("demasiados intentos con enlaces falsos se frenan por dirección", async () => {
  let ultimo = 0;
  for (let i = 0; i < 25; i++) ultimo = (await datos(`nodo_c_${String(i).padStart(40, "b")}`, {}, { en: appConIp, headers: { "x-ip": "198.51.100.7" } })).status;
  assert.equal(ultimo, 429);
  // otra dirección sigue como si nada
  assert.equal((await datos(`nodo_c_${"c".repeat(40)}`, {}, { en: appConIp, headers: { "x-ip": "198.51.100.8" } })).status, 404);
});

test("la foto del grupo solo se sirve con su enlace, sin caché y sin metadatos", async () => {
  const token = await cuenta("Selva");
  const grupo = (await correr(ana, f("ver_cuentas_de_amigos"), { area, grupo: "Selva" })).cuentas[0].grupo as string;
  assert.equal((await pedir(`/c/${token}/foto`)).status, 404, "sin foto no hay nada");
  const jpeg = jpegConExif(200, 100);
  const sesion = { cookie: `sesion=${ana.userId}`, origin: ORIGEN, "content-type": "image/jpeg" };
  const subida = await app.request(`${ORIGEN}/api/ticket/${grupo}`, { method: "POST", headers: sesion, body: Uint8Array.from(jpeg).buffer as ArrayBuffer });
  assert.equal(subida.status, 204);
  const r = await pedir(`/c/${token}/foto`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.ok(!bytes.includes(SECRETO) && !bytes.includes("Exif"), "ni EXIF ni ubicación");
  assert.equal(((await (await datos(token, {})).json()) as any).foto, true);
  // otra cuenta no la sirve con su propio enlace
  const otro = await cuenta("Duna");
  assert.equal((await pedir(`/c/${otro}/foto`)).status, 404);
  // sin sesión, la ruta privada no la da
  assert.equal((await app.request(`${ORIGEN}/api/ticket/${grupo}`, { headers: { origin: ORIGEN } })).status, 401);
});

test("pasado el tope por dirección no se consulta la base, y los fallos frenan antes de buscar", async () => {
  const token = await cuenta("Volcán");
  let consultas = 0;
  const contado = new Proxy(pool, { get: (o, k) => (k === "connect" ? (...a: unknown[]) => { consultas++; return (o.connect as any)(...a); } : (o as any)[k]) }) as Pool;
  const en = createApp({ pool: contado, auth: authFalso, registry: registro, origin: ORIGEN, ipHeader: "x-ip" });
  const ip = { "x-ip": "203.0.113.9" };
  // 120 lecturas por minuto y dirección; la 121 ya no toca la base
  for (let i = 0; i < 120; i++) assert.equal((await datos(token, {}, { en, headers: ip })).status, i < 60 ? 200 : 429);
  const antes = consultas;
  const r = await datos(token, {}, { en, headers: ip });
  assert.equal(r.status, 429);
  assert.equal(consultas, antes, "ni una consulta pasado el tope por dirección");
  // fallos: pasados 20 la dirección queda frenada y sus siguientes intentos no consultan, ni siquiera con un enlace bueno
  const ip2 = { "x-ip": "203.0.113.10" };
  for (let i = 0; i < 21; i++) await datos(`nodo_c_${String(i).padStart(40, "d")}`, {}, { en, headers: ip2 });
  const antes2 = consultas;
  assert.equal((await datos(token, {}, { en, headers: ip2 })).status, 429);
  assert.equal((await datos(`nodo_c_${"e".repeat(40)}`, {}, { en, headers: ip2 })).status, 429);
  assert.equal(consultas, antes2, "una dirección frenada no llega a la base");
  assert.equal((await datos(await cuenta("Monte"), {}, { en, headers: { "x-ip": "203.0.113.11" } })).status, 200, "otra dirección sigue como si nada");
});

test("confirmar un aviso que ya no hace falta lo quita de verdad y lo dice", async () => {
  await sql("delete from friend_notices");
  const token = await cuenta("Río");
  const v = await (await datos(token, {})).json() as any;
  const t = v.liquidacion.find((x: any) => x.a === 1)!;
  assert.equal((await avisar(token, { de: t.de, a: t.a })).status, 200);
  const aviso = (await correr(ana, f("ver_cuentas_de_amigos"), { area, grupo: "Río" })).cuentas[0].avisos[0].aviso;
  // mientras tanto, quien comparte anotó ese pago a mano
  await correr(ana, f("anotar_pago_de_amigos"), { area, grupo: "Río", de: String(t.de === 2 ? "Bruno" : t.de === 3 ? "Celia" : "Diego"), a: "yo", monto: (t.monto / 100).toFixed(2), anotar: false, motivo: "me pagó en mano" });
  const r = await correr(ana, f("confirmar_aviso_de_amigos"), { area, grupo: "Río", aviso, anotar: false, motivo: "confirmo" });
  assert.equal(r.ya_no_hacia_falta, true);
  assert.equal(r.repetido, true);
  assert.equal((await sql("select count(*)::int as n from friend_notices"))[0].n, 0, "el aviso se quitó de verdad");
});
