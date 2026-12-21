import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, conectores, configurarConexiones } from "@nodo/nucleo";
import { createConnectorRegistry, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { type ConfigDeSync, sincronizarConexion } from "../src/sincronizar.ts";

// La sincronización de Hevy hacia el área de Salud contra un Hevy falso (sin llave real): el conector de la librería, con
// su cuerpo en el módulo de Salud. Las respuestas siguen la forma que el proyecto anterior ya leía; con una llave real
// falta comprobarlas a mano.
const LLAVE = "llave-de-hevy-falsa-7741";
let puerto = 0;
let servidor: http.Server;
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry([...acciones, ...accionesSalud]);
const anillo = Llavero.efimero();
const red = { esquemas: ["http"], puertos: [0], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 };
const hevyReal = conectores.find((c) => c.id === "hevy")!;
// el mismo conector de la librería, apuntando al servidor falso
const conectoresDePrueba = createConnectorRegistry([{ ...hevyReal, base: () => `http://api.hevyapp.com:${puerto}` }]);
const config = (): ConfigDeSync => ({ pool, conectores: conectoresDePrueba, llavero: anillo, red: { ...red, puertos: [puerto] } });

type Serie = { type?: string; weight_kg?: unknown; reps?: unknown; rpe?: unknown; duration_seconds?: unknown; distance_meters?: unknown };
interface Entreno { id: string; title: string; start_time: string; end_time?: string; exercises: { title: string; exercise_template_id?: string; sets: Serie[] }[] }
let entrenos: Entreno[] = [];
let eventos: unknown[] = [];
let estado = 200;
let llamadas: string[] = [];

const w1 = (): Entreno => ({
  id: "w1", title: "Pierna", start_time: "2026-12-10T18:00:00Z", end_time: "2026-12-10T18:55:00Z",
  exercises: [
    { title: "Sentadilla", exercise_template_id: "T1", sets: [{ type: "warmup", weight_kg: 60, reps: 10 }, { type: "normal", weight_kg: 100, reps: 5, rpe: 8 }, { type: "normal", weight_kg: 100, reps: "5" }] },
    { title: "Prensa", exercise_template_id: "T2", sets: [{ weight_kg: 150, reps: 10 }, { weight_kg: 150, reps: 10 }] },
    { title: "Plancha", sets: [{ duration_seconds: 60 }, {}] },
  ],
});
const w2 = (): Entreno => ({
  id: "w2", title: "Espalda", start_time: "2026-12-12T17:00:00Z", end_time: "2026-12-12T17:40:00Z",
  exercises: [
    { title: "Dominadas", exercise_template_id: "T3", sets: [{ reps: 8 }, { reps: 8 }, { weight_kg: 0, reps: 6 }] },
    { title: "Remo con barra", exercise_template_id: "T4", sets: [{ weight_kg: 60, reps: 8 }, { weight_kg: 60, reps: 8 }] },
  ],
});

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
  servidor = http.createServer((req, res) => {
    req.resume();
    const url = new URL(req.url!, "http://x");
    llamadas.push(`${url.pathname}?${url.searchParams.toString()}`);
    if (req.headers["api-key"] !== LLAVE) {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end("{}");
    }
    res.writeHead(estado, { "content-type": "application/json" });
    const page = Number(url.searchParams.get("page") ?? 1);
    const size = Number(url.searchParams.get("pageSize") ?? 10);
    if (url.pathname === "/v1/workouts") return res.end(JSON.stringify({ page, page_count: Math.max(1, Math.ceil(entrenos.length / size)), workouts: entrenos.slice((page - 1) * size, page * size) }));
    if (url.pathname === "/v1/workouts/events") return res.end(JSON.stringify({ page, page_count: Math.max(1, Math.ceil(eventos.length / size)), events: eventos.slice((page - 1) * size, page * size) }));
    res.end(JSON.stringify({ workout_count: entrenos.length }));
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  configurarConexiones({ llavero: anillo, registro: conectoresDePrueba, red: { ...red, puertos: [puerto] } });
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
  await new Promise((r) => servidor.close(r));
});

let contador = 0;
/** Un área de Salud y una conexión de Hevy que escribe en ella. */
async function montar(lista: Entreno[]) {
  const n = ++contador;
  entrenos = lista;
  eventos = [];
  estado = 200;
  llamadas = [];
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const { area, colecciones } = await correr(ana, "salud.crear_salud", { espacio, nombre: `Salud ${n}`, motivo: "prueba" });
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "hevy", nombre: `Hevy ${n}`, secreto: LLAVE, area });
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [conexion]);
  const actor: Actor = { userId: ana.userId, keyId: key_id };
  const cuenta = async (clave: string) => (await sql("select count(*)::int as n from records where collection_id = $1 and not archived", [colecciones[clave]]))[0].n as number;
  return { n, area, colecciones, conexion, actor, cuenta, nombre: `Hevy ${n}`, corrida: () => sincronizarConexion(config(), actor, conexion) };
}

