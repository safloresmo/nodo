import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, catalogo, configurarConexiones, iniciarAutorizacion, terminarAutorizacion } from "@nodo/nucleo";
import { type ConnectorRegistry, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud, avisosSalud } from "@nodo/salud";
import { type ProveedorFalso, proveedorFalso } from "../../../packages/plugin-sdk/test/proveedor-falso.ts";
import { type ConfigDeSync, sincronizarConexion } from "../src/sincronizar.ts";

// La sincronización de Hevy con la autorización de OAuth: igual que con una llave, sin duplicar, renovando el token con la
// llave de la propia conexión y, si la autorización ya no sirve, pidiendo volver a autorizar. Hevy falso con su autorización.
const ORIGEN = "https://nodo.prueba.test";
let base: Base;
let pool: Pool;
let falso: ProveedorFalso;
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry([...acciones, ...accionesSalud]);
const anillo = Llavero.efimero();
const real = catalogo.get("hevy")!;
let conectores: ConnectorRegistry;
const config = (): ConfigDeSync => ({ pool, conectores, llavero: anillo, red: red() });
const red = () => ({ esquemas: ["http"], puertos: [falso.puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 });

const w1 = () => ({
  id: "w1", title: "Pierna", start_time: "2026-12-10T18:00:00Z", end_time: "2026-12-10T18:55:00Z",
  exercises: [{ title: "Sentadilla", exercise_template_id: "T1", sets: [{ type: "normal", weight_kg: 100, reps: 5 }, { type: "normal", weight_kg: 100, reps: 5 }] }, { title: "Prensa", exercise_template_id: "T2", sets: [{ weight_kg: 150, reps: 10 }] }],
});
const w2 = () => ({
  id: "w2", title: "Espalda", start_time: "2026-12-12T17:00:00Z", end_time: "2026-12-12T17:40:00Z",
  exercises: [{ title: "Dominadas", exercise_template_id: "T3", sets: [{ reps: 8 }, { reps: 8 }] }],
});
// 2 entrenos + 3 ejercicios + 5 series
const TOTAL = [2, 3, 5];

const correr = (actor: Actor, id: string, entrada: unknown): Promise<any> => runAction(pool, registro, actor, id, entrada);
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  falso = await proveedorFalso();
  conectores = new Map([["hevy", { ...real, base: () => `http://api.hevyapp.com:${falso.puerto}`, oauth2: { ...real.oauth2!, token: `http://hevy.test:${falso.puerto}/api/token` } }]]);
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  configurarConexiones({ llavero: anillo, registro: conectores, origen: ORIGEN, pool, red: red() });
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  await sql("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await correr(ana, "nucleo.configurar_aplicacion_de_api", { conector: "hevy", client_id: falso.clienteId, secreto: falso.secreto });
});
after(async () => {
  await pool?.end();
  await base?.stop();
  await falso.cerrar();
});

let contador = 0;
/** Un área de Salud nueva. */
async function area() {
  const n = ++contador;
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const { area, colecciones } = await correr(ana, "salud.crear_salud", { espacio, nombre: `Salud ${n}`, motivo: "prueba" });
  const cuenta = async (clave: string) => (await sql("select count(*)::int as n from records where collection_id = $1 and not archived", [colecciones[clave]]))[0].n as number;
  return { n, area, colecciones, cuenta, todo: async () => [await cuenta("entrenos"), await cuenta("ejercicios"), await cuenta("series")] };
}
/** Lo que hace la persona: ir a Hevy, aceptar y volver. Con `conexion`, vuelve a autorizar esa. */
async function autorizar(a: { area: string }, nombre: string, conexion?: string): Promise<string> {
  const { url } = await iniciarAutorizacion(pool, { userId: ana.userId, sesion: "s", conector: "hevy", nombre, area: conexion ? undefined : a.area, conexion });
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion: "s", consulta: new URLSearchParams({ code: falso.autorizar("ana"), state: new URL(url).searchParams.get("state")! }) });
  assert.equal(r.ok, true, r.mensaje);
  return (await sql("select id from connections where user_id = $1 and name = $2 and status <> 'desconectada'", [ana.userId, nombre]))[0].id;
}
const llaveDe = async (conexion: string): Promise<Actor> => ({ userId: ana.userId, keyId: (await sql("select key_id from connections where id = $1", [conexion]))[0].key_id });
const corrida = async (conexion: string) => sincronizarConexion(config(), await llaveDe(conexion), conexion);

