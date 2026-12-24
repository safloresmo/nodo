import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import type pg from "pg";
import { type Actor, applyChange, createArea, createCollection, createPool, updateArea, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Eliminar un área (0012): archivar es reversible, eliminar borra todo lo del área y nada más, y la base
// no deja filas sueltas aunque una tabla nueva llegue después.

const DENIED = "42501";
const NOT_FOUND = "P0002";

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() }; // dueña de «Hogar»
const dani: Actor = { userId: randomUUID() }; // administradora, no dueña
const beto: Actor = { userId: randomUUID() }; // miembro con concesiones
const caro: Actor = { userId: randomUUID() }; // invitada a áreas sueltas
const eli: Actor = { userId: randomUUID() }; // otra cuenta, otro espacio
const ids = {} as Record<"hogar" | "casa" | "otra" | "finanzas" | "finanzas2" | "ajena" | "eliWs" | "llave" | "oauth" | "widgetKey" | "tablero", string>;

const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const invalido = (e: unknown) => e instanceof DomainError && e.code === "invalido";
const conLlave = (persona: Actor, keyId: string): Actor => ({ userId: persona.userId, keyId });
async function sql(texto: string, params: unknown[] = []) {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
}
const n = async (texto: string, params: unknown[] = []) => Number((await sql(`select count(*) as n from ${texto}`, params))[0].n);
const eliminar = (actor: Actor | null, area: string, nombre: string) => withActor(pool, actor, (tx) => tx.query("select app.delete_area($1, $2, 'prueba') as r", [area, nombre]));
let resumenCasa: Record<string, number> = {};
const tablasConArea = async () => (await sql("select table_name from information_schema.columns where table_schema = 'public' and column_name = 'area_id' order by 1")).map((r) => r.table_name as string);

/** Todo lo de un área, como filas de texto: dos fotos iguales son dos áreas idénticas. */
async function foto(area: string): Promise<Record<string, string>> {
  const salida: Record<string, string> = {};
  for (const t of await tablasConArea()) {
    // el libro crece con cada archivar y restaurar; se compara aparte
    salida[t] = (await sql(`select count(*) || ':' || coalesce(md5(string_agg(x::text, '' order by x::text)), '') as h from ${t} x where area_id = $1`, [area]))[0].h;
  }
  const a = (await sql("select workspace_id, module, name, position, archived from areas where id = $1", [area]))[0];
  salida.areas = JSON.stringify(a);
  return salida;
}