test("primera corrida: 2 entrenos, 5 ejercicios y 11 series en un lote, con la autoría «Hevy · Ana»; la segunda no duplica nada", async () => {
  const m = await montar([w1(), w2()]);
  const r = await m.corrida();
  // 2 + 5 + 11 (la serie vacía de la plancha no es una serie): 6 de la pierna y 5 de la espalda
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [18, 0, 0]);
  assert.deepEqual([await m.cuenta("entrenos"), await m.cuenta("ejercicios"), await m.cuenta("series")], [2, 5, 11]);
  assert.equal(new Set((await sql("select batch from ledger where area_id = $1 and batch is not null", [m.area])).map((x) => x.batch)).size, 1, "un solo lote");
  const { renglones } = await correr(ana, "nucleo.ver_libro", { area: m.area, limite: 50 });
  const hechos = renglones.filter((x: any) => x.autor.llave === m.nombre);
  assert.ok(hechos.length >= 18 && hechos.every((x: any) => x.autor.persona === "Ana"), "«Hevy · Ana»");
  // la huella lleva la conexión y el id de Hevy; lo de dentro, su lugar
  const huellas = (await sql("select c.key, r.fingerprint from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key in ('entrenos','ejercicios') order by r.fingerprint", [m.area])).map((x) => x.fingerprint.replace(`conector:${m.conexion}:`, ""));
  assert.deepEqual(huellas, ["w1", "w1:0", "w1:1", "w1:2", "w2", "w2:0", "w2:1"]);
  const [e] = await sql("select data from records where collection_id = $1 and fingerprint = $2", [m.colecciones.entrenos, `conector:${m.conexion}:w1`]);
  assert.deepEqual({ fecha: e.data.fecha, actividad: e.data.actividad, tipo: e.data.tipo, minutos: e.data.minutos, inicio: e.data.inicio, origen: e.data.origen }, { fecha: "2026-12-10", actividad: "Pierna", tipo: "Fuerza", minutos: 55, inicio: "2026-12-10T18:00:00Z", origen: "hevy" });

  const otra = await m.corrida();
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados], [0, 0, 0]);
  assert.equal(await m.cuenta("series"), 11);

  // lo traído se calcula: 100×5 ×2 + 150×10 ×2 = 4000 y 60×8 ×2 = 960; el calentamiento y el peso corporal no mueven kilos
  const s = await correr(ana, "salud.resumen_salud", { area: m.area, hoy: "2026-12-13", campos: ["entrenamiento"] });
  assert.deepEqual([s.entrenamiento.esta_semana.sesiones, s.entrenamiento.esta_semana.volumen, s.entrenamiento.esta_semana.series, s.entrenamiento.esta_semana.minutos], [2, 4960, 10, 95]);
  assert.deepEqual(s.entrenamiento.records.map((x: any) => x.ejercicio).sort(), ["Prensa", "Remo con barra", "Sentadilla"]);
});

test("un cambio en Hevy se aplica con la versión leída, lo que quitó se archiva y lo que borró se archiva con todo lo suyo", async () => {
  const m = await montar([w1(), w2()]);
  await m.corrida();
  // Hevy cambia el título de la pierna y le quita la última serie de la prensa
  const cambiado = w1();
  cambiado.title = "Pierna pesada";
  cambiado.exercises[1]!.sets.pop();
  eventos = [{ type: "updated", workout: cambiado }];
  const r = await m.corrida();
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [0, 1, 1]);
  assert.deepEqual(llamadas.at(-1)?.startsWith("/v1/workouts/events?"), true, "con la carga hecha pide solo los cambios");
  const [e] = await sql("select data, version from records where collection_id = $1 and fingerprint = $2", [m.colecciones.entrenos, `conector:${m.conexion}:w1`]);
  assert.deepEqual([e.data.actividad, e.version], ["Pierna pesada", 2]);
  assert.equal(await m.cuenta("series"), 10);
  const motivos = (await sql("select reason from ledger where area_id = $1 and batch = $2 order by id", [m.area, r.lote])).map((x) => x.reason).sort();
  assert.deepEqual(motivos, [`Cambiado en ${m.nombre}`, `Quitado en ${m.nombre}`]);
  // los mismos eventos otra vez: nada
  assert.deepEqual(Object.values(await m.corrida()).slice(0, 3), [0, 0, 0]);

  // Hevy borra la espalda: se archiva el entrenamiento con sus 2 ejercicios y 5 series, en un lote
  eventos = [{ type: "deleted", id: "w2", deleted_at: "2026-12-13T10:00:00Z" }];
  const b = await m.corrida();
  assert.deepEqual([b.creados, b.cambiados, b.archivados], [0, 0, 8]);
  assert.deepEqual([await m.cuenta("entrenos"), await m.cuenta("ejercicios"), await m.cuenta("series")], [1, 3, 5]);
  const [borrado] = await sql("select reason from ledger where area_id = $1 and batch = $2 and target_id = (select id from records where collection_id = $3 and fingerprint = $4)", [m.area, b.lote, m.colecciones.entrenos, `conector:${m.conexion}:w2`]);
  assert.equal(borrado.reason, `Borrado en ${m.nombre}`);
  // y borrarlo otra vez no hace nada ni resucita lo archivado
  assert.deepEqual(Object.values(await m.corrida()).slice(0, 3), [0, 0, 0]);
});

