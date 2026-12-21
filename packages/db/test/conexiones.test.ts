import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, Llavero, type Tx, createPool, datosAsociados, newKeyToken, reencriptarConexiones, terminacion, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

const DENIED = "42501";
let base: Base;
let pool: pg.Pool;
const llavero = Llavero.efimero();
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let anaWs = "";
let area = "";
const SECRETO = "hevy-llave-de-prueba-9f3a-ABCD";

const one = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query(sql, params)).rows[0];
const denegado = (error: unknown) => (error as { code?: string }).code === DENIED;
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

/** Como lo hace la acción de conectar: una fila sin secreto y la función que lo guarda ya cifrado. */
async function conectar(persona: Actor, nombre: string, opciones: { sincroniza?: boolean; secreto?: string; ring?: Llavero } = {}): Promise<{ id: string; llave: string | null }> {
  const id = randomUUID();
  const ring = opciones.ring ?? llavero;
  const secreto = opciones.secreto ?? SECRETO;
  return withActor(pool, persona, async (tx) => {
    let llave: string | null = null;
    if (opciones.sincroniza) {
      llave = (await one(tx, "insert into agent_keys (user_id, name, kind) values ($1, $2, 'conector') returning id", [persona.userId, nombre])).id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [llave, area, anaWs]);
    }
    await tx.query("insert into connections (id, user_id, connector_id, name, area_id, key_id, settings, sync_every) values ($1, $2, 'hevy', $3, $4, $5, '{}', $6)", [id, persona.userId, nombre, opciones.sincroniza ? area : null, llave, opciones.sincroniza ? 30 : null]);
    const cifrado = ring.cifrar(secreto, datosAsociados(persona.userId, "hevy", id));
    await tx.query("select app.connection_set_secret($1, $2, $3, $4)", [id, cifrado.enc, cifrado.version, terminacion(secreto)]);
    return { id, llave };
  });
}

async function crearLlave(persona: Actor, nombre: string): Promise<string> {
  const llave = newKeyToken();
  return withActor(pool, persona, async (tx) => {
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, $4) returning id", [persona.userId, nombre, llave.hash, llave.prefix]);
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k.id, area, anaWs]);
    return k.id as string;
  });
}

const uso = (actor: Actor, id: string) => withActor(pool, actor, async (tx) => (await tx.query("select * from app.connection_use($1)", [id])).rows);
const permitir = (persona: Actor, llave: string, conexion: string) => withActor(pool, persona, (tx) => tx.query("insert into key_connections (key_id, connection_id, user_id) values ($1, $2, $3)", [llave, conexion, persona.userId]));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    anaWs = (await one(tx, "select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  await withActor(pool, ana, async (tx) => {
    area = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Salud') returning id", [anaWs])).id;
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("nodo_app no puede leer ni escribir la columna cifrada, ni con select *", async () => {
  const c = await conectar(ana, "Hevy lectura");
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select secret_enc from connections")), denegado);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select * from connections")), denegado);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select count(*) from connections where secret_enc is not null")), denegado);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update connections set secret_enc = null where id = $1", [c.id])), denegado);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update connections set last_four = 'xxxx' where id = $1", [c.id])), denegado);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("insert into connections (user_id, connector_id, name, secret_enc) values ($1, 'hevy', 'Otra', '\\x00')", [ana.userId])), denegado);
  // lo demás sí se ve, con los últimos 4 y la versión de la clave
  const fila = await withActor(pool, ana, (tx) => one(tx, "select name, last_four, secret_version, status from connections where id = $1", [c.id]));
  assert.deepEqual(fila, { name: "Hevy lectura", last_four: "ABCD", secret_version: llavero.version, status: "activa" });
  // y en la base el texto cifrado no contiene la llave
  const [cruda] = await sql("select secret_enc from connections where id = $1", [c.id]);
  assert.ok(!cruda.secret_enc.includes(Buffer.from("hevy-llave")));
});