/** Datos de ejemplo en cada tabla que cuelga del área, más los accesos y los enlaces que la nombran. */
async function sembrar(area: string, ws: string, dueno: Actor, conAccesos: boolean) {
  const col = (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'compras', 'Compras', '{}') returning id", [ws, area]))[0].id as string;
  for (const cosa of ["huevo", "leche"]) await sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ws, area, col, JSON.stringify({ cosa }), dueno.userId]);
  const tablero = (await sql("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Súper', '{\"bloques\":[]}') returning id", [ws, area]))[0].id as string;
  const enlaceKey = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'enlace', $2, 'nodo_enlace') returning id", [dueno.userId, randomUUID()]))[0].id as string;
  const enlace = (await sql("insert into public_links (workspace_id, area_id, owner_id, dashboard_id, key_id, titulo, blocks) values ($1, $2, $3, $4, $5, 'Público', array['b']) returning id", [ws, area, dueno.userId, tablero, enlaceKey]))[0].id as string;
  await sql("insert into plantilla_enlaces (owner_id, workspace_id, area_id, token_hash, prefix, titulo, definicion, vista) values ($1, $2, $3, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'nodo_p_xxxxx', 'Plantilla', '{}', '{}')", [dueno.userId, ws, area]);
  // el enlace de una cuenta entre amigos y un aviso pendiente (cuelgan del registro del grupo y del área)
  const grupo = (await sql("select id from records where collection_id = $1 limit 1", [col]))[0].id as string;
  const enlaceAmigos = (await sql("insert into friend_links (workspace_id, area_id, owner_id, group_id, token_hash, prefix) values ($1, $2, $3, $4, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'nodo_c_xxxxx') returning id", [ws, area, dueno.userId, grupo]))[0].id as string;
  await sql("insert into friend_notices (workspace_id, area_id, link_id, group_id, from_n, to_n, amount) values ($1, $2, $3, $4, 2, 1, 500)", [ws, area, enlaceAmigos, grupo]);
  // lo que una persona anota de cómo se siente: cuelga de su área y cae con ella
  const sintoma = (await sql("insert into symptoms (user_id, area_id, name) values ($1, $2, 'Cansancio') returning id", [dueno.userId, area]))[0].id as string;
  await sql("insert into symptom_days (user_id, area_id, symptom_id, day, strength) values ($1, $2, $3, '2026-12-20', 1)", [dueno.userId, area, sintoma]);
  await sql("insert into mood_days (user_id, area_id, day, mood, note) values ($1, $2, '2026-12-20', 3, 'una nota')", [dueno.userId, area]);
  await sql("insert into mood_settings (user_id, area_id, reminder) values ($1, $2, true)", [dueno.userId, area]);
  // un gasto conectado con Finanzas y lo que la persona prefiere en el área (aquí no hace falta que sean de su módulo: se siembra sin disparadores)
  await sql(`set session_replication_role = 'replica'; insert into money_links (record_id, movement_id, area_id, finance_id, seen_record, seen_movement, created_by) select min(id::text)::uuid, max(id::text)::uuid, '${area}', '${area}', 1, 1, '${dueno.userId}' from records where collection_id = '${col}'`);
  await sql("insert into money_preferences (user_id, area_id, mode, finance_id) values ($1, $2, 'no', $2)", [dueno.userId, area]);
  const webhookKey = (await sql("insert into agent_keys (user_id, name, kind) values ($1, $2, 'webhook') returning id", [dueno.userId, randomUUID()]))[0].id as string;
  await sql("insert into approval_requests (user_id, key_id, area_id, action, input_hash, input, summary, amount, state) values ($1, $2, $3, 'finanzas.registrar_movimiento', repeat('a', 64), '{}', 'un gasto', 600000, 'null')", [dueno.userId, webhookKey, area]);
  const webhook = (await sql("insert into webhook_endpoints (user_id, workspace_id, area_id, key_id, nombre, url, eventos) values ($1, $2, $3, $4, 'Avisos', 'https://example.test/hook', array['creado']) returning id", [dueno.userId, ws, area, webhookKey]))[0].id as string;
  await sql("insert into webhook_deliveries (endpoint_id, clave, evento) values ($1, $2, 'creado')", [webhook, `prueba:${enlace}`]);
  const primero = (await sql("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, $2, $3, 'create', 'record', $4, 'alta') returning id", [ws, area, dueno.userId, randomUUID()]))[0].id;
  await sql("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason, undoes) values ($1, $2, $3, 'undo', 'record', $4, 'deshecho', $5)", [ws, area, dueno.userId, randomUUID(), primero]);
  await sql("insert into imported_ledger (workspace_id, area_id, source, source_id, at, actor_label, target_type, action, reason) values ($1, $2, 'yo', $3, now(), 'yo', 'record', 'create', 'importado')", [ws, area, randomUUID()]);
  if (!conAccesos) return { col, tablero };
  await sql("insert into area_al_dia (area_id, huella) values ($1, 'h')", [area]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read'), ($1, $2, $4, 'read')", [area, ws, beto.userId, caro.userId]);
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define'), ($4, $2, $3, 'read'), ($5, $2, $3, 'read')", [ids.llave, area, ws, ids.oauth, ids.widgetKey]);
  await sql("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'Mío', $5)", [ws, area, dueno.userId, tablero, ids.widgetKey]);
  // una conexión que trae datos a esta área: al eliminarla se borra con su secreto (sin llave de conector, para no cambiar el conteo de llaves)
  await sql("insert into connections (user_id, connector_id, name, area_id, sync_every, secret_enc, secret_version, last_four) values ($1, 'hevy', 'Hevy ' || left($2::uuid::text, 8), $2::uuid, 30, '\\x0102', 'v1', '1234')", [dueno.userId, area]);
  await sql("insert into oauth_requests (user_id, connector_id, state_hash, session_hash, back, area_id, expires_at) values ($1, 'hevy', md5($2::text), 'sesion', '/integraciones', $2::uuid, now() + interval '10 minutes')", [dueno.userId, area]);
  await sql("insert into access_invites (workspace_id, area_id, invited_by, invitee_username, role, level, expires_at) values ($1, $2, $3, 'nadie', 'member', 'read', now() + interval '1 day')", [ws, area, dueno.userId]);
  // una sesión de soporte limitada a esta área: al eliminarla se va con ella
  const concesion = (await sql("insert into support_grants (granted_by, workspace_id, area_id, expires_at) values ($1, $2, $3, now() + interval '1 hour') returning id", [dueno.userId, ws, area]))[0].id;
  await sql("insert into support_sessions (grant_id, workspace_id, area_id, operator_id, reason, expires_at) values ($1, $2, $3, $4, 'ayuda', now() + interval '1 hour')", [concesion, ws, area, dueno.userId]);
  return { col, tablero };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, nombre] of [[ana, "ana"], [dani, "dani"], [beto, "beto"], [caro, "caro"], [eli, "eli"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]);
  });
  ids.hogar = await withActor(pool, ana, async (tx) => (await tx.query("select app.create_workspace('Hogar') as ws")).rows[0].ws);
  ids.eliWs = (await sql("select id from workspaces where owner_id = $1", [eli.userId]))[0].id;
  await sql("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'admin', false), ($1, $3, 'member', false), ($1, $4, 'member', true)", [ids.hogar, dani.userId, beto.userId, caro.userId]);
  const area = async (ws: string, nombre: string, modulo = "libre") => (await sql("insert into areas (workspace_id, module, name) values ($1, $2, $3) returning id", [ws, modulo, nombre]))[0].id as string;
  ids.casa = await area(ids.hogar, "Casa");
  ids.otra = await area(ids.hogar, "Otra");
  ids.ajena = await area(ids.eliWs, "Ajena");
  // llaves de Ana: una llave, una conexión OAuth y un enlace de widget, todas con tope sobre Casa y sobre Otra
  const llave = async (nombre: string, tipo: string) =>
    (await sql(
      tipo === "oauth"
        ? "insert into agent_keys (user_id, name, kind, client_id) values ($1, $2, 'oauth', 'cliente') returning id"
        : "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, $3, $2, 'nodo_xxxxx') returning id",
      tipo === "oauth" ? [ana.userId, nombre] : [ana.userId, nombre, tipo],
    ))[0].id as string;
  ids.llave = await llave("llave-casa", "llave");
  ids.oauth = await llave("conexion", "oauth");
  ids.widgetKey = await llave("widget-casa", "widget");
  const casa = await sembrar(ids.casa, ids.hogar, ana, true);
  ids.tablero = casa.tablero;
  await sembrar(ids.otra, ids.hogar, ana, false);
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [ids.llave, ids.otra, ids.hogar]);
  await sembrar(ids.ajena, ids.eliWs, eli, false);
  // enlaces e invitaciones que nombran el área dentro de su JSON
  const nueva = (grants: unknown[]) => sql("insert into invitations (workspace_id, invited_by, role, grants, token_hash, expires_at) values ($1, $2, 'member', $3, $4, now() + interval '1 day') returning id", [ids.hogar, ana.userId, JSON.stringify(grants), randomUUID()]);
  await nueva([{ area: ids.casa, level: "read" }, { area: ids.otra, level: "read" }]);
  await nueva([{ area: ids.casa, level: "read" }]);
  await sql("insert into access_invites (workspace_id, invited_by, invitee_username, role, grants, expires_at) values ($1, $2, 'nadie2', 'member', $3, now() + interval '1 day')", [ids.hogar, ana.userId, JSON.stringify([{ area: ids.casa, level: "read" }, { area: ids.otra, level: "read" }])]);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("archivar y restaurar deja el área idéntica; mientras está archivada solo la ve quien administra", async () => {
  const antes = await foto(ids.casa);
  const verArea = (actor: Actor) => withActor(pool, actor, async (tx) => ({ areas: (await tx.query("select id from areas where id = $1", [ids.casa])).rowCount, registros: (await tx.query("select 1 from records where area_id = $1", [ids.casa])).rowCount, tableros: (await tx.query("select 1 from dashboards where area_id = $1", [ids.casa])).rowCount }));
  const viva = { areas: 1, registros: 2, tableros: 1 };
  const nada = { areas: 0, registros: 0, tableros: 0 };
  for (const actor of [ana, dani, beto, caro, conLlave(ana, ids.llave), conLlave(ana, ids.oauth), conLlave(ana, ids.widgetKey)]) assert.deepEqual(await verArea(actor), viva);

  await withActor(pool, ana, (tx) => updateArea(tx, { areaId: ids.casa, version: 1, reason: "archivada", archived: true }));
  const archivada = { ana: await verArea(ana), dani: await verArea(dani), beto: await verArea(beto), caro: await verArea(caro) };
  assert.deepEqual(archivada.ana, viva, "quien administra la sigue viendo para poder restaurarla");
  assert.deepEqual(archivada.dani, viva);
  assert.deepEqual(archivada.beto, nada, "un miembro con concesión ya no la ve");
  assert.deepEqual(archivada.caro, nada, "una persona invitada tampoco");
  for (const k of [ids.llave, ids.oauth, ids.widgetKey]) assert.deepEqual(await verArea(conLlave(ana, k)), nada, "ninguna llave, conexión ni widget la sirve");
  assert.equal(await n("key_grants where area_id = $1", [ids.casa]), 3, "los topes siguen: archivar no borra nada");

  await withActor(pool, ana, (tx) => updateArea(tx, { areaId: ids.casa, version: 2, reason: "restaurada", archived: false }));
  const { ledger: libroAntes, ...sinLibro } = antes;
  const { ledger: libroDespues, ...sinLibroDespues } = await foto(ids.casa);
  assert.deepEqual(sinLibroDespues, sinLibro, "mismas filas, mismos datos, mismos accesos");
  assert.equal(Number(libroDespues!.split(":")[0]), Number(libroAntes!.split(":")[0]) + 2, "el libro solo ganó el renglón de archivar y el de restaurar");
  for (const actor of [beto, caro, conLlave(ana, ids.llave), conLlave(ana, ids.oauth), conLlave(ana, ids.widgetKey)]) assert.deepEqual(await verArea(actor), viva);
  assert.equal((await sql("select version, archived from areas where id = $1", [ids.casa]))[0].archived, false);
});

