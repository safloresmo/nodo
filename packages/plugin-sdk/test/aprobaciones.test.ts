import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { z } from "zod";
import * as sdk from "../src/index.ts";

// Lo que un agente pide y aprueba una persona (migración 0081), visto por quien quiere saltárselo.
const { aprobarSolicitud, camposDeDinero, createRegistry, defineAction, solicitudesPendientes } = sdk;

let base: Base;
let pool: Pool;
let admin: Awaited<ReturnType<Base["admin"]>>;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let agente: Actor;
let otroAgente: Actor;
let saldo = 0;
let comision = 0;
let falla = false;

const mover = (id: string) =>
  defineAction({
    id,
    descripcion: "Mueve dinero de mentira.",
    permiso: "leer",
    confirmar: { monto: (e: { monto: number }) => e.monto + comision, estado: async () => ({ saldo }) },
    entrada: z.strictObject({ monto: z.number().int(), a: z.string(), datos: z.record(z.string(), z.unknown()).optional(), ...camposDeDinero }),
    salida: z.object({ hecho: z.boolean() }),
    ejemplo: () => ({ monto: 1, a: "x" }),
    async ejecutar({ tx }, e) {
      await tx.query("insert into movidas values ($1)", [e.monto]);
      await tx.query("select pg_sleep(0.05)");
      if (falla) throw new DomainError("invalido", "se cayó a la mitad");
      return { hecho: true };
    },
  });
const registro = createRegistry([mover("prueba.mover"), mover("prueba.pagar")]);
const ENTRADA = { monto: 600_000, a: "Beto" };

const llamar = (quien: Actor, entrada: object = ENTRADA, accion = "prueba.mover", con = sdk) => con.runAction(pool, registro, quien, accion, entrada) as Promise<{ hecho: boolean }>;
/** La llamada queda por aprobar: devuelve el id de su solicitud. */
async function pide(quien: Actor, entrada?: object, accion?: string): Promise<string> {
  const e = await llamar(quien, entrada, accion).then(() => assert.fail("pasó sin aprobación"), (x) => x);
  assert.ok(e instanceof DomainError && e.code === "invalido" && /necesita que una persona la apruebe/.test(e.message), String(e));
  return (e.detail as { solicitud: string }).solicitud;
}
const aprobar = (quien: Actor, id: string, si = true) => withActor(pool, quien, (tx) => aprobarSolicitud(tx, id, si));
const pendientes = (quien: Actor) => withActor(pool, quien, solicitudesPendientes);
const movidas = async () => (await admin.query("select count(*)::int as n from movidas")).rows[0].n as number;

async function llave(persona: Actor): Promise<Actor> {
  const { rows } = await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $2, 'nodo_xxxxx') returning id", [persona.userId, randomUUID()]);
  return { userId: persona.userId, keyId: rows[0].id };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  admin = await base.admin();
  await admin.query("create table movidas (monto bigint); grant insert on movidas to nodo_app");
  for (const [p, n] of [[ana, "ana"], [beto, "beto"]] as const) await withActor(pool, null, (tx) => tx.query("select app.register_user($1, $2, $2)", [p.userId, n]));
});
after(async () => {
  await admin?.end();
  await pool?.end();
  await base?.stop();
});
beforeEach(async () => {
  [saldo, comision, falla] = [1_000_000, 0, false];
  await admin.query("truncate movidas, approval_requests");
  agente = await llave(ana);
  otroAgente = await llave(ana);
});

test("la solicitud y su aprobación sobreviven a un reinicio y duran 3 días", async () => {
  const id = await pide(agente);
  const [p] = await pendientes(ana);
  assert.deepEqual([p!.solicitud, p!.accion, p!.monto, p!.entrada, p!.llave], [id, "prueba.mover", 600_000, ENTRADA, agente.keyId]);
  assert.ok(Math.abs(p!.vence.getTime() - Date.now() - 3 * 86_400_000) < 60_000);
  assert.equal(await aprobar(ana, id), true);
  // otro proceso: el mismo código cargado de nuevo no comparte memoria con este
  const reiniciado = (await import(`${new URL("../src/index.ts", import.meta.url).href}?reinicio`)) as typeof sdk;
  assert.notEqual(reiniciado.runAction, sdk.runAction);
  assert.deepEqual(await llamar(agente, ENTRADA, "prueba.mover", reiniciado), { hecho: true });
  assert.equal(await movidas(), 1);
});

test("otra llave, otra acción u otra entrada no gastan la aprobación", async () => {
  await aprobar(ana, await pide(agente));
  await pide(otroAgente);
  await pide(await llave(beto));
  await pide(agente, ENTRADA, "prueba.pagar");
  for (const cambio of [{ monto: 600_001 }, { a: "Beto " }, { datos: {} }, { datos: { nota: "x" } }]) await pide(agente, { ...ENTRADA, ...cambio });
  await pide({ userId: beto.userId, keyId: agente.keyId }).then(() => assert.fail("la llave de Ana a nombre de Beto"), () => {});
  assert.equal(await movidas(), 0);
  // la exacta sí, aunque llegue en otro orden y con una confirmación inventada
  assert.deepEqual(await llamar(agente, { a: "Beto", monto: 600_000, confirmacion: "x" }), { hecho: true });
});