test("una persona solo ve y usa las suyas, y las ajenas no existen para ella", async () => {
  const c = await conectar(ana, "Hevy aislada");
  assert.equal((await uso(ana, c.id)).length, 1);
  assert.equal((await uso(beto, c.id)).length, 0);
  assert.equal((await uso({ userId: randomUUID() }, c.id)).length, 0);
  assert.equal((await withActor(pool, null, (tx) => tx.query("select * from app.connection_use($1)", [c.id]))).rowCount, 0, "sin actor, nada");
  assert.equal(await withActor(pool, beto, async (tx) => Number((await one(tx, "select count(*) as n from connections")).n)), 0);
  assert.equal(await withActor(pool, beto, async (tx) => (await tx.query("update connections set tested_ok = true where id = $1", [c.id])).rowCount), 0);
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.connection_set_secret($1, '\\x00', 'v', 'xxxx')", [c.id])), (e) => (e as { code?: string }).code === "P0002");
  assert.equal(await withActor(pool, beto, async (tx) => (await one(tx, "select app.connection_wipe($1) as ok", [c.id])).ok), false);
  assert.equal(await withActor(pool, beto, async (tx) => (await one(tx, "select app.sync_now($1) as ok", [c.id])).ok), false);
});

test("una llave de agente solo usa una conexión si la persona se la dio; revocada o caducada, ni así", async () => {
  const c = await conectar(ana, "Hevy permiso");
  const otra = await conectar(ana, "Hevy otra");
  const llave = await crearLlave(ana, "agente");
  const agente: Actor = { userId: ana.userId, keyId: llave };

  assert.equal((await uso(agente, c.id)).length, 0, "por omisión, ninguna");
  assert.equal(await withActor(pool, agente, async (tx) => Number((await one(tx, "select count(*) as n from connections")).n)), 0);

  await permitir(ana, llave, c.id);
  assert.equal((await uso(agente, c.id)).length, 1);
  assert.equal((await uso(agente, otra.id)).length, 0, "el permiso es por conexión");
  assert.equal(await withActor(pool, agente, async (tx) => Number((await one(tx, "select count(*) as n from connections")).n)), 1);
  // el agente no administra: ni da permisos, ni cambia la conexión, ni la desconecta
  await assert.rejects(withActor(pool, agente, (tx) => tx.query("insert into key_connections (key_id, connection_id, user_id) values ($1, $2, $3)", [llave, otra.id, ana.userId])), denegado);
  assert.equal(await withActor(pool, agente, async (tx) => (await tx.query("delete from key_connections")).rowCount), 0);
  assert.equal(await withActor(pool, agente, async (tx) => (await tx.query("update connections set tested_ok = true")).rowCount), 0);
  await assert.rejects(withActor(pool, agente, (tx) => tx.query("select app.connection_wipe($1)", [c.id])), denegado);
  await assert.rejects(withActor(pool, agente, (tx) => tx.query("select app.connection_set_secret($1, '\\x00', 'v', 'xxxx')", [c.id])), denegado);

  // la llave de otra persona no puede recibir permiso sobre una conexión ajena
  const deBeto = await crearLlaveDeBeto();
  await assert.rejects(permitir(ana, deBeto, c.id), denegado);

  await sql("update agent_keys set expires_at = now() - interval '1 minute' where id = $1", [llave]);
  assert.equal((await uso(agente, c.id)).length, 0, "caducada");
  await sql("update agent_keys set expires_at = null, revoked_at = now() where id = $1", [llave]);
  assert.equal((await uso(agente, c.id)).length, 0, "revocada");
});