test("deshacer el lote de la primera corrida archiva todo lo traído, como cualquier carga", async () => {
  const m = await montar([w1(), w2()]);
  const r = await m.corrida();
  const { deshechos } = await correr(ana, "nucleo.deshacer_carga", { lote: r.lote, motivo: "no eran míos" });
  assert.equal(deshechos, 18);
  assert.deepEqual([await m.cuenta("entrenos"), await m.cuenta("ejercicios"), await m.cuenta("series")], [0, 0, 0]);
  // lo que la persona deshizo no se resucita aunque Hevy lo siga dando
  assert.deepEqual(Object.values(await m.corrida()).slice(0, 3), [0, 0, 0]);
});

test("una carga larga sigue por la página en que se quedó, y al terminar pide solo los cambios", async () => {
  const muchos = Array.from({ length: 65 }, (_, i) => ({ id: `m${i}`, title: `Entreno ${i}`, start_time: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}T${String(8 + Math.floor(i / 28)).padStart(2, "0")}:00:00Z`, exercises: [{ title: "Press", sets: [{ weight_kg: 50, reps: 10 }] }] }));
  const m = await montar(muchos);
  const uno = await m.corrida();
  assert.equal(uno.creados, 60 * 3, "6 páginas de 10");
  const { _ultima, ...posicion } = (await sql("select position from connections where id = $1", [m.conexion]))[0].position;
  assert.equal(_ultima.creados, 180);
  assert.deepEqual(posicion, { entrenos: { desde: null, pagina: 7, inicio: (await sql("select position->'entrenos'->>'inicio' as i from connections where id = $1", [m.conexion]))[0].i } });
  const dos = await m.corrida();
  assert.equal(dos.creados, 5 * 3);
  assert.equal(await m.cuenta("entrenos"), 65);
  const p = (await sql("select position from connections where id = $1", [m.conexion]))[0].position.entrenos;
  assert.deepEqual([typeof p.desde, p.pagina], ["string", 1]);
  llamadas = [];
  await m.corrida();
  assert.ok(llamadas.every((l) => l.startsWith("/v1/workouts/events?")));
});

test("lo que ya llegó de «yo» con su huella de Hevy se reconoce y no se duplica", async () => {
  const m = await montar([w1()]);
  // el entrenamiento y su primer ejercicio, como los deja la conversión de «yo»: con la huella que traían
  const previo = await withActor(pool, ana, async (tx) => {
    const e = await applyChange(tx, { collectionId: m.colecciones.entrenos!, change: { kind: "create", data: { fecha: "2026-12-10", actividad: "Pierna", tipo: "Fuerza", minutos: 50, origen: "hevy" } }, reason: "traído de yo", fingerprint: "hevy|w1" });
    await applyChange(tx, { collectionId: m.colecciones.ejercicios!, change: { kind: "create", data: { entreno: e.recordId, orden: 1, nombre: "Sentadilla", resumen_series: 3, resumen_volumen_kg: 1000 } }, reason: "traído de yo", fingerprint: "hevy|w1|0" });
    return e.recordId;
  });
  const r = await m.corrida();
  // se toman por suyos: el entrenamiento se corrige (50 → 55 min) y el ejercicio se completa; solo llega lo que faltaba
  assert.deepEqual([r.creados, r.cambiados], [8, 2]);
  assert.equal(await m.cuenta("entrenos"), 1);
  assert.equal(await m.cuenta("ejercicios"), 3);
  assert.equal((await sql("select id from records where fingerprint = 'hevy|w1' and not archived"))[0].id, previo);
});

test("si Hevy responde mal, la conexión anota el error sin datos y no escribe nada", async () => {
  const m = await montar([w1()]);
  estado = 500;
  await assert.rejects(m.corrida(), /el servicio respondió 500/);
  assert.equal(await m.cuenta("entrenos"), 0);
  assert.equal((await sql("select failures from connections where id = $1", [m.conexion]))[0].failures, 1);
  estado = 200;
  assert.equal((await m.corrida()).creados > 0, true);
});

test("un área que no es de Salud no recibe entrenamientos: la corrida falla con la causa y no escribe", async () => {
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const area = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Otra", motivo: "prueba" })).area;
  entrenos = [w1()];
  eventos = [];
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "hevy", nombre: "Hevy ajeno", secreto: LLAVE, area });
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [conexion]);
  await assert.rejects(sincronizarConexion(config(), { userId: ana.userId, keyId: key_id }, conexion), /no existe en el área/);
});

test("lo migrado de otra aplicación con el mismo origen e instante, sin el identificador de Hevy, se adopta: no tumba la corrida, no se duplica y no pisa lo que la persona editó", async () => {
  const m = await montar([w1(), w2()]);
  // como lo dejó la migración: origen «hevy», el mismo instante, otra huella y lo que la persona ya había corregido
  await withActor(pool, ana, async (tx) => {
    const e = await applyChange(tx, { collectionId: m.colecciones.entrenos!, change: { kind: "create", data: { fecha: "2026-12-10", actividad: "Mi pierna", tipo: "Fuerza", inicio: "2026-12-10T18:00:00Z", origen: "hevy" } }, reason: "migrado", fingerprint: "salud|abc123" });
    const x = await applyChange(tx, { collectionId: m.colecciones.ejercicios!, change: { kind: "create", data: { entreno: e.recordId, orden: 1, nombre: "Sentadilla" } }, reason: "migrado", fingerprint: "salud|abc123|0" });
    await applyChange(tx, { collectionId: m.colecciones.series!, change: { kind: "create", data: { ejercicio: x.recordId, orden: 1, tipo: "normal", peso_kg: 100, repeticiones: 5 } }, reason: "migrado", fingerprint: "salud|abc123|0|0" });
  });
  const r = await m.corrida();
  assert.ok(r.adoptados >= 3, `adoptó el entrenamiento, su ejercicio y su serie (${r.adoptados})`);
  assert.equal(r.saltados, 0);
  // w1 sigue siendo un solo entrenamiento y w2 llegó entero
  assert.deepEqual([await m.cuenta("entrenos"), await m.cuenta("ejercicios"), await m.cuenta("series")], [2, 5, 11]);
  const [e] = await sql("select data, version, fingerprint from records where collection_id = $1 and fingerprint = 'salud|abc123'", [m.colecciones.entrenos]);
  assert.equal(e.data.actividad, "Mi pierna", "lo que la persona editó no se pisa");
  assert.equal(e.data.minutos, 55, "lo que le faltaba se completa");
  // la segunda corrida no cambia nada y reconoce lo mismo
  const otra = await m.corrida();
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados, otra.saltados], [0, 0, 0, 0]);
  assert.deepEqual([await m.cuenta("entrenos"), await m.cuenta("ejercicios"), await m.cuenta("series")], [2, 5, 11]);
  // y la conexión muestra qué pasó
  const lista = await correr(ana, "nucleo.listar_conexiones", {});
  const c = lista.conexiones.find((x: any) => x.conexion === m.conexion);
  assert.deepEqual([c.ultima_corrida.saltados, c.ultima_corrida.creados], [0, 0]);
  assert.equal(typeof c.ultima_corrida.adoptados, "number");
});

test("un entrenamiento migrado sin hora de inicio se adopta por día y nombre en vez de crear otro; uno de otro nombre no se toca", async () => {
  const m = await montar([w1(), w2()]);
  await withActor(pool, ana, async (tx) => {
    await applyChange(tx, { collectionId: m.colecciones.entrenos!, change: { kind: "create", data: { fecha: "2026-12-10", actividad: "pierna", tipo: "Fuerza", origen: "hevy" } }, reason: "migrado", fingerprint: "salud|sin-hora-1" });
    await applyChange(tx, { collectionId: m.colecciones.entrenos!, change: { kind: "create", data: { fecha: "2026-12-12", actividad: "Natación", tipo: "Cardio", origen: "hevy" } }, reason: "migrado", fingerprint: "salud|sin-hora-2" });
  });
  const r = await m.corrida();
  assert.equal(r.adoptados, 1, "solo el de la pierna, que coincide en día y nombre");
  const filas = await sql("select data, fingerprint from records where collection_id = $1 and not archived order by data->>'fecha'", [m.colecciones.entrenos]);
  assert.equal(filas.length, 3, "la pierna adoptada, la espalda nueva y la natación intacta");
  const pierna = filas.find((x) => x.fingerprint === "salud|sin-hora-1")!;
  assert.equal(pierna.data.inicio, "2026-12-10T18:00:00Z");
  assert.equal(pierna.data.actividad, "pierna", "el nombre que ya tenía se queda");
  assert.equal((await m.corrida()).adoptados, 0);
  assert.equal(await m.cuenta("entrenos"), 3);
});