test("quién no puede eliminar: un área viva, otro nombre, un administrador que no es dueño, un miembro, un invitado, una llave, una cuenta ajena o nadie", async () => {
  await assert.rejects(eliminar(ana, ids.casa, "Casa"), invalido, "sin archivar no se elimina");
  await withActor(pool, ana, (tx) => updateArea(tx, { areaId: ids.casa, version: 3, reason: "archivada", archived: true }));
  const intacto = await foto(ids.casa);
  await assert.rejects(eliminar(ana, ids.casa, "casa"), invalido, "el nombre debe coincidir");
  await assert.rejects(eliminar(ana, ids.casa, ""), invalido);
  await assert.rejects(eliminar(dani, ids.casa, "Casa"), code(DENIED), "administrar no basta: es del dueño");
  await assert.rejects(eliminar(beto, ids.casa, "Casa"), code(DENIED));
  await assert.rejects(eliminar(caro, ids.casa, "Casa"), code(DENIED));
  for (const k of [ids.llave, ids.oauth]) await assert.rejects(eliminar(conLlave(ana, k), ids.casa, "Casa"), code(DENIED), "ni el dueño con una llave");
  await assert.rejects(eliminar(eli, ids.casa, "Casa"), code(NOT_FOUND), "una cuenta ajena no sabe ni que existe");
  await assert.rejects(eliminar(null, ids.casa, "Casa"), code(DENIED));
  await assert.rejects(eliminar(ana, randomUUID(), "Casa"), code(NOT_FOUND));
  // nodo_app no tiene permiso de borrar el área por su cuenta, ni de leer ni escribir la lista de purgas
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from areas where id = $1", [ids.casa])), /permission denied/);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select * from purges")), /permission denied/);
  assert.deepEqual(await foto(ids.casa), intacto, "ninguna negativa tocó nada");
  assert.equal(await n("purges"), 0);
});