async function crearLlaveDeBeto(): Promise<string> {
  const llave = newKeyToken();
  return withActor(pool, beto, async (tx) => (await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'de-beto', 'llave', $2, $3) returning id", [beto.userId, llave.hash, llave.prefix])).id as string);
}

test("desconectar borra el secreto de verdad, revoca la llave del conector y quita los permisos", async () => {
  const c = await conectar(ana, "Hevy adiós", { sincroniza: true });
  const llave = await crearLlave(ana, "agente adiós");
  await permitir(ana, llave, c.id);
  assert.equal(await withActor(pool, ana, async (tx) => (await one(tx, "select app.connection_wipe($1) as ok", [c.id])).ok), true);

  const [fila] = await sql("select secret_enc, secret_version, last_four, status, disconnected_at, position from connections where id = $1", [c.id]);
  assert.deepEqual([fila.secret_enc, fila.secret_version, fila.last_four, fila.status, fila.position], [null, null, null, "desconectada", null]);
  assert.ok(fila.disconnected_at);
  assert.equal((await sql("select revoked_at from agent_keys where id = $1", [c.llave]))[0].revoked_at !== null, true);
  assert.equal((await sql("select count(*)::int as n from key_connections where connection_id = $1", [c.id]))[0].n, 0);
  assert.equal((await uso(ana, c.id)).length, 0);
  assert.equal(await withActor(pool, ana, async (tx) => (await one(tx, "select app.connection_wipe($1) as ok", [c.id])).ok), false, "una vez");
  // el nombre queda libre para volver a conectar
  await conectar(ana, "Hevy adiós");
});

test("un cifrado copiado a otra conexión no se abre: los datos asociados lo atan a su fila", async () => {
  const a = await conectar(ana, "Hevy A", { secreto: "llave-de-a-1111" });
  const b = await conectar(ana, "Hevy B", { secreto: "llave-de-b-2222" });
  const [copia] = await sql("select secret_enc, secret_version from connections where id = $1", [a.id]);
  await sql("update connections set secret_enc = $2, secret_version = $3 where id = $1", [b.id, copia.secret_enc, copia.secret_version]);
  const fila = (await uso(ana, b.id))[0];
  assert.throws(() => llavero.abrir(fila.out_secret, fila.out_version, datosAsociados(fila.out_user, fila.out_connector, fila.out_id)));
  const propia = (await uso(ana, a.id))[0];
  assert.equal(llavero.abrir(propia.out_secret, propia.out_version, datosAsociados(propia.out_user, propia.out_connector, propia.out_id)), "llave-de-a-1111");
});

test("rotar la clave: lo cifrado con la anterior se vuelve a cifrar con la nueva y cada fila dice con cuál", async () => {
  const claveVieja = randomBytes(32);
  const claveNueva = randomBytes(32);
  const c = await conectar(ana, "Hevy rotada 2", { secreto: "llave-rotada-8888", ring: new Llavero(claveVieja) });
  const ring = new Llavero(claveNueva, [claveVieja]);
  const r = await reencriptarConexiones(pool, ring);
  assert.ok(r.hechas >= 1);
  assert.equal((await sql("select secret_version from connections where id = $1", [c.id]))[0].secret_version, ring.version);
  const fila = (await uso(ana, c.id))[0];
  assert.equal(new Llavero(claveNueva).abrir(fila.out_secret, fila.out_version, datosAsociados(fila.out_user, fila.out_connector, fila.out_id)), "llave-rotada-8888");
  assert.equal((await reencriptarConexiones(pool, ring)).hechas, 0, "la segunda vez no hay nada que rotar");
  // las funciones de rotación no son para una persona
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select * from app.connections_to_rekey('x', $1, 10)", [randomUUID()])), denegado);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.connection_rekey($1, 'a', '\\x00', 'b')", [c.id])), denegado);
});

