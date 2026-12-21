import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { configurarConexiones } from "@nodo/nucleo";
import { acciones } from "@nodo/nucleo";
import { type ConnectorDef, createConnectorRegistry, createRegistry, defineConnector, runAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { crearCola } from "../src/cola.ts";
import { type ConfigDeSync, manejadorDeSync, sincronizarConexion } from "../src/sincronizar.ts";

// Una sincronización de ejemplo con un conector de prueba: una báscula falsa que da pesajes. Prueba el mecanismo
// (huella, lote, autoría, cambios, borrados, fallos, cola); los conectores reales llegan con cada módulo.
const LLAVE = "llave-de-la-bascula-5588";
const HOST = "api.falsa.test";
let puerto = 0;
let servidor: http.Server;
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry(acciones);
const anillo = Llavero.efimero();
let respuesta: { estado: number; items: { id: string; fecha: string; kg: number; borrado?: boolean }[] } = { estado: 200, items: [] };
let peticiones = 0;

const bascula: ConnectorDef = defineConnector({
  id: "bascula",
  nombre: "Báscula",
  descripcion: "Una báscula de prueba",
  autorizacion: "llave",
  credencial: { tipo: "cabecera", nombre: "x-api-key" },
  base: () => `http://${HOST}:${puerto}`,
  dominios: [HOST],
  operaciones: { pesajes: { descripcion: "Los pesajes", efecto: "lee", metodo: "GET", ruta: "/v1/pesajes", entrada: z.strictObject({ desde: z.string().optional() }), respuesta: z.looseObject({ items: z.array(z.unknown()) }) } },
  escribe: { modulo: "libre", colecciones: ["pesajes"] },
  sincronizaciones: [
    {
      id: "pesajes",
      descripcion: "Trae los pesajes",
      cadaMinutos: 30,
      coleccion: "pesajes",
      traer: async ({ llamar, posicion }) => {
        const r = (await llamar("pesajes", posicion ? { desde: String(posicion) } : {})) as { items: { id: string; fecha: string; kg: number; borrado?: boolean }[] };
        return { registros: r.items.map((i) => ({ id: i.id, datos: { fecha: i.fecha, kg: i.kg }, archivado: i.borrado })), posicion: r.items.length };
      },
    },
  ],
});
const conectores = createConnectorRegistry([bascula]);
const red = { esquemas: ["http"], puertos: [0], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 };
const config = (): ConfigDeSync => ({ pool, conectores, llavero: anillo, red: { ...red, puertos: [puerto] } });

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
    peticiones++;
    req.resume();
    if (req.headers["x-api-key"] !== LLAVE) {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end("{}");
    }
    res.writeHead(respuesta.estado, { "content-type": "application/json" });
    res.end(JSON.stringify({ items: respuesta.items }));
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  configurarConexiones({ llavero: anillo, registro: conectores, red: { ...red, puertos: [puerto] } });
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
/** Un área con su colección de pesajes y una conexión de la báscula que escribe en ella. */
async function montar(items: typeof respuesta.items) {
  const n = ++contador;
  respuesta = { estado: 200, items };
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const area = (await correr(ana, "nucleo.crear_area", { espacio, nombre: `Salud ${n}`, motivo: "prueba" })).area;
  const coleccion = (await correr(ana, "nucleo.crear_coleccion", { area, clave: "pesajes", nombre: "Pesajes", campos: { fecha: { tipo: "texto", requerido: true }, kg: { tipo: "entero" } }, motivo: "prueba" })).coleccion;
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "bascula", nombre: `Báscula ${n}`, secreto: LLAVE, area });
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [conexion]);
  const actor: Actor = { userId: ana.userId, keyId: key_id };
  const registros = async (todos = false) => (await correr(ana, "nucleo.leer_registros", { coleccion, ...(todos ? { archivados: true } : {}) })).registros as { registro: string; datos: any; version: number; archivado?: boolean }[];
  return { n, area, coleccion, conexion, actor, registros, nombre: `Báscula ${n}` };
}

const dos = [{ id: "p1", fecha: "2026-12-10", kg: 80 }, { id: "p2", fecha: "2026-12-11", kg: 79 }];