test("eliminar borra el área y todo lo suyo, y nada de otras áreas ni de otras cuentas", async () => {
  // cada tabla que cuelga de un área tiene datos de Casa: una tabla nueva sin sembrar falla aquí y obliga a cubrirla
  const tablas = await tablasConArea();
  for (const t of tablas) assert.ok((await n(`${t} where area_id = $1`, [ids.casa])) > 0, `«${t}» no tiene filas de ejemplo para el área: siembra una en sembrar() y comprueba que eliminar la borra`);
  const otraAntes = await foto(ids.otra);
  const ajenaAntes = await foto(ids.ajena);
  const entregas = (await sql("select d.id from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id where e.area_id = $1", [ids.casa])).map((d) => d.id as string);
  assert.ok(entregas.length > 0, "la fixture incluye entregas del área");
  const libro = await n("ledger where area_id = $1", [ids.casa]);
  const generales = { espacios: await n("workspaces"), miembros: await n("memberships"), perfiles: await n("profiles"), llaves: await n("agent_keys where id = any($1)", [[ids.llave, ids.oauth]]) };

  const resumen = (await eliminar(ana, ids.casa, "  Casa ")).rows[0].r;
  assert.deepEqual(resumen, { collections: 1, records: 2, dashboards: 1, notes: 0, widgets: 1, people: 2, keys: 2, invitations: 1, history: libro + 1 });
  resumenCasa = resumen;

  for (const t of tablas) assert.equal(await n(`${t} where area_id = $1`, [ids.casa]), 0, `«${t}» conserva filas del área eliminada`);
  assert.equal(await n("public_links where area_id = $1", [ids.casa]), 0, "el enlace público se borra con el área");
  assert.equal(await n("plantilla_enlaces where area_id = $1", [ids.casa]), 0, "la plantilla compartida se borra con el área");
  assert.equal(await n("area_al_dia where area_id = $1", [ids.casa]), 0, "la huella de la puesta al día se borra con el área");
  assert.equal(await n("webhook_endpoints where area_id = $1", [ids.casa]), 0, "el webhook se borra con el área");
  assert.equal(await n("webhook_deliveries where id = any($1)", [entregas]), 0, "las entregas se borran con el webhook");
  assert.equal(await n("areas where id = $1", [ids.casa]), 0);
  assert.deepEqual(await foto(ids.otra), otraAntes, "otra área del mismo espacio, intacta");
  assert.deepEqual(await foto(ids.ajena), ajenaAntes, "el área de otra cuenta, intacta");
  assert.deepEqual({ espacios: await n("workspaces"), miembros: await n("memberships"), perfiles: await n("profiles"), llaves: await n("agent_keys where id = any($1)", [[ids.llave, ids.oauth]]) }, generales);

  // el id del área no aparece en ninguna columna de ninguna tabla, salvo la constancia y el rastro histórico del libro y la lista de purgas
  const columnas = await sql(`select table_name as t, column_name as c from information_schema.columns
    where table_schema = 'public' and data_type in ('uuid', 'text', 'jsonb', 'character varying') order by 1, 2`);
  const restos: string[] = [];
  for (const { t, c } of columnas) {
    if (t === "ledger" || t === "purges" || t === "schema_migrations") continue;
    if ((await n(`${t} where ${c}::text like '%' || $1 || '%'`, [ids.casa])) > 0) restos.push(`${t}.${c}`);
  }
  assert.deepEqual(restos, [], "ninguna tabla guarda ya una referencia al área");
  assert.equal(await n("agent_keys k where k.kind = 'widget' and not exists (select 1 from widgets w where w.key_id = k.id)"), 0, "ningún widget suelto");
});