test("con OAuth la sincronización trae lo mismo que con llave: un lote, la autoría de la conexión y nada de duplicados en la segunda corrida", async () => {
  falso.entrenos = [w1(), w2()];
  const a = await area();
  const c = await autorizar(a, `Hevy OAuth ${a.n}`);
  const r = await corrida(c);
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [10, 0, 0]);
  assert.deepEqual(await a.todo(), TOTAL);
  const otra = await corrida(c);
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados], [0, 0, 0]);
  assert.deepEqual(await a.todo(), TOTAL);
  const { renglones } = await correr(ana, "nucleo.ver_libro", { area: a.area, limite: 50 });
  assert.ok(renglones.filter((x: any) => x.autor.llave === `Hevy OAuth ${a.n}`).length >= 10);
  assert.equal((await sql("select status, last_error from connections where id = $1", [c]))[0].status, "activa");
});

test("pasar de llave a OAuth sobre la misma conexión no duplica nada", async () => {
  falso.entrenos = [w1(), w2()];
  const a = await area();
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "hevy", nombre: `Hevy llave ${a.n}`, secreto: falso.llave, area: a.area });
  assert.equal((await corrida(conexion)).creados, 10);
  await autorizar(a, `Hevy llave ${a.n}`, conexion);
  assert.equal((await sql("select credential from connections where id = $1", [conexion]))[0].credential, "oauth2");
  const r = await corrida(conexion);
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [0, 0, 0]);
  assert.deepEqual(await a.todo(), TOTAL);
});

test("una conexión de OAuth nueva en el área donde había una de llave (aunque esté desconectada) reconoce lo ya traído", async () => {
  falso.entrenos = [w1(), w2()];
  const a = await area();
  const { conexion: vieja } = await correr(ana, "nucleo.conectar_api", { conector: "hevy", nombre: `Hevy vieja ${a.n}`, secreto: falso.llave, area: a.area });
  assert.equal((await corrida(vieja)).creados, 10);
  await correr(ana, "nucleo.desconectar_conexion", { conexion: vieja });
  const nueva = await autorizar(a, `Hevy nueva ${a.n}`);
  assert.notEqual(nueva, vieja);
  const r = await corrida(nueva);
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [0, 0, 0], "no duplica");
  assert.deepEqual(await a.todo(), TOTAL);
  // lo que llegó de «yo» con su huella de Hevy también se reconoce con OAuth
  const b = await area();
  await withActor(pool, ana, async (tx) => {
    const { applyChange } = await import("@nodo/db");
    await applyChange(tx, { collectionId: b.colecciones.entrenos!, change: { kind: "create", data: { fecha: "2026-12-10", actividad: "Pierna", tipo: "Fuerza", minutos: 50, origen: "hevy" } }, reason: "traído de yo", fingerprint: "hevy|w1" });
  });
  const c = await autorizar(b, `Hevy yo ${b.n}`);
  const r2 = await corrida(c);
  assert.equal(await b.cuenta("entrenos"), 2, "w1 se reconoció y w2 llegó");
  assert.ok(r2.cambiados >= 1);
});

test("el token por caducar se renueva durante la corrida con la llave de la propia conexión", async () => {
  falso.entrenos = [w1()];
  falso.vida = 200;
  const a = await area();
  const c = await autorizar(a, `Hevy renueva ${a.n}`);
  falso.vida = 3600;
  const antes = falso.renovaciones;
  assert.equal((await corrida(c)).creados, 6);
  assert.equal(falso.renovaciones, antes + 1);
  // y ante un 401 en medio de la corrida
  falso.accesos.clear();
  const otra = await corrida(c);
  assert.equal(otra.creados, 0);
  assert.equal(falso.renovaciones, antes + 2);
});

test("si la autorización ya no sirve la corrida falla, la conexión pide volver a autorizar, no se programa y se avisa a la persona", async () => {
  falso.entrenos = [w1()];
  falso.vida = 200;
  const a = await area();
  const c = await autorizar(a, `Hevy revocada ${a.n}`);
  falso.vida = 3600;
  falso.refrescos.clear();
  falso.accesos.clear();
  await assert.rejects(corrida(c), /necesita volver a autorizarse/);
  const [f] = await sql("select status, secret_enc, failures, last_error from connections where id = $1", [c]);
  assert.deepEqual([f.status, f.secret_enc], ["reautorizar", null]);
  assert.match(f.last_error, /volver a autorizar|rechazó la renovación/);
  assert.equal(await a.cuenta("entrenos"), 0);
  assert.equal((await sql("select app.schedule_sync_jobs(now() + interval '3 days') as n"))[0].n >= 0, true);
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", [`sync:${c}:%`]))[0].n, 0);
  // el aviso de la mañana y «Hoy» lo dicen
  const pendientes = await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy: "2026-12-14" }));
  assert.deepEqual(pendientes.filter((p) => p.tipo === "conexion").map((p) => p.texto), [`Hevy revocada ${a.n} necesita volver a autorizarse`]);
  // volver a autorizar la deja trabajando otra vez, con lo que ya había
  await autorizar(a, `Hevy revocada ${a.n}`, c);
  assert.equal((await corrida(c)).creados, 6);
});