test("la cola programa la sincronización una vez por turno, la corre como la persona y no vuelve a programarla hasta que toque", async () => {
  const m = await montar(dos);
  const cola = crearCola({ pool, manejadores: { sincronizar: manejadorDeSync(config()) } });
  assert.equal(await cola.programar(), 1);
  assert.equal(await cola.programar(), 0, "ya hay un trabajo en curso");
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", [`sync:${m.conexion}:%`]))[0].n, 1);

  const { hechos, fallidos } = await cola.procesar();
  assert.deepEqual([hechos, fallidos], [1, 0]);
  assert.equal((await m.registros()).length, 2);
  assert.equal((await sql("select state from jobs where key like $1", [`sync:${m.conexion}:%`]))[0].state, "done");
  assert.equal(await cola.programar(), 0, "se sincronizó hace un momento: aún no toca");

  // «sincronizar ahora» la adelanta
  await correr(ana, "nucleo.sincronizar_ahora", { conexion: m.conexion });
  assert.equal((await cola.procesar()).hechos, 1);

  // desconectada mientras esperaba: el trabajo no hace nada y no falla
  await correr(ana, "nucleo.sincronizar_ahora", { conexion: m.conexion });
  await correr(ana, "nucleo.desconectar_conexion", { conexion: m.conexion });
  const antes = peticiones;
  assert.deepEqual(await cola.procesar(), { hechos: 1, fallidos: 0 });
  assert.equal(peticiones, antes, "no llamó al servicio");
  await sql("update connections set status = status where id = $1", [m.conexion]);
});

test("la primera corrida trae los pesajes con la autoría de la conexión, en un lote, y se deshace como cualquier carga", async () => {
  const m = await montar(dos);
  const r = await sincronizarConexion(config(), m.actor, m.conexion);
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [2, 0, 0]);
  const registros = await m.registros();
  assert.deepEqual(registros.map((x) => x.datos).sort((a, b) => a.fecha.localeCompare(b.fecha)), [{ fecha: "2026-12-10", kg: 80 }, { fecha: "2026-12-11", kg: 79 }]);
  assert.deepEqual((await sql("select fingerprint from records where collection_id = $1 order by fingerprint", [m.coleccion])).map((f) => f.fingerprint), [`conector:${m.conexion}:p1`, `conector:${m.conexion}:p2`]);

  const { renglones } = await correr(ana, "nucleo.ver_libro", { area: m.area, limite: 20 });
  const altas = renglones.filter((x: any) => x.autor.llave === m.nombre);
  assert.equal(altas.length, 2);
  assert.ok(altas.every((x: any) => x.autor.persona === "Ana"), "«Báscula · Ana»");
  assert.equal(new Set((await sql("select batch from ledger where area_id = $1 and batch is not null", [m.area])).map((x) => x.batch)).size, 1, "un solo lote");
  assert.equal((await sql("select batch from ledger where area_id = $1 and batch = $2", [m.area, r.lote])).length, 2);

  const [{ position, last_sync_at, failures }] = await sql("select position, last_sync_at, failures from connections where id = $1", [m.conexion]);
  assert.deepEqual([{ pesajes: position.pesajes }, failures], [{ pesajes: 2 }, 0]);
  assert.equal(position._ultima.creados, 2, "la conexión guarda lo que pasó en la corrida");
  assert.ok(last_sync_at);

  await correr(ana, "nucleo.deshacer_carga", { lote: r.lote, motivo: "no eran míos" });
  assert.equal((await m.registros()).length, 0);
});

test("la segunda corrida no duplica nada; lo que el servicio corrige se aplica con la versión leída y lo que borra se archiva", async () => {
  const m = await montar(dos);
  await sincronizarConexion(config(), m.actor, m.conexion);
  const otra = await sincronizarConexion(config(), m.actor, m.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados], [0, 0, 0]);
  assert.equal((await m.registros()).length, 2);
  assert.equal((await m.registros()).every((x) => x.version === 1), true, "sin cambios, sin versiones nuevas");

  respuesta.items = [{ id: "p1", fecha: "2026-12-10", kg: 78 }, { id: "p2", fecha: "2026-12-11", kg: 79, borrado: true }];
  const cambio = await sincronizarConexion(config(), m.actor, m.conexion);
  assert.deepEqual([cambio.creados, cambio.cambiados, cambio.archivados], [0, 1, 1]);
  const vivos = await m.registros();
  assert.deepEqual(vivos.map((x) => [x.datos.kg, x.version]), [[78, 2]]);
  const motivos = (await sql("select reason from ledger where area_id = $1 and batch = $2 order by id", [m.area, cambio.lote])).map((x) => x.reason);
  assert.deepEqual(motivos.sort(), [`Borrado en ${m.nombre}`, `Cambiado en ${m.nombre}`].sort());

  // lo que la persona archivó no se resucita aunque el servicio lo siga dando
  await correr(ana, "nucleo.archivar_registro", { coleccion: m.coleccion, registro: vivos[0]!.registro, version: 2, motivo: "no lo quiero" });
  respuesta.items = [{ id: "p1", fecha: "2026-12-10", kg: 77 }];
  assert.deepEqual(Object.values(await sincronizarConexion(config(), m.actor, m.conexion)).slice(0, 3), [0, 0, 0]);
  assert.equal((await m.registros()).length, 0);
  // un servicio que da un id nuevo ya borrado no crea nada
  respuesta.items = [{ id: "p9", fecha: "2026-12-12", kg: 70, borrado: true }];
  assert.equal((await sincronizarConexion(config(), m.actor, m.conexion)).creados, 0);
});