test("las llaves, conexiones, widgets e invitaciones que apuntaban al área dejan de servir y no quedan topes colgando", async () => {
  assert.equal(await n("agent_keys where id = $1", [ids.widgetKey]), 0, "la llave del widget se fue con él");
  assert.equal(await n("widgets where area_id = $1", [ids.casa]), 0);
  assert.equal(await n("key_grants where area_id = $1 or key_id = $2", [ids.casa, ids.widgetKey]), 0);
  assert.equal(await n("key_grants kg where not exists (select 1 from areas a where a.id = kg.area_id)"), 0);
  // la llave y la conexión siguen existiendo; la llave conserva su tope sobre Otra y ya no ve Casa
  assert.deepEqual((await sql("select area_id from key_grants where key_id = $1", [ids.llave])).map((r) => r.area_id), [ids.otra]);
  await withActor(pool, conLlave(ana, ids.llave), async (tx) => {
    assert.deepEqual((await tx.query("select id from areas order by id")).rows.map((r) => r.id), [ids.otra]);
    assert.equal((await tx.query("select 1 from records where area_id = $1", [ids.casa])).rowCount, 0);
  });
  await withActor(pool, conLlave(ana, ids.oauth), async (tx) => assert.equal((await tx.query("select 1 from areas")).rowCount, 0));
  await withActor(pool, beto, async (tx) => assert.deepEqual((await tx.query("select id from areas")).rows, []));

  // el enlace con dos áreas conserva la otra; el que solo tenía esta se cancela; la invitación por cuenta igual
  const enlaces = await sql("select grants, revoked_at is not null as cancelada from invitations order by created_at");
  assert.deepEqual(enlaces.map((e) => [e.grants.map((g: { area: string }) => g.area), e.cancelada]), [[[ids.otra], false], [[], true]]);
  const cuentas = await sql("select area_id, grants, revoked_at is not null as cancelada from access_invites order by created_at");
  assert.deepEqual(cuentas.map((c) => [c.area_id, c.grants.map((g: { area: string }) => g.area), c.cancelada]), [[null, [ids.otra], false]]);
});