test("cada uso queda en el registro, con quién y cómo salió, y solo su dueña lo ve", async () => {
  const c = await conectar(ana, "Hevy usos");
  const llave = await crearLlave(ana, "agente usos");
  await permitir(ana, llave, c.id);
  const agente: Actor = { userId: ana.userId, keyId: llave };
  await withActor(pool, ana, (tx) => tx.query("select app.connection_log($1, 'contar_entrenos', 'lee', true, 200, 40, 120, null)", [c.id]));
  await withActor(pool, agente, (tx) => tx.query("select app.connection_log($1, 'crear', 'escribe', false, 500, 12, 0, 'http 500')", [c.id]));
  // la conexión es de otra persona: no deja nada
  await withActor(pool, beto, (tx) => tx.query("select app.connection_log($1, 'x', 'lee', true, 200, 1, 1, null)", [c.id]));

  const usos = await withActor(pool, ana, async (tx) => (await tx.query("select operation, effect, ok, status, key_id, error from connection_uses where connection_id = $1 order by at, id", [c.id])).rows);
  assert.deepEqual(usos.map((u) => [u.operation, u.ok, u.key_id === llave]), [["contar_entrenos", true, false], ["crear", false, true]]);
  assert.equal(await withActor(pool, agente, async (tx) => Number((await one(tx, "select count(*) as n from connection_uses")).n)), 0, "un agente no lee el registro");
  assert.equal(await withActor(pool, beto, async (tx) => Number((await one(tx, "select count(*) as n from connection_uses")).n)), 0);
  const cuentas = await withActor(pool, agente, (tx) => one(tx, "select * from app.connection_counts($1, now() - interval '1 minute', now() - interval '1 day')", [c.id]));
  assert.deepEqual(cuentas, { conn_minute: 2, conn_day: 2, key_minute: 1 });
});

test("las sincronizaciones se programan una por ventana y por conexión, y una conexión con error deja de programarse", async () => {
  const c = await conectar(ana, "Hevy sync", { sincroniza: true });
  await conectar(ana, "Hevy sin sync");
  const ahora = new Date("2026-12-14T10:00:00Z");
  const programar = (cuando = ahora) => withActor(pool, null, async (tx) => (await one(tx, "select app.schedule_sync_jobs($1) as n", [cuando])).n as number);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.schedule_sync_jobs(now())")), denegado);

  const hechos = await programar();
  assert.ok(hechos >= 1);
  const trabajos = await sql("select kind, user_id, key, state from jobs where key like $1", [`sync:${c.id}:%`]);
  assert.equal(trabajos.length, 1);
  assert.deepEqual([trabajos[0].kind, trabajos[0].user_id, trabajos[0].state], ["sincronizar", ana.userId, "pending"]);
  assert.equal(await programar(), 0, "ya hay uno en curso");
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", ["sync:%"]))[0].n >= 1, true);
  assert.equal((await sql("select count(*)::int as n from jobs j join connections c on j.key like 'sync:' || c.id::text || ':%' where c.name = 'Hevy sin sync'"))[0].n, 0, "sin llave de conector ni área no se programa");

  // la llave con la que actúa el trabajo es la de la conexión, y solo la ve el proceso de trabajos
  assert.equal(await withActor(pool, null, async (tx) => (await one(tx, "select app.sync_target($1, $2) as k", [c.id, ana.userId])).k), c.llave);
  assert.equal(await withActor(pool, null, async (tx) => (await one(tx, "select app.sync_target($1, $2) as k", [c.id, beto.userId])).k), null);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.sync_target($1, $2)", [c.id, ana.userId])), denegado);

  // cinco fallos seguidos la dejan con error y no se vuelve a programar; «sincronizar ahora» la reactiva
  const actor: Actor = { userId: ana.userId, keyId: c.llave! };
  for (let i = 0; i < 5; i++) await withActor(pool, actor, (tx) => tx.query("select app.connection_sync_result($1, false, null, 'el servicio respondió 500', 5)", [c.id]));
  const [caida] = await sql("select status, failures, last_error from connections where id = $1", [c.id]);
  assert.deepEqual([caida.status, caida.failures, caida.last_error], ["con_error", 5, "el servicio respondió 500"]);
  await sql("delete from jobs where key like $1", [`sync:${c.id}:%`]);
  assert.equal(await programar(new Date("2026-12-14T12:00:00Z")), 0);
  assert.equal(await withActor(pool, ana, async (tx) => (await one(tx, "select app.sync_now($1) as ok", [c.id])).ok), true);
  assert.equal((await sql("select status, failures from connections where id = $1", [c.id]))[0].status, "activa");
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", [`sync:${c.id}:ahora:%`]))[0].n, 1);

  // un éxito guarda la posición y la hora; con la cadencia por cumplir no se programa
  await withActor(pool, actor, (tx) => tx.query("select app.connection_sync_result($1, true, '{\"entrenos\": \"2026-12-14\"}'::jsonb, null, 5)", [c.id]));
  const [bien] = await sql("select status, position, last_sync_at from connections where id = $1", [c.id]);
  assert.deepEqual([bien.status, bien.position], ["activa", { entrenos: "2026-12-14" }]);
  assert.ok(bien.last_sync_at);
  await sql("delete from jobs where key like $1", [`sync:${c.id}:%`]);
  assert.equal(await programar(new Date(Date.now() + 60_000)), 0, "la cadencia de 30 minutos aún no se cumple");
});