test("si el servicio falla, la conexión anota el error sin datos, no escribe nada y tras cinco fallos queda con error y deja de programarse", async () => {
  const m = await montar(dos);
  respuesta.estado = 500;
  for (let i = 1; i <= 5; i++) {
    await assert.rejects(sincronizarConexion(config(), m.actor, m.conexion), /el servicio respondió 500/);
    const [c] = await sql("select status, failures, last_error from connections where id = $1", [m.conexion]);
    assert.deepEqual([c.status, c.failures, c.last_error], [i < 5 ? "activa" : "con_error", i, "el servicio respondió 500"]);
  }
  assert.equal((await m.registros()).length, 0);
  assert.equal((await sql("select position from connections where id = $1", [m.conexion]))[0].position, null);
  const { conexiones } = await correr(ana, "nucleo.listar_conexiones", {});
  assert.deepEqual(conexiones.filter((c: any) => c.conexion === m.conexion).map((c: any) => [c.estado, c.ultimo_error]), [["con_error", "el servicio respondió 500"]]);
  assert.equal((await sql("select app.schedule_sync_jobs(now() + interval '1 day') as n"))[0].n >= 0, true);
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", [`sync:${m.conexion}:%`]))[0].n, 0, "con error no se programa");

  // «sincronizar ahora» la reactiva y, con el servicio de vuelta, trae lo suyo
  respuesta.estado = 200;
  await correr(ana, "nucleo.sincronizar_ahora", { conexion: m.conexion });
  const cola = crearCola({ pool, manejadores: { sincronizar: manejadorDeSync(config()) } });
  assert.equal((await cola.procesar()).hechos >= 1, true);
  assert.equal((await m.registros()).length, 2);
  assert.equal((await sql("select status, failures, last_error from connections where id = $1", [m.conexion]))[0].status, "activa");
});

test("sin permiso en el área o con la colección borrada, la corrida falla entera y la posición no avanza", async () => {
  const m = await montar(dos);
  await sql("delete from key_grants where key_id = $1", [m.actor.keyId]);
  await assert.rejects(sincronizarConexion(config(), m.actor, m.conexion), /permiso/);
  assert.equal((await m.registros()).length, 0);
  assert.match((await sql("select last_error from connections where id = $1", [m.conexion]))[0].last_error, /permiso/);

  const n = await montar(dos);
  await sql("update collections set archived = true where id = $1", [n.coleccion]);
  await assert.rejects(sincronizarConexion(config(), n.actor, n.conexion), /no existe en el área/);
  assert.equal((await sql("select position from connections where id = $1", [n.conexion]))[0].position, null);
});

test("ni la llave de la conexión ni la de otra persona sirven para sincronizar una conexión ajena o desconectada", async () => {
  const m = await montar(dos);
  const ajeno: Actor = { userId: randomUUID(), keyId: m.actor.keyId };
  await assert.rejects(sincronizarConexion(config(), ajeno, m.conexion), /ya no se puede usar/);
  await correr(ana, "nucleo.desconectar_conexion", { conexion: m.conexion });
  await assert.rejects(sincronizarConexion(config(), m.actor, m.conexion), /ya no se puede usar/);
  assert.equal((await m.registros()).length, 0);
});

test("conectar un servicio que trae datos pide el área y da a la conexión su propia llave con tope de escritura solo en ella", async () => {
  await assert.rejects(correr(ana, "nucleo.conectar_api", { conector: "bascula", secreto: LLAVE }), (e: any) => e.code === "invalido");
  const m = await montar(dos);
  const [llave] = await sql("select k.kind, k.token_hash, k.revoked_at, (select count(*)::int from key_grants g where g.key_id = k.id) as topes, (select level from key_grants g where g.key_id = k.id) as nivel from agent_keys k where k.id = $1", [m.actor.keyId]);
  assert.deepEqual([llave.kind, llave.token_hash, llave.revoked_at, llave.topes, llave.nivel], ["conector", null, null, 1, "write"]);
  const { llaves } = await correr(ana, "nucleo.listar_llaves", {});
  assert.ok(!llaves.some((l: any) => l.llave === m.actor.keyId), "no es una llave de agente: no sale en la lista");
  const [c] = (await correr(ana, "nucleo.listar_conexiones", {})).conexiones.filter((x: any) => x.conexion === m.conexion);
  assert.deepEqual([c.sincroniza, c.area, c.nombre], [true, m.area, m.nombre]);
  // desconectar revoca esa llave
  await correr(ana, "nucleo.desconectar_conexion", { conexion: m.conexion });
  assert.notEqual((await sql("select revoked_at from agent_keys where id = $1", [m.actor.keyId]))[0].revoked_at, null);
});