test("queda la constancia a nivel de espacio, sin contenido, y la eliminación anotada en la lista de purgas", async () => {
  const filas = await sql("select * from ledger where target_id = $1", [ids.casa]);
  assert.deepEqual(filas.map((f) => [f.action, f.area_id, f.workspace_id, f.actor_user_id, f.reason]), [["delete_area", null, ids.hogar, ana.userId, "prueba"]]);
  assert.deepEqual(filas[0].before, { name: "Casa", module: "libre", ...resumenCasa });
  assert.equal(await n("ledger where area_id = $1", [ids.casa]), 0, "el libro del área se borró con ella");
  for (const palabra of ["huevo", "leche", "Súper", "compras"]) assert.ok(!JSON.stringify(filas).includes(palabra), `la constancia no guarda «${palabra}»`);
  // quien administra la ve; un miembro no
  assert.equal((await withActor(pool, dani, (tx) => tx.query("select 1 from ledger where action = 'delete_area'"))).rowCount, 1);
  assert.equal((await withActor(pool, beto, (tx) => tx.query("select 1 from ledger where action = 'delete_area'"))).rowCount, 0);
  assert.deepEqual((await sql("select kind, target_id from purges")).map((p) => [p.kind, p.target_id]), [["area", ids.casa]]);
  // una vez eliminada no hay nada que reintentar
  await assert.rejects(eliminar(ana, ids.casa, "Casa"), code(NOT_FOUND));
});