test("solo su persona la ve, la aprueba o la rechaza; ni otra persona ni la propia llave", async () => {
  const id = await pide(agente);
  assert.deepEqual(await pendientes(beto), []);
  for (const quien of [beto, agente, otroAgente]) for (const si of [true, false]) assert.equal(await aprobar(quien, id, si), false);
  assert.equal(await pide(agente), id, "repetirla no la aprueba ni la duplica");
  // por SQL, con el rol de la aplicación: la llave no lee nada y nadie crea ni cambia una solicitud
  const sql = (quien: Actor, q: string) => withActor(pool, quien, (tx) => tx.query(q));
  assert.equal((await sql(agente, "select * from approval_requests")).rowCount, 0);
  assert.equal((await sql(agente, "update approval_requests set approved_at = now()")).rowCount, 0);
  const negado = (e: any) => e.code === "42501";
  for (const quien of [agente, ana]) {
    await assert.rejects(sql(quien, "update approval_requests set amount = 1"), negado);
    await assert.rejects(sql(quien, "update approval_requests set expires_at = 'infinity'"), negado);
    await assert.rejects(sql(quien, "insert into approval_requests select * from approval_requests"), negado);
  }
  assert.equal((await pendientes(ana)).length, 1);
  assert.equal(await aprobar(ana, id, false), true);
  assert.notEqual(await pide(agente), id, "rechazada, hay que pedirla de nuevo");
  assert.equal(await movidas(), 0);
});

test("una aprobación vale una sola vez, también con cinco llamadas a la vez", async () => {
  await aprobar(ana, await pide(agente));
  const r = await Promise.allSettled(Array.from({ length: 5 }, () => llamar(agente)));
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.ok(r.every((x) => x.status === "fulfilled" || /necesita que una persona/.test(x.reason.message)), JSON.stringify(r));
  assert.equal(await movidas(), 1);
  assert.equal((await pendientes(ana)).length, 1, "las otras cuatro dejaron una sola solicitud nueva");
});

test("si la acción falla no queda nada y la aprobación no se pierde", async () => {
  await aprobar(ana, await pide(agente));
  falla = true;
  await assert.rejects(llamar(agente), /se cayó a la mitad/);
  assert.equal(await movidas(), 0);
  falla = false;
  assert.deepEqual(await llamar(agente), { hecho: true });
  await pide(agente);
});

test("vencida no se ve, no se aprueba y no se gasta aunque ya estuviera aprobada; la limpieza la borra", async () => {
  const vencer = () => admin.query("update approval_requests set expires_at = now() - interval '1 second'");
  const id = await pide(agente);
  await vencer();
  assert.deepEqual(await pendientes(ana), []);
  assert.equal(await aprobar(ana, id), false);
  const nueva = await pide(agente);
  assert.notEqual(nueva, id);
  await aprobar(ana, nueva);
  await vencer();
  assert.notEqual(await pide(agente), nueva);
  await vencer();
  await withActor(pool, null, (tx) => tx.query("select app.prune_jobs(now())"));
  assert.equal((await admin.query("select 1 from approval_requests")).rowCount, 0);
  assert.equal(await movidas(), 0);
});

test("con la llave revocada o caducada no se aprueba ni se gasta", async () => {
  for (const muerte of ["revoked_at = now()", "expires_at = now() - interval '1 second'"]) {
    const a = await llave(ana);
    const [sin, con] = [await pide(a), await pide(a, { ...ENTRADA, a: "Caro" })];
    await aprobar(ana, con);
    await admin.query(`update agent_keys set ${muerte} where id = $1`, [a.keyId]);
    assert.equal((await pendientes(ana)).length, 0);
    assert.equal(await aprobar(ana, sin), false);
    await assert.rejects(llamar(a, { ...ENTRADA, a: "Caro" }), (e: any) => e.code === "sin_permiso");
  }
  assert.equal(await movidas(), 0);
});

test("si cambió el saldo o el monto desde que se pidió, no vale: nace otra que dice qué cambió y la vieja ya no se aprueba", async () => {
  const primera = await pide(agente);
  await aprobar(ana, primera);
  saldo = 700_000;
  const segunda = await pide(agente);
  assert.notEqual(segunda, primera);
  const [p] = await pendientes(ana);
  assert.deepEqual([p!.solicitud, p!.estado, p!.antes!.state], [segunda, { saldo: 700_000 }, { saldo: 1_000_000 }]);
  // la persona tenía en pantalla la segunda y el monto cambió por debajo: su «Aprobar» no vale para la tercera
  comision = 50_000;
  const tercera = await pide(agente);
  assert.equal(await aprobar(ana, segunda), false);
  assert.deepEqual([(await pendientes(ana))[0]!.monto, (await pendientes(ana))[0]!.antes!.amount], [650_000, 600_000]);
  assert.equal(await movidas(), 0);
  assert.equal(await aprobar(ana, tercera), true);
  assert.deepEqual(await llamar(agente), { hecho: true });
});

test("una llave que pide de más solo desplaza lo suyo, y lo último que pierde es lo aprobado", async () => {
  const ajena = await pide(otroAgente);
  const aprobada = await pide(agente);
  await aprobar(ana, aprobada);
  for (let i = 0; i < 25; i++) await pide(agente, { ...ENTRADA, a: `n${i}` });
  const lista = await pendientes(ana);
  assert.equal(lista.filter((p) => p.llave === agente.keyId).length, 19);
  assert.ok(lista.some((p) => p.solicitud === ajena));
  assert.deepEqual(await llamar(agente), { hecho: true });
});

test("lo que no cabe en pantalla se avisa: nada se esconde entre muchos campos", async () => {
  await pide(agente, { ...ENTRADA, datos: Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`c${i}`, i])) });
  assert.equal(((await pendientes(ana))[0]!.entrada.datos as Record<string, unknown>)["…"], "y 10 más");
});
