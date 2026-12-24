import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { avisosRegistrados, createRegistry, defineModule, runAction } from "@nodo/plugin-sdk";
import { crearTrabajos, generarClavesVapid } from "../src/index.ts";
import { type Receptor, receptor, servicioFalso } from "./receptor.ts";

// Los avisos de punta a punta con Postgres real: el servicio de push es de mentira y el «teléfono» descifra
// lo que le llega con sus propias llaves. Las cifras son inventadas.

const registro = createRegistry([...acciones, ...accionesFinanzas]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
const espacios: Record<string, string> = {};
const areas: Record<string, string> = {};
const colecciones: Record<string, Record<string, string>> = {};

const falla = (codigo: string) => (e: unknown) => e instanceof DomainError && e.code === codigo;
const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const trabajosDe = async (actor: Actor, dia: string) => (await sql("select count(*)::int as n from jobs where user_id = $1 and key = $2", [actor.userId, `resumen:${dia}`]))[0].n;
const reloj = (inicio = "2026-12-13T12:00:00Z") => {
  let ahora = new Date(inicio);
  const f = () => new Date(ahora);
  f.en = (iso: string) => void (ahora = new Date(iso));
  f.avanzar = (s: number) => void (ahora = new Date(ahora.getTime() + s * 1000));
  return f;
};
async function sistema(vapid: Awaited<ReturnType<typeof generarClavesVapid>>, ahora = reloj()) {
  const servicio = servicioFalso();
  const cola = crearTrabajos({ pool, vapid: { ...vapid, asunto: "mailto:avisos@ejemplo.test" }, reloj: ahora, fetch: servicio.fetch });
  /** Avanza el reloj hasta `iso`, programa y procesa; devuelve lo que se hizo. */
  const corrida = async (iso: string) => {
    ahora.en(iso);
    const programados = await cola.programar();
    return { programados, ...(await cola.procesar()) };
  };
  return { servicio, cola, ahora, corrida };
}
async function dispositivo(actor: Actor, nombre: string, servidor = "fcm.googleapis.com"): Promise<Receptor> {
  const r = await receptor(`https://${servidor}/push/${nombre}`);
  await correr(actor, "nucleo.suscribir_avisos", { endpoint: r.endpoint, ...r.keys, etiqueta: nombre });
  return r;
}
const recibidos = (servicio: ReturnType<typeof servicioFalso>, r: Receptor) => Promise.all(servicio.a(r.endpoint).filter((l) => l.headers.Authorization).map((l) => r.descifrar(l.body)));
const crear = (actor: Actor, coleccion: string, data: object) => withActor(pool, actor, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
const persona = async (nombre: string): Promise<Actor> => {
  const a: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]));
  return a;
};
/** Un área de Finanzas con un cargo fijo («recurrente») por cada par nombre/fecha/monto. */
async function finanzas(actor: Actor, espacio: string, cargos: [nombre: string, fecha: string, centavos: number][]) {
  const hecha = await correr(actor, "finanzas.crear_finanzas", { espacio, motivo: "preparo la prueba" });
  const cuenta = (await crear(actor, hecha.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).recordId;
  for (const [nombre, fecha, monto] of cargos) await crear(actor, hecha.colecciones.recurrentes, { nombre, monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: fecha, cuenta });
  return hecha.area as string;
}

before(async () => {
  process.env.VAPID_PUBLICA = (await generarClavesVapid()).publica;
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) espacios[n] = (await tx.query("select app.register_user($1, $2, $2) as ws", [a.userId, n])).rows[0].ws;
  });
  // el área personal de Ana, y «Casa»: un espacio compartido donde Beto solo lee su área de Finanzas
  areas.personal = await finanzas(ana, espacios.ana!, [["Luz", "2026-12-14", 10000]]);
  espacios.casa = await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws as string;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    return ws;
  });
  areas.casa = await finanzas(ana, espacios.casa, [["Renta", "2026-12-14", 500000]]);
  await withActor(pool, ana, (tx) => tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [areas.casa, espacios.casa, beto.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("a las 7:00 de cada zona horaria le toca el resumen, y solo dentro de las 6 horas siguientes", async () => {
  const quien = async (nombre: string, zona: string, extra = "") => {
    const u = await persona(nombre);
    await sql("update profiles set timezone = $2 where user_id = $1", [u.userId, zona]);
    await sql("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, $2, repeat('A', 87), repeat('A', 22))", [u.userId, `https://fcm.googleapis.com/${nombre}`]);
    if (extra) await sql(extra, [u.userId]);
    return u;
  };
  const cuando = async (u: Actor, iso: string) => (await sql("select dia::text from app.due_notifications($1) where user_id = $2", [iso, u.userId])).map((r) => r.dia);
  const centro = await quien("zcentro", "America/Mexico_City");
  const tokio = await quien("ztokio", "Asia/Tokyo");
  const kiribati = await quien("zkiri", "Pacific/Kiritimati");
  const angeles = await quien("zlax", "America/Los_Angeles");
  const londres = await quien("zlondres", "Europe/London");
  const noche = await quien("znoche", "America/Mexico_City", "insert into notification_settings (user_id, hora) values ($1, '21:30')");

  assert.deepEqual(await cuando(centro, "2026-12-13T12:59:00Z"), []);
  assert.deepEqual(await cuando(centro, "2026-12-13T13:00:00Z"), ["2026-12-13"]);
  assert.deepEqual(await cuando(centro, "2026-12-13T18:59:00Z"), ["2026-12-13"]);
  assert.deepEqual(await cuando(centro, "2026-12-13T19:00:00Z"), [], "pasadas 6 horas ya no es «la mañana»");
  // el mismo instante es otro día en cada lugar
  assert.deepEqual(await cuando(tokio, "2026-12-13T21:59:00Z"), []);
  assert.deepEqual(await cuando(tokio, "2026-12-13T22:00:00Z"), ["2026-12-14"]);
  assert.deepEqual(await cuando(tokio, "2026-12-14T03:59:00Z"), ["2026-12-14"]);
  assert.deepEqual(await cuando(tokio, "2026-12-14T04:00:00Z"), []);
  assert.deepEqual(await cuando(kiribati, "2026-12-13T17:00:00Z"), ["2026-12-14"]);
  assert.deepEqual(await cuando(angeles, "2026-12-13T14:59:00Z"), []);
  assert.deepEqual(await cuando(angeles, "2026-12-13T15:00:00Z"), ["2026-12-13"]);
  // con horario de verano
  assert.deepEqual(await cuando(londres, "2026-06-15T05:59:00Z"), []);
  assert.deepEqual(await cuando(londres, "2026-06-15T06:00:00Z"), ["2026-06-15"]);
  assert.deepEqual(await cuando(londres, "2026-12-15T06:59:00Z"), []);
  assert.deepEqual(await cuando(londres, "2026-12-15T07:00:00Z"), ["2026-12-15"]);
  // una hora elegida por la noche no se pasa a la madrugada siguiente
  assert.deepEqual(await cuando(noche, "2026-12-14T03:30:00Z"), ["2026-12-13"]);
  assert.deepEqual(await cuando(noche, "2026-12-14T06:30:00Z"), [], "00:30 ya es otro día y antes de su hora");
  // en el cambio de día, el mismo servidor da días distintos a quien está a un lado y a otro de la medianoche
  assert.deepEqual(await cuando(tokio, "2026-12-14T22:00:00Z"), ["2026-12-15"]);
  assert.deepEqual(await cuando(centro, "2026-12-14T13:00:00Z"), ["2026-12-14"]);

  // una zona que no existe no tumba a nadie; sin dispositivo vivo, apagado o con cinco rechazos, no toca
  const rara = await quien("zrara", "Marte/Olimpo");
  const apagada = await quien("zapagada", "America/Mexico_City", "insert into notification_settings (user_id, apagados) values ($1, '{resumen}')");
  const muerta = await quien("zmuerta", "America/Mexico_City", "update push_subscriptions set failures = 5 where user_id = $1");
  const sola = await persona("zsola");
  for (const u of [rara, apagada, muerta, sola]) assert.deepEqual(await cuando(u, "2026-12-13T13:00:00Z"), []);
  assert.deepEqual(await cuando(centro, "2026-12-13T13:00:00Z"), ["2026-12-13"]);
  // y que no estorben a las demás pruebas
  await sql("delete from push_subscriptions where user_id = any($1)", [[centro, tokio, kiribati, angeles, londres, noche, rara, apagada, muerta].map((u) => u.userId)]);
});

test("el resumen sale a las 7:00 con lo que cada quien puede ver, una sola vez, y sin cifras en la pantalla bloqueada", async () => {
  const s = await sistema(await generarClavesVapid());
  const telAna = await dispositivo(ana, "ana-celular");
  const tabletAna = await dispositivo(ana, "ana-tablet", "web.push.apple.com");
  const telBeto = await dispositivo(beto, "beto-celular", "updates.push.services.mozilla.com");
  const telCaro = await dispositivo(caro, "caro-celular");

  await s.corrida("2026-12-13T12:59:00Z");
  assert.equal(await trabajosDe(ana, "2026-12-13"), 0, "a las 6:59 todavía no");
  assert.equal(s.servicio.llamadas.length, 0);
  const corrida = await s.corrida("2026-12-13T13:00:00Z");
  assert.ok(corrida.programados >= 3 && corrida.fallidos === 0);
  assert.equal(await trabajosDe(ana, "2026-12-13"), 1);

  const [paraAna] = await recibidos(s.servicio, telAna);
  assert.equal(paraAna.titulo, "Mañana vencen 2 pagos");
  assert.equal(paraAna.cuerpo, "Abre Nodo para ver el detalle");
  assert.doesNotMatch(`${paraAna.titulo} ${paraAna.cuerpo}`, /Luz|Renta|\$|\d{3}/, "lo que sale bloqueado no lleva nombres ni cifras: solo cuántos y de qué tipo");
  assert.equal(paraAna.persona, ana.userId, "viaja cifrada la persona a quien le llega: la página no enseña el detalle a otra");
  assert.equal(paraAna.detalle, "Luz $100.00, Renta $5,000.00", "las cifras viajan para mostrarse al abrir");
  assert.deepEqual([paraAna.ruta, paraAna.tag], ["/", "resumen:2026-12-13"]);
  assert.deepEqual(await recibidos(s.servicio, tabletAna), [paraAna], "cada dispositivo recibe el suyo");
  assert.ok(s.servicio.a(tabletAna.endpoint)[0]!.headers.Authorization.startsWith("vapid t="));
  // Beto solo lee el área de Finanzas de «Casa»: los cobros de Ana no llegan a su pantalla bloqueada, ni los de «Casa» ni los personales
  assert.equal(s.servicio.a(telBeto.endpoint).length, 0, "quien solo lee un área ajena no recibe sus avisos");
  assert.equal(s.servicio.a(telCaro.endpoint).length, 0, "sin nada que decir no hay aviso");

  // ni a la hora siguiente, ni en otra pasada, ni con otro proceso: no se repite
  const llamadas = s.servicio.llamadas.length;
  for (const iso of ["2026-12-13T13:00:30Z", "2026-12-13T13:15:00Z", "2026-12-13T18:30:00Z"]) assert.deepEqual(await s.corrida(iso), { programados: 0, hechos: 0, fallidos: 0 });
  const otro = await sistema(await generarClavesVapid(), s.ahora);
  assert.deepEqual(await otro.corrida("2026-12-13T14:00:00Z"), { programados: 0, hechos: 0, fallidos: 0 });
  assert.equal(s.servicio.llamadas.length, llamadas);
  assert.equal(otro.servicio.llamadas.length, 0);
  assert.equal((await sql("select count(*)::int as n from push_sent where clave = 'resumen:2026-12-13'"))[0].n, 2, "una marca por dispositivo con aviso: los dos de Ana");

  // al día siguiente toca de nuevo, y ahora vence hoy
  await s.corrida("2026-12-14T13:00:00Z");
  assert.equal((await recibidos(s.servicio, telAna)).at(-1).titulo, "Hoy vencen 2 pagos");
  assert.equal(s.servicio.a(telBeto.endpoint).length, 0);
  assert.equal(s.servicio.a(telAna.endpoint).length, 2);

  // a quien el servidor encuentra caído a media tarde no se le manda «el resumen de la mañana»
  await s.corrida("2026-12-15T20:00:00Z");
  assert.equal(await trabajosDe(ana, "2026-12-15"), 0);
  assert.equal(s.servicio.a(telAna.endpoint).length, 2);
});

test("con «montos en el aviso» las cifras van en el cuerpo, nunca en el título; cada tipo y el resumen se pueden apagar", async () => {
  const s = await sistema(await generarClavesVapid());
  const tel = await dispositivo(ana, "ana-con-montos", "web.push.apple.com");
  // lo que no existe en la lista de tipos se rechaza; lo demás se guarda
  await assert.rejects(correr(ana, "nucleo.ajustar_avisos", { apagados: ["inventado"] }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.ajustar_avisos", { hora: "25:00" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.ajustar_avisos", {}), falla("invalido"));
  assert.deepEqual(await correr(ana, "nucleo.ajustar_avisos", { con_montos: true }), { hora: "07:00", apagados: [], con_montos: true, con_nombres: false });

  await s.corrida("2026-12-16T13:00:00Z");
  const [conMontos] = (await recibidos(s.servicio, tel)).slice(-1);
  assert.equal(conMontos.titulo, "Ya vencieron 2 pagos", "lo de hace dos días ya venció");
  assert.equal(conMontos.cuerpo, "$100.00, $5,000.00", "con montos y sin nombres: solo las cifras");
  assert.doesNotMatch(conMontos.titulo, /\$/);

  // apagar «Lo que vence» deja el trabajo hecho y sin aviso
  await correr(ana, "nucleo.ajustar_avisos", { apagados: ["vence"] });
  const antes = s.servicio.a(tel.endpoint).length;
  assert.equal((await s.corrida("2026-12-17T13:00:00Z")).fallidos, 0);
  assert.equal(s.servicio.a(tel.endpoint).length, antes);
  // apagar el resumen: ni siquiera se programa
  await correr(ana, "nucleo.ajustar_avisos", { apagados: ["resumen"] });
  await s.corrida("2026-12-18T13:00:00Z");
  assert.equal(await trabajosDe(ana, "2026-12-18"), 0);
  // una hora propia
  await correr(ana, "nucleo.ajustar_avisos", { apagados: [], con_montos: false, hora: "09:30" });
  await s.corrida("2026-12-19T15:29:00Z");
  assert.equal(await trabajosDe(ana, "2026-12-19"), 0);
  await s.corrida("2026-12-19T15:30:00Z");
  assert.equal(await trabajosDe(ana, "2026-12-19"), 1);
  assert.equal(s.servicio.a(tel.endpoint).length, antes + 1, "a su hora propia, con lo que sigue pendiente");
  await correr(ana, "nucleo.ajustar_avisos", { hora: "07:00" });
});

test("un dispositivo muerto (404 o 410) se borra; cinco rechazos permanentes lo apagan; un fallo pasajero se reintenta solo para quien no lo recibió", async () => {
  const dino = await persona("dino");
  const espacio = (await sql("select workspace_id as w from memberships where user_id = $1", [dino.userId]))[0].w;
  await finanzas(dino, espacio, [["Gym", "2026-12-20", 30000]]);
  const s = await sistema(await generarClavesVapid());
  const muerto = await dispositivo(dino, "d-410");
  const perdido = await dispositivo(dino, "d-404");
  const rechazado = await dispositivo(dino, "d-403");
  const bueno = await dispositivo(dino, "d-ok");
  s.servicio.estados.set(muerto.endpoint, 410);
  s.servicio.estados.set(perdido.endpoint, 404);
  s.servicio.estados.set(rechazado.endpoint, 403);

  await s.corrida("2026-12-20T13:00:00Z");
  const quedan = async () => (await correr(dino, "nucleo.listar_dispositivos")).dispositivos.map((d: { etiqueta: string; activo: boolean }) => `${d.etiqueta}:${d.activo}`);
  assert.deepEqual(await quedan(), ["d-403:true", "d-ok:true"], "404 y 410 se borran");
  assert.equal((await recibidos(s.servicio, bueno)).length, 1);
  assert.equal((await sql("select failures from push_subscriptions where endpoint = $1", [rechazado.endpoint]))[0].failures, 1);
  for (const dia of ["21", "22", "23", "24"]) await s.corrida(`2026-12-${dia}T13:00:00Z`);
  assert.deepEqual(await quedan(), ["d-403:false", "d-ok:true"], "al quinto rechazo seguido deja de recibir");
  assert.equal(s.servicio.a(rechazado.endpoint).length, 5);
  await s.corrida("2026-12-25T13:00:00Z");
  assert.equal(s.servicio.a(rechazado.endpoint).length, 5, "ya no se le manda");
  // suscribirse otra vez lo reactiva
  await correr(dino, "nucleo.suscribir_avisos", { endpoint: rechazado.endpoint, ...rechazado.keys });
  assert.deepEqual(await quedan(), ["d-403:true", "d-ok:true"]);

  // un fallo pasajero: el aviso se reintenta con espera y solo llega de nuevo a quien no lo recibió
  const tito = await persona("tito");
  await finanzas(tito, (await sql("select workspace_id as w from memberships where user_id = $1", [tito.userId]))[0].w, [["Renta tito", "2026-12-14", 1000]]);
  const t = await sistema(await generarClavesVapid());
  const lento = await dispositivo(tito, "t-503");
  const rapido = await dispositivo(tito, "t-ok");
  t.servicio.estados.set(lento.endpoint, (n) => (n === 1 ? 503 : 201));
  const antes = console.error;
  console.error = () => {};
  const primera = await t.corrida("2026-12-14T13:00:00Z");
  console.error = antes;
  assert.ok(primera.fallidos >= 1);
  const motivo = (await sql("select last_error from jobs where user_id = $1", [tito.userId]))[0].last_error;
  assert.match(motivo, /sin respuesta/);
  assert.doesNotMatch(motivo, /Renta|\$|fcm/);
  assert.equal((await recibidos(t.servicio, rapido)).length, 1);
  assert.equal(t.servicio.a(lento.endpoint).length, 1);
  assert.equal((await t.corrida("2026-12-14T13:00:30Z")).hechos, 0, "aún no pasa el minuto de espera");
  const segunda = await t.corrida("2026-12-14T13:01:10Z");
  assert.ok(segunda.hechos >= 1 && segunda.fallidos === 0);
  assert.equal(t.servicio.a(lento.endpoint).length, 2);
  assert.equal(t.servicio.a(rapido.endpoint).length, 1, "el que ya lo tenía no lo recibe otra vez");
  assert.equal((await recibidos(t.servicio, lento)).at(-1).titulo, "Hoy vence 1 pago");
});

test("suscribir valida el servicio y las llaves, limita los dispositivos, y un navegador compartido cambia de dueño", async () => {
  const quien = await persona("lola");
  const buena = await receptor("https://fcm.googleapis.com/push/lola");
  const mal = async (cambio: object, codigo = "invalido") => assert.rejects(correr(quien, "nucleo.suscribir_avisos", { endpoint: buena.endpoint, ...buena.keys, ...cambio }), falla(codigo), JSON.stringify(cambio).slice(0, 60));
  await mal({ endpoint: "http://fcm.googleapis.com/push/x" });
  await mal({ endpoint: "https://otro.ejemplo.test/push/x" });
  await mal({ endpoint: "https://fcm.googleapis.com.malo.test/x" });
  await mal({ endpoint: "https://127.0.0.1/x" });
  await mal({ auth: Buffer.alloc(8).toString("base64url") });
  await mal({ p256dh: Buffer.alloc(65).toString("base64url") }, "invalido");
  await mal({ p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url") }, "invalido");
  await assert.rejects(sql("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'http://fcm.googleapis.com/x', repeat('A', 87), repeat('A', 22))", [quien.userId]), /check/);
  assert.deepEqual((await correr(quien, "nucleo.listar_dispositivos")).dispositivos, []);

  const hecho = await correr(quien, "nucleo.suscribir_avisos", { endpoint: buena.endpoint, ...buena.keys, etiqueta: "iPhone" });
  assert.equal((await correr(quien, "nucleo.suscribir_avisos", { endpoint: buena.endpoint, ...buena.keys })).dispositivo, hecho.dispositivo, "repetir no duplica");
  const [uno] = (await correr(quien, "nucleo.listar_dispositivos")).dispositivos;
  assert.equal(uno.etiqueta, "iPhone");
  assert.equal(uno.huella, (await crypto.subtle.digest("SHA-256", new TextEncoder().encode(buena.endpoint)).then((b) => Buffer.from(b).toString("hex"))).slice(0, 16), "la página reconoce el suyo");
  for (let i = 1; i < 10; i++) await dispositivo(quien, `extra${i}`);
  await assert.rejects(dispositivo(quien, "demasiados"), falla("limite"));

  // otra cuenta en el mismo navegador: el dispositivo pasa a ella y la anterior ya no lo ve ni lo puede quitar
  const otra = await persona("lalo");
  await correr(otra, "nucleo.suscribir_avisos", { endpoint: buena.endpoint, ...buena.keys });
  assert.equal((await correr(quien, "nucleo.listar_dispositivos")).dispositivos.length, 9);
  assert.equal((await correr(otra, "nucleo.listar_dispositivos")).dispositivos.length, 1);
  await assert.rejects(correr(quien, "nucleo.quitar_dispositivo", { dispositivo: hecho.dispositivo }), falla("no_existe"));
  await correr(otra, "nucleo.quitar_dispositivo", { dispositivo: hecho.dispositivo });
  assert.deepEqual((await correr(otra, "nucleo.listar_dispositivos")).dispositivos, []);
  // una llave de agente no entra
  const k = await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'k', 'llave', $2, 'nodo_xxxxx') returning id", [quien.userId, randomUUID()]);
  await assert.rejects(correr({ userId: quien.userId, keyId: k[0].id }, "nucleo.listar_dispositivos"), falla("sin_permiso"));
});

test("«probar aviso» llega por un trabajo a todos los dispositivos de quien lo pide", async () => {
  const quien = await persona("prue");
  await assert.rejects(correr(quien, "nucleo.probar_aviso"), falla("no_existe"));
  // las pruebas las encola la base con su reloj: el de la cola tiene que ir después
  const s = await sistema(await generarClavesVapid(), reloj(new Date(Date.now() + 3_600_000).toISOString()));
  const a = await dispositivo(quien, "p-1");
  const b = await dispositivo(quien, "p-2", "web.push.apple.com");
  assert.deepEqual(await correr(quien, "nucleo.probar_aviso"), { dispositivos: 2 });
  assert.equal((await s.cola.procesar()).hechos, 1);
  assert.equal((await recibidos(s.servicio, a))[0].titulo, "Prueba de avisos");
  assert.equal((await recibidos(s.servicio, b)).length, 1);
  assert.equal((await s.cola.procesar()).hechos, 0);
  // no se pueden amontonar pruebas
  for (let i = 0; i < 3; i++) await correr(quien, "nucleo.probar_aviso");
  await assert.rejects(correr(quien, "nucleo.probar_aviso"), falla("limite"));
  assert.equal((await s.cola.procesar()).hechos, 3);
});

test("cualquier módulo aporta sus avisos sin tocar el núcleo", async () => {
  const quien = await persona("huerta");
  const espacio = (await sql("select workspace_id as w from memberships where user_id = $1", [quien.userId]))[0].w;
  await withActor(pool, quien, (tx) => tx.query("insert into areas (workspace_id, module, name) values ($1, 'huerto', 'Huerto')", [espacio]));
  defineModule({
    id: "huerto",
    version: 1,
    colecciones: {},
    tableros: () => [],
    acciones: [],
    avisos: {
      tipos: [{ id: "riego", nombre: "Riego", cosa: ["planta", "plantas"] }],
      hoy: async ({ hoy }) => [
        { clave: `huerto:riego:${hoy}:1`, tipo: "riego", fecha: hoy, texto: "Tomates" },
        { clave: `huerto:riego:${hoy}:2`, tipo: "riego", fecha: hoy, texto: "Albahaca" },
      ],
    },
  });
  assert.deepEqual((await correr(quien, "nucleo.listar_dispositivos")).tipos.map((t: { id: string }) => t.id), ["resumen", "vence", "aparta", "amigos", "riego", "documento", "regalo"]);
  assert.throws(() => defineModule({ id: "otro", version: 1, colecciones: {}, tableros: () => [], acciones: [], avisos: { tipos: [{ id: "riego", nombre: "Otro riego", cosa: ["a", "b"] }], hoy: async () => [] } }), /repetido/);
  const s = await sistema(await generarClavesVapid());
  const tel = await dispositivo(quien, "h-1");
  await s.corrida("2026-12-21T13:00:00Z");
  const [aviso] = await recibidos(s.servicio, tel);
  assert.equal(aviso.titulo, "Hoy vencen 2 plantas");
  assert.equal(aviso.cuerpo, "Abre Nodo para ver el detalle", "los nombres no van en la pantalla bloqueada por omisión");
  assert.equal(aviso.detalle, "Tomates, Albahaca");
  await correr(quien, "nucleo.ajustar_avisos", { apagados: ["riego"] });
  await s.corrida("2026-12-22T13:00:00Z");
  assert.equal(s.servicio.a(tel.endpoint).length, 1, "apagado el tipo, el módulo no avisa");
  // un área que falla no calla a las demás
  defineModule({ id: "huerto", version: 1, colecciones: {}, tableros: () => [], acciones: [], avisos: { tipos: [{ id: "riego", nombre: "Riego", cosa: ["planta", "plantas"] }], hoy: async () => { throw new Error("rota"); } } });
  await correr(quien, "nucleo.ajustar_avisos", { apagados: [] });
  const antes = console.error;
  console.error = () => {};
  const rota = await s.corrida("2026-12-23T13:00:00Z");
  console.error = antes;
  assert.equal(rota.fallidos, 0);
});

test("ningún trabajo guarda contenido: solo tipo, persona, ventana y estado", async () => {
  const columnas = (await sql("select column_name from information_schema.columns where table_name = 'jobs' order by 1")).map((r) => r.column_name);
  assert.deepEqual(columnas, ["attempts", "created_at", "finished_at", "id", "key", "kind", "last_error", "locked_until", "max_attempts", "run_at", "state", "user_id"]);
  const trabajos = await sql("select kind, key, last_error from jobs");
  assert.ok(trabajos.length > 10);
  for (const t of trabajos) {
    assert.match(t.key, /^(resumen:\d{4}-\d{2}-\d{2}|prueba:[0-9a-f-]{36})$/);
    assert.doesNotMatch(`${t.last_error ?? ""}`, /Luz|Renta|Gym|\$/);
  }
  for (const f of await sql("select clave from push_sent")) assert.match(f.clave, /^(resumen:\d{4}-\d{2}-\d{2}|prueba:[0-9a-f-]{36})$/);
});

test("sin las claves de los avisos la cola corre pero no encola resúmenes que nadie haría", async (t) => {
  t.mock.method(console, "warn", () => {});
  const cola = crearTrabajos({ pool, vapid: null, reloj: reloj("2026-12-13T13:00:00Z") });
  assert.equal(await cola.programar(), 0);
  assert.deepEqual(await cola.procesar(), { hechos: 0, fallidos: 0 });
});

test("un nombre con cientos de caracteres de control no rompe el resumen: se limpia y el aviso cabe", async () => {
  const { componerResumen } = await import("../src/avisos.ts");
  const hoy = "2026-12-13";
  const sucio = `${"\u0001\u2028".repeat(200)}Llama al banco\n55 1234`;
  const pendientes = Array.from({ length: 10 }, (_, i) => ({ tipo: "cargo", fecha: hoy, texto: i === 0 ? sucio : `${"😀".repeat(100)}${i}`, monto: "$1,000.00" })) as never[];
  const m = componerResumen(pendientes, new Map(), hoy, true, true)!;
  const json = JSON.stringify({ ...m, ruta: "/", tag: "resumen:2026-12-13", persona: randomUUID() });
  assert.ok(new TextEncoder().encode(json).length <= 3500, `${json.length} caracteres`);
  assert.ok(!/[\u0000-\u001f\u2028\u2029]/.test(m.titulo + m.cuerpo + m.detalle));
  assert.ok(m.detalle.startsWith("Llama al banco 55 1234 $1,000.00"), m.detalle);
});

test("la pantalla bloqueada solo dice cuántos y de qué tipo; los nombres y los montos van solo si la persona los pide", async () => {
  const { componerResumen } = await import("../src/avisos.ts");
  const hoy = "2026-12-13";
  const tipos = new Map([["cita", { id: "cita", nombre: "Citas y medicamentos", cosa: ["cita", "citas"] as const }]]);
  const pendientes = [
    { clave: "a", tipo: "cita", fecha: hoy, texto: "Dentista a las 10:00", monto: "$800.00" },
    { clave: "b", tipo: "cita", fecha: hoy, texto: "Vitamina C 500 mg" },
  ];
  const visible = (m: { titulo: string; cuerpo: string }) => `${m.titulo} | ${m.cuerpo}`;
  const base = componerResumen(pendientes, tipos, hoy, false)!;
  assert.equal(base.titulo, "Hoy vencen 2 citas");
  assert.equal(visible(base), "Hoy vencen 2 citas | Abre Nodo para ver el detalle", "por omisión: conteo y categoría, nada de la persona");
  assert.equal(base.detalle, "Dentista a las 10:00 $800.00, Vitamina C 500 mg", "el detalle viaja cifrado y se ve al abrir");
  assert.equal(visible(componerResumen(pendientes, tipos, hoy, false, true)!), "Hoy vencen 2 citas | Dentista a las 10:00, Vitamina C 500 mg");
  assert.equal(visible(componerResumen(pendientes, tipos, hoy, true, false)!), "Hoy vencen 2 citas | $800.00");
  assert.equal(visible(componerResumen(pendientes, tipos, hoy, true, true)!), "Hoy vencen 2 citas | Dentista a las 10:00 $800.00, Vitamina C 500 mg");
  // sin nombres tampoco hay un «y 5 más» que cuente de más: el conteo ya está en el título
  assert.ok(!/más/.test(visible(componerResumen(Array.from({ length: 6 }, (_, i) => ({ clave: `${i}`, tipo: "cita", fecha: hoy, texto: `Cita ${i}` })), tipos, hoy, false)!)));
});

test("los avisos de un área llegan a quien administra su espacio; a quien solo la comparte, solo lo que el módulo declara compartido", async () => {
  const { pendientesDe } = await import("../src/avisos.ts");
  const hoy = "2026-12-13";
  const tipos = [{ id: "x", nombre: "X", cosa: ["x", "xs"] as const }, { id: "y", nombre: "Y", cosa: ["y", "ys"] as const }];
  const pendiente = (tipo: string) => ({ clave: `prueba:${tipo}`, tipo, fecha: hoy, texto: `Cosa ${tipo}` });
  const modulo = (compartidos?: string[]) => ({ tipos, ...(compartidos ? { compartidos } : {}), hoy: async () => [pendiente("x"), pendiente("y")] });
  const de = (quien: Actor, avisos: [string, ReturnType<typeof modulo>][]) => withActor(pool, quien, (tx) => pendientesDe(tx, quien.userId, hoy, avisos as never, []));
  assert.deepEqual((await de(ana, [["finanzas", modulo()]])).map((p) => p.tipo).sort(), ["x", "y"], "la dueña recibe lo suyo");
  assert.deepEqual(await de(beto, [["finanzas", modulo()]]), [], "quien solo lee un área ajena no recibe nada si el módulo no lo declara");
  assert.deepEqual((await de(beto, [["finanzas", modulo(["y"])]])).map((p) => p.tipo), ["y"], "solo lo que el módulo declara compartido");

  // Salud: la cita y el medicamento son de su dueña, aunque otra persona lea el área; Casa declara lo que toca a cada quien y lo que vence
  // se cargan aquí y no arriba: registrar sus avisos antes cambiaría la lista de tipos que otra prueba de este archivo fija
  const { modulo: salud, acciones: accionesSalud } = await import("@nodo/salud");
  const { modulo: casa } = await import("@nodo/casa");
  // el recordatorio de la nota del día lo enciende cada quien para sí: lo único de Salud que le llega a quien solo comparte el área
  assert.deepEqual(salud.avisos?.compartidos, ["nota_del_dia"]);
  assert.deepEqual(casa.avisos?.compartidos, ["casa_turno", "casa_vence", "casa_super", "casa_plantas"]);
  const hecha = await runAction(pool, createRegistry([...acciones, ...accionesSalud]), ana, "salud.crear_salud", { espacio: espacios.ana, motivo: "preparo la prueba" }) as any;
  await crear(ana, hecha.colecciones.agenda, { fecha: hoy, que: "Dentista", hora: "10:00" });
  await sql("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing", [espacios.ana, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [hecha.area, espacios.ana, beto.userId]);
  const reales = avisosRegistrados();
  assert.ok((await withActor(pool, beto, (tx) => tx.query("select 1 from areas where id = $1", [hecha.area]))).rowCount === 1, "Beto sí lee el área de Salud de Ana");
  assert.deepEqual((await de(ana, reales as never)).filter((p) => p.tipo === "cita").map((p) => p.texto), ["Dentista a las 10:00"]);
  assert.deepEqual((await de(beto, reales as never)).filter((p) => p.tipo === "cita"), [], "la cita de Ana no llega a la pantalla bloqueada de Beto");
  await sql("insert into mood_settings (user_id, area_id, reminder) values ($1, $2, true)", [ana.userId, hecha.area]);
  assert.deepEqual((await de(ana, reales as never)).filter((p) => p.tipo === "nota_del_dia").map((p) => p.texto), ["Tu nota del día"]);
  assert.deepEqual((await de(beto, reales as never)).filter((p) => p.tipo === "nota_del_dia"), [], "que Ana lo encienda no le avisa a Beto");
});

test("con «nombres en el aviso» la pantalla bloqueada dice qué es, sin cifras; la preferencia es de cada persona y viene apagada", async () => {
  const nina = await persona("nina");
  const espacio = (await sql("select workspace_id as w from memberships where user_id = $1", [nina.userId]))[0].w;
  await finanzas(nina, espacio, [["Gimnasio", "2026-12-30", 30000]]);
  const s = await sistema(await generarClavesVapid());
  const tel = await dispositivo(nina, "nina-celular");
  assert.equal((await correr(nina, "nucleo.listar_dispositivos")).ajustes.con_nombres, false, "apagada por omisión");
  assert.equal((await correr(ana, "nucleo.listar_dispositivos")).ajustes.con_nombres, false, "y no es de nadie más");
  assert.deepEqual(await correr(nina, "nucleo.ajustar_avisos", { con_nombres: true }), { hora: "07:00", apagados: [], con_montos: false, con_nombres: true });
  await s.corrida("2026-12-30T13:00:00Z");
  const [aviso] = await recibidos(s.servicio, tel);
  assert.equal(aviso.titulo, "Hoy vence 1 pago");
  assert.equal(aviso.cuerpo, "Gimnasio");
  assert.equal(aviso.detalle, "Gimnasio $300.00");
});