test("un área de Finanzas con movimientos, traspasos, cuotas e historial importado se elimina limpia", async () => {
  const moneda = { tipo: "texto", opciones: ["MXN", "USD"] };
  const esquemas: Record<string, object> = {
    cuentas: { campos: { nombre: { tipo: "texto", requerido: true }, clase: { tipo: "texto", requerido: true }, moneda: { ...moneda, requerido: true } } },
    movimientos: { campos: { fecha: { tipo: "fecha", requerido: true }, cuenta: { tipo: "relacion", coleccion: "cuentas", requerido: true }, importe: { tipo: "dinero", requerido: true, moneda_en: "moneda" }, moneda: { ...moneda, requerido: true }, concepto: { tipo: "texto", requerido: true }, clase: { tipo: "texto", requerido: true }, operacion: { tipo: "texto" } } },
  };
  const armar = (nombre: string) =>
    withActor(pool, ana, async (tx) => {
      const area = (await createArea(tx, { workspaceId: ids.hogar, name: nombre, module: "finanzas", reason: "prueba" })).id;
      const col: Record<string, string> = {};
      for (const [key, schema] of Object.entries(esquemas)) col[key] = (await createCollection(tx, { areaId: area, key, name: key, schema, reason: "prueba", ownerModule: "finanzas" })).id;
      const crear = (c: string, data: object, batch?: string) => applyChange(tx, { collectionId: c, change: { kind: "create", data: data as Record<string, unknown> }, reason: "prueba", unit: "centavos", ...(batch ? { batch } : {}) });
      const cuenta = async (nombre: string) => (await crear(col.cuentas!, { nombre, clase: "corriente", moneda: "MXN" })).recordId;
      const [a, b] = [await cuenta("A"), await cuenta("B")];
      await crear(col.movimientos!, { fecha: "2026-12-01", cuenta: a, importe: 100000, moneda: "MXN", concepto: "nómina", clase: "ingreso" });
      const op = randomUUID();
      await crear(col.movimientos!, { fecha: "2026-12-02", cuenta: a, importe: -30000, moneda: "MXN", concepto: "traspaso", clase: "traspaso", operacion: op }, op);
      await crear(col.movimientos!, { fecha: "2026-12-02", cuenta: b, importe: 30000, moneda: "MXN", concepto: "traspaso", clase: "traspaso", operacion: op }, op);
      await tx.query("insert into imported_ledger (workspace_id, area_id, source, source_id, record_id, at, actor_label, target_type, action, reason) values ($1, $2, 'yo', $3, $4, now(), 'yo', 'record', 'create', 'importado')", [ids.hogar, area, randomUUID(), a]);
      return area;
    });
  ids.finanzas = await armar("Finanzas");
  ids.finanzas2 = await armar("Finanzas de control");
  const saldos = async (area: string) => (await sql("select coalesce(sum((data->>'importe')::bigint), 0) as s, count(*) as n from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'movimientos'", [area]))[0];
  const control = { saldos: await saldos(ids.finanzas2), fotos: await foto(ids.finanzas2) };
  assert.deepEqual(await saldos(ids.finanzas), { s: "100000", n: "3" });

  await assert.rejects(eliminar(ana, ids.finanzas, "Finanzas"), invalido, "ni el dinero se elimina sin archivar");
  await withActor(pool, ana, (tx) => updateArea(tx, { areaId: ids.finanzas, version: 1, reason: "archivada", archived: true }));
  const resumen = (await eliminar(ana, ids.finanzas, "Finanzas")).rows[0].r;
  assert.deepEqual([resumen.collections, resumen.records], [2, 5]);
  assert.ok(resumen.history >= 6, "cuenta el libro del área y el historial importado");
  for (const t of await tablasConArea()) assert.equal(await n(`${t} where area_id = $1`, [ids.finanzas]), 0, t);
  assert.deepEqual({ saldos: await saldos(ids.finanzas2), fotos: await foto(ids.finanzas2) }, control, "la otra área de Finanzas conserva sus saldos y su historial");
  assert.equal(await n("purges"), 2);
});

test("lo que cuelga de un área tiene que caer con ella: toda llave foránea hacia áreas, colecciones, tableros o registros borra en cascada, salvo las que borra app.drop_area_widgets", async () => {
  const sinCascada = await sql(`
    select con.conrelid::regclass::text || ' -> ' || con.confrelid::regclass::text as fk
    from pg_constraint con
    where con.contype = 'f' and con.connamespace = 'public'::regnamespace and con.confdeltype <> 'c'
      and con.confrelid in ('public.areas'::regclass, 'public.collections'::regclass, 'public.dashboards'::regclass, 'public.records'::regclass)
    order by 1`);
  assert.deepEqual(sinCascada.map((r) => r.fk), ["widgets -> areas", "widgets -> dashboards"], "una tabla nueva que cuelga de un área debe declarar «on delete cascade» (0012) o borrarla en app.delete_area");
  // y toda tabla con area_id es del conjunto que la prueba de eliminación comprueba una por una
  assert.deepEqual(await tablasConArea(), ["access_invites", "approval_requests", "area_al_dia", "area_grants", "collections", "connections", "dashboards", "friend_links", "friend_notices", "imported_ledger", "key_grants", "ledger", "money_links", "money_preferences", "mood_days", "mood_settings", "oauth_requests", "plantilla_enlaces", "public_links", "records", "support_grants", "support_sessions", "symptom_days", "symptoms", "webhook_endpoints", "widgets"]);
});