test("renombrar cambia también el nombre de la llave del conector, y un nombre repetido se rechaza", async () => {
  const c = await conectar(ana, "Hevy nombre", { sincroniza: true });
  const otra = await conectar(ana, "Hevy ocupado");
  assert.equal(await withActor(pool, ana, async (tx) => (await one(tx, "select app.connection_rename($1, 'Hevy de Ana') as ok", [c.id])).ok), true);
  assert.equal((await sql("select name from agent_keys where id = $1", [c.llave]))[0].name, "Hevy de Ana");
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.connection_rename($1, 'hevy OCUPADO')", [c.id])), (e) => (e as { code?: string }).code === "23505");
  assert.equal(await withActor(pool, beto, async (tx) => (await one(tx, "select app.connection_rename($1, 'mía') as ok", [otra.id])).ok), false);
});

test("ninguna fila de la base lleva la llave en claro", async () => {
  const tablas = ["connections", "key_connections", "connection_uses", "agent_keys", "key_grants", "jobs", "ledger"];
  for (const tabla of tablas) {
    const texto = (await sql(`select coalesce(string_agg(t::text, ' '), '') as t from ${tabla} t`))[0].t as string;
    for (const secreto of [SECRETO, "llave-de-a-1111", "llave-rotada-8888"]) assert.ok(!texto.includes(secreto), `${tabla} no debe llevar «${secreto}»`);
  }
});

test("la base no deja atar una conexión a la llave o al área de otra persona, ni tocar una llave que no es de conector", async () => {
  // la llave de conector de Ana y un área de Ana no sirven en una conexión de Beto
  const de = await conectar(ana, "Hevy ataque ajeno", { sincroniza: true });
  const otra = (n: string, llave: string | null, areaId: string | null) =>
    withActor(pool, beto, (tx) => tx.query("insert into connections (user_id, connector_id, name, area_id, key_id, settings) values ($1, 'hevy', $2, $3, $4, '{}')", [beto.userId, n, areaId, llave]));
  await assert.rejects(otra("llave ajena", de.llave, null), (e) => (e as { code?: string }).code === "42501");
  await assert.rejects(otra("area ajena", null, area), (e) => (e as { code?: string }).code === "42501");
  // ni una llave propia que no es de conector
  const w = newKeyToken();
  const propia = await withActor(pool, beto, async (tx) => (await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'widget de beto', 'widget', $2, $3) returning id", [beto.userId, w.hash, w.prefix])).id as string);
  await assert.rejects(otra("llave que no es de conector", propia, null), (e) => (e as { code?: string }).code === "42501");
  // el disparador y las funciones solo tocan llaves de conector de la misma persona: con una fila armada a mano no revoca la llave común de otra
  const llaveAjena = await sql("select id from agent_keys where user_id = $1 and kind = 'widget'", [beto.userId]);
  await sql("insert into connections (user_id, connector_id, name, key_id, settings) values ($1, 'hevy', 'armada', $2, '{}')", [ana.userId, llaveAjena[0].id]);
  await sql("delete from connections where name = 'armada'");
  assert.equal((await sql("select revoked_at from agent_keys where id = $1", [llaveAjena[0].id]))[0].revoked_at, null, "la llave de otra persona no se revoca");
});
