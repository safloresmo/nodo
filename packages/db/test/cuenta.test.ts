import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import type pg from "pg";
import { type Actor, createPool, findKeyByToken, hashKeyToken, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Borrar la cuenta (0019): lo que se pide, lo que se desactiva, lo que se lleva el borrado definitivo y lo que no se toca;
// exportar y acceso de soporte a nivel de base. El recorrido del catálogo completo (con el esquema de autenticación) vive
// en apps/api/test/cuenta-catalogo.test.ts.

const SENTINELA = "00000000-0000-0000-0000-00000000de1e";
const DENIED = "42501";

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() }; // la que se borra
const beto: Actor = { userId: randomUUID() }; // administrador de Hogar y dueño de Club
const caro: Actor = { userId: randomUUID() }; // invitada a Casa
const dani: Actor = { userId: randomUUID() }; // operadora
const omar: Actor = { userId: randomUUID() }; // operador único de otra instancia (otra base)
const eli: Actor = { userId: randomUUID() }; // nada que ver
const ids = {} as Record<"hogar" | "solo" | "club" | "personalAna" | "casa" | "mesa" | "diario" | "unica" | "cMesa" | "cCasa" | "cDiario" | "deAnaEnMesa" | "token" | "llave" | "oauth" | "widgetKey" | "conexion" | "otraHogar", string>;

const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const invalido = (e: unknown) => e instanceof DomainError && e.code === "invalido";
async function sql<T = any>(texto: string, params: unknown[] = []): Promise<T[]> {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
}
const n = async (texto: string, params: unknown[] = []) => Number((await sql(`select count(*) as n from ${texto}`, params))[0].n);
const como = <T>(actor: Actor | null, fn: (tx: pg.PoolClient) => Promise<T>) => withActor(pool, actor, fn);
const pedir = (actor: Actor, plan: unknown[] = []) => como(actor, (tx) => tx.query("select app.request_account_deletion($1::jsonb) as due", [JSON.stringify(plan)]));
const purgar = (user: string, ahora: Date) => como(null, async (tx) => (await tx.query("select app.purge_account($1, $2) as hecho", [user, ahora])).rows[0].hecho as boolean);
const enTreintaYUno = new Date(Date.now() + 31 * 86_400_000);

/** Todas las columnas del esquema público que apuntan a una persona (llave foránea a profiles). */
const columnasDePersona = async () =>
  (await sql(`select conrelid::regclass::text as t, a.attname as c from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
              where k.contype = 'f' and k.confrelid = 'public.profiles'::regclass and k.connamespace = 'public'::regnamespace order by 1, 2`)) as { t: string; c: string }[];

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await como(null, async (tx) => {
    for (const [a, nombre] of [[ana, "ana"], [beto, "beto"], [caro, "caro"], [dani, "dani"], [omar, "omar"], [eli, "eli"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]);
  });
  await sql("update profiles set is_operator = true where user_id = any ($1)", [[dani.userId, omar.userId]]);
  // Hogar: de Ana, con Beto administrando y Caro invitada a Casa. «Solo»: de Ana y de nadie más. Club: de Beto, con Ana dentro.
  ids.hogar = await como(ana, async (tx) => (await tx.query("select app.create_workspace('Hogar') as ws")).rows[0].ws);
  ids.solo = await como(ana, async (tx) => (await tx.query("select app.create_workspace('Solo') as ws")).rows[0].ws);
  ids.club = await como(beto, async (tx) => (await tx.query("select app.create_workspace('Club') as ws")).rows[0].ws);
  ids.personalAna = (await sql("select id from workspaces where owner_id = $1 and kind = 'personal'", [ana.userId]))[0].id;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [ids.hogar, beto.userId]);
  await sql("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [ids.hogar, caro.userId]);
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.club, ana.userId]);
  const area = async (ws: string, nombre: string) => (await sql("insert into areas (workspace_id, module, name) values ($1, 'libre', $2) returning id", [ws, nombre]))[0].id as string;
  ids.casa = await area(ids.hogar, "Casa");
  ids.mesa = await area(ids.club, "Mesa");
  ids.diario = await area(ids.personalAna, "Diario");
  ids.unica = await area(ids.solo, "Única");
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read'), ($4, $5, $6, 'write')", [ids.casa, ids.hogar, caro.userId, ids.mesa, ids.club, ana.userId]);
  const coleccion = async (a: string, ws: string) => (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', '{}') returning id", [ws, a]))[0].id as string;
  ids.cMesa = await coleccion(ids.mesa, ids.club);
  ids.cCasa = await coleccion(ids.casa, ids.hogar);
  ids.cDiario = await coleccion(ids.diario, ids.personalAna);
  const registro = (c: string, a: string, ws: string, por: Actor, cosa: string) => sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, a, c, JSON.stringify({ cosa }), por.userId]);
  ids.deAnaEnMesa = (await registro(ids.cMesa, ids.mesa, ids.club, ana, "ficha de Ana"))[0].id;
  await registro(ids.cMesa, ids.mesa, ids.club, beto, "ficha de Beto");
  await registro(ids.cCasa, ids.casa, ids.hogar, ana, "leche");
  await registro(ids.cDiario, ids.diario, ids.personalAna, ana, "mi diario");
  // el libro: lo que Ana hizo en Club (con su id dentro del JSON), y que Beto la invitó
  await sql("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, $3, 'create', 'record', $4, $5, 'ficha')", [ids.club, ids.mesa, ana.userId, ids.deAnaEnMesa, JSON.stringify({ cosa: "ficha de Ana", responsable: ana.userId })]);
  await sql("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, null, $2, 'invite_user', 'invitation', $3, $4, 'invita')", [ids.club, beto.userId, randomUUID(), JSON.stringify({ para: "ana", area: null })]);
  await sql("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, null, $2, 'add_member', 'member', $3, 'entra')", [ids.club, beto.userId, ana.userId]);
  // llaves, widget, conexión, avisos y trabajos de Ana
  const llave = async (nombre: string, tipo: "llave" | "widget" | "oauth", token: string = randomUUID()) =>
    (await sql(
      tipo === "oauth"
        ? "insert into agent_keys (user_id, name, kind, client_id) values ($1, $2, 'oauth', 'cliente') returning id"
        : "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, $3, $4, 'nodo_xxxxx') returning id",
      tipo === "oauth" ? [ana.userId, nombre] : [ana.userId, nombre, tipo, hashKeyToken(token)],
    ))[0].id as string;
  ids.token = `nodo_${"a".repeat(40)}`;
  ids.llave = await llave("llave", "llave", ids.token);
  ids.oauth = await llave("conexion", "oauth");
  ids.widgetKey = await llave("widget", "widget", `nodo_w_${"b".repeat(40)}`);
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write'), ($1, $4, $5, 'read'), ($6, $4, $5, 'read')", [ids.llave, ids.mesa, ids.club, ids.casa, ids.hogar, ids.widgetKey]);
  // una llave de Ana dejó un renglón en el libro de Club: debe seguir ahí, sin la llave
  await sql("insert into ledger (workspace_id, area_id, actor_user_id, key_id, action, target_type, target_id, reason) values ($1, $2, $3, $4, 'create', 'record', $5, 'por llave')", [ids.club, ids.mesa, ana.userId, ids.llave, randomUUID()]);
  const tablero = (await sql("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Hoy', '{\"bloques\":[]}') returning id", [ids.hogar, ids.casa]))[0].id;
  await sql("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'W', $5)", [ids.hogar, ids.casa, ana.userId, tablero, ids.widgetKey]);
  ids.conexion = (await sql("insert into connections (user_id, connector_id, name, area_id, sync_every, secret_enc, secret_version, last_four) values ($1, 'hevy', 'Hevy', $2, 30, '\\x0102', 'v1', '1234') returning id", [ana.userId, ids.mesa]))[0].id;
  await sql("insert into connection_uses (connection_id, user_id, operation, effect, ok) values ($1, $2, 'listar', 'lee', true)", [ids.conexion, ana.userId]);
  await sql("insert into key_connections (key_id, connection_id, user_id) values ($1, $2, $3)", [ids.llave, ids.conexion, ana.userId]);
  await sql("insert into approval_requests (user_id, key_id, area_id, action, input_hash, input, summary, amount, state) values ($1, $2, $3, 'casa.registrar_gasto', repeat('a', 64), '{}', 'un gasto', 600000, 'null')", [ana.userId, ids.llave, ids.mesa]);
  await sql("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push.ejemplo/ana', $2, $3)", [ana.userId, "p".repeat(87), "a".repeat(22)]);
  await sql("insert into notification_settings (user_id) values ($1)", [ana.userId]);
  await sql("insert into area_order (user_id) values ($1)", [ana.userId]);
  await sql("insert into day_plans (user_id, day, items, note) values ($1, '2026-12-22', '[{\"id\":\"a\",\"texto\":\"Comprar macetas\"}]', 'Un día tranquilo')", [ana.userId]);
  await sql("insert into documents (user_id, kind, name, expires_on) values ($1, 'licencia', 'Licencia', '2027-01-10')", [ana.userId]);
  await sql("with p as (insert into gift_people (user_id, name) values ($1, 'Elena') returning id), d as (insert into gift_dates (user_id, recipient_id, kind, month, day) select $1, id, 'cumple', 1, 6 from p), i as (insert into gift_ideas (user_id, recipient_id, name) select $1, id, 'Tetera' from p) insert into gift_budgets (user_id, recipient_id, year, amount_cents) select $1, id, 2027, 150000 from p", [ana.userId]);
  // Personas: todo cuelga del perfil y cada apunte de su persona
  await sql("with p as (insert into people (user_id, name) values ($1, 'Mamá') returning id), t as (insert into people_talks (user_id, person_id, on_day) select $1, id, '2026-12-01' from p), n as (insert into people_notes (user_id, person_id, kind, body) select $1, id, 'gusta', 'el café' from p), l as (insert into people_links (user_id, person_id, kind, ref) select $1, id, 'regalos', '{\"id\": \"x\"}' from p) insert into people_settings (user_id, open_to_keys) values ($1, true)", [ana.userId]);
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, 1, '\\x01') on conflict do nothing", ["d".repeat(64)]);
  await sql("insert into gift_photos (ref_id, user_id, huella) select id, user_id, $2 from gift_people where user_id = $1", [ana.userId, "d".repeat(64)]);
  // Recuerdos: la línea de un día, su foto y el ajuste
  await sql("with m as (insert into memories (user_id, day, body) values ($1, '2026-12-01', 'comimos en casa') returning id) insert into memory_photos (memory_id, user_id, huella) select id, $1, $2 from m", [ana.userId, "d".repeat(64)]);
  await sql("insert into memory_settings (user_id, open_to_keys) values ($1, true)", [ana.userId]);
  await sql("insert into jobs (kind, user_id, key) values ('resumen', $1, 'resumen:2026-12-14'), ('logo', $1, 'logo:visa.com')", [ana.userId]);
  // invitaciones que hizo, y una que le hicieron
  await sql("insert into invitations (workspace_id, invited_by, role, grants, token_hash, expires_at) values ($1, $2, 'member', '[]', $3, now() + interval '1 day')", [ids.hogar, ana.userId, randomUUID()]);
  await sql("insert into invitations (workspace_id, invited_by, accepted_by, accepted_at, role, grants, token_hash, expires_at) values ($1, $2, $3, now(), 'member', '[]', $4, now() + interval '1 day')", [ids.hogar, ana.userId, caro.userId, randomUUID()]);
  await sql("insert into access_invites (workspace_id, invited_by, invitee_username, invitee_id, role, grants, expires_at) values ($1, $2, 'beto', $3, 'member', '[]', now() + interval '1 day')", [ids.hogar, ana.userId, beto.userId]);
  await sql("insert into access_invites (workspace_id, invited_by, invitee_username, invitee_id, role, grants, expires_at) values ($1, $2, 'ana', $3, 'member', '[]', now() + interval '1 day')", [ids.club, beto.userId, ana.userId]);
  await sql("insert into instance_invites (code_hash, created_by, expires_at) values ('h', $1, now() + interval '1 day')", [dani.userId]);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("pedir el borrado exige decidir qué pasa con el espacio compartido con más gente, y solo acepta lo que es suyo", async () => {
  await assert.rejects(pedir(ana), (e) => invalido(e) && /Hogar/.test((e as Error).message), "Hogar tiene a Beto: hay que decidir");
  await assert.rejects(pedir(ana, [{ espacio: ids.hogar, accion: "transferir", a: caro.userId }]), invalido, "una invitada a áreas sueltas no es dueña posible");
  await assert.rejects(pedir(ana, [{ espacio: ids.hogar, accion: "transferir", a: eli.userId }]), invalido, "alguien de fuera tampoco");
  await assert.rejects(pedir(ana, [{ espacio: ids.hogar, accion: "quizá" }]), invalido);
  await assert.rejects(pedir(ana, [{ espacio: ids.club, accion: "eliminar" }, { espacio: ids.hogar, accion: "eliminar" }]), invalido, "Club es de Beto");
  assert.equal(await n("profiles where deletion_requested_at is not null"), 0, "nada de lo anterior dejó rastro");
  await assert.rejects(pedir({ userId: ana.userId, keyId: ids.llave }), code(DENIED), "una llave no pide borrar una cuenta");
  assert.equal(await n("ledger where action = 'transfer'"), 0);
});

test("pedir el borrado desactiva la cuenta: ninguna llave, conexión OAuth ni widget sirve, no hay avisos ni trabajos, y se puede cancelar", async () => {
  assert.ok(await findKeyByToken(pool, ids.token), "antes de pedirlo la llave sirve");
  const due = (await pedir(ana, [{ espacio: ids.hogar, accion: "transferir", a: beto.userId }])).rows[0].due as Date;
  const dias = (due.getTime() - Date.now()) / 86_400_000;
  assert.ok(dias > 29.9 && dias < 30.1, "el plazo es de 30 días");
  assert.equal(await findKeyByToken(pool, ids.token), null, "la llave ya no entra");
  assert.equal((await como(null, (tx) => tx.query("select * from app.oauth_key_for($1, 'cliente')", [ana.userId]))).rows[0].oauth_key_for, null);
  assert.equal((await como(null, (tx) => tx.query("select * from app.widget_for_token($1)", [hashKeyToken(`nodo_w_${"b".repeat(40)}`)]))).rowCount, 0);
  assert.equal((await como(null, (tx) => tx.query("select * from app.due_notifications(now())"))).rows.some((r) => r.user_id === ana.userId), false);
  assert.equal(await n("jobs where user_id = $1 and run_at <> 'infinity' and kind <> 'exportar'", [ana.userId]), 0, "sus trabajos esperan");
  assert.equal((await como(null, (tx) => tx.query("select * from app.claim_jobs(now() + interval '1 year', 50, '5 minutes', array['resumen','logo'])"))).rowCount, 0, "y nadie los toma");
  assert.equal((await como(ana, (tx) => tx.query("select * from app.account_state()"))).rows[0].purge_at.getTime(), due.getTime());
  await assert.rejects(pedir(ana), invalido, "no se pide dos veces");

  // la propiedad de Hogar pasó a Beto en el acto; «Solo» espera su borrado
  assert.equal((await sql("select owner_id from workspaces where id = $1", [ids.hogar]))[0].owner_id, beto.userId);
  assert.deepEqual((await sql("select deletion_workspaces from profiles where user_id = $1", [ana.userId]))[0].deletion_workspaces, [ids.solo]);

  assert.equal(await como(ana, async (tx) => (await tx.query("select app.cancel_account_deletion() as ok")).rows[0].ok), true);
  assert.ok(await findKeyByToken(pool, ids.token), "cancelar devuelve la llave");
  assert.equal(await n("jobs where user_id = $1 and run_at = 'infinity'", [ana.userId]), 0);
  assert.equal(await como(ana, async (tx) => (await tx.query("select app.cancel_account_deletion() as ok")).rows[0].ok), false);
  assert.equal((await sql("select owner_id from workspaces where id = $1", [ids.hogar]))[0].owner_id, beto.userId, "lo transferido no se revierte");
});

test("el operador único no puede borrarse; con otro operador, sí", async () => {
  await sql("update profiles set is_operator = false where user_id = $1", [dani.userId]);
  await assert.rejects(pedir(omar), (e) => invalido(e) && /operador/.test((e as Error).message));
  await sql("update profiles set is_operator = true where user_id = $1", [dani.userId]);
  await pedir(omar);
  // pasado el plazo, si el otro dejó de serlo, el borrado definitivo tampoco corre
  await sql("update profiles set is_operator = false where user_id = $1", [dani.userId]);
  await assert.rejects(purgar(omar.userId, enTreintaYUno), (e) => invalido(e));
  assert.equal(await n("profiles where user_id = $1", [omar.userId]), 1);
  await como(omar, (tx) => tx.query("select app.cancel_account_deletion()"));
  await sql("update profiles set is_operator = true where user_id = $1", [dani.userId]);
});

test("el borrado definitivo no corre antes del plazo, y a los 30 días no deja nada de Ana", async () => {
  await pedir(ana);
  assert.equal(await purgar(ana.userId, new Date()), false, "aún no toca");
  assert.equal(await n("profiles where user_id = $1", [ana.userId]), 1);
  // el trabajo que lo hace se programa solo una vez cumplido el plazo
  assert.equal((await como(null, (tx) => tx.query("select app.schedule_account_jobs($1) as n", [new Date()]))).rows[0].n, 0);
  assert.equal((await como(null, (tx) => tx.query("select app.schedule_account_jobs($1) as n", [enTreintaYUno]))).rows[0].n, 1);
  assert.equal(await n("jobs where kind = 'borrar_cuenta' and user_id = $1", [ana.userId]), 1);

  const huellaDeClub = await sql("select count(*) as n from records where area_id = $1", [ids.mesa]);
  assert.equal(await purgar(ana.userId, enTreintaYUno), true);

  // nada la nombra: ni una sola fila de ninguna tabla con referencia a una persona
  for (const { t, c } of await columnasDePersona()) assert.equal(await n(`${t} where ${c} = $1`, [ana.userId]), 0, `${t}.${c}`);
  for (const t of ["agent_keys", "approval_requests", "area_order", "connection_uses", "connections", "day_plans", "documents", "gift_budgets", "gift_dates", "gift_ideas", "gift_people", "gift_photos", "jobs", "key_connections", "key_grants", "memories", "memory_photos", "memory_settings", "mood_days", "mood_settings", "notification_settings", "people", "people_links", "people_notes", "people_settings", "people_talks", "push_subscriptions", "symptom_days", "symptoms", "widgets"]) {
    assert.equal(await n(`${t} where ${t === "key_grants" ? "key_id" : t === "widgets" ? "owner_id" : "user_id"} = $1`, [t === "key_grants" ? ids.llave : ana.userId]), 0, t);
  }
  assert.equal(await n("agent_keys where id = any ($1)", [[ids.llave, ids.oauth, ids.widgetKey]]), 0);
  assert.equal(await n("workspaces where id = any ($1)", [[ids.personalAna, ids.solo]]), 0, "su espacio personal y el que era solo suyo se fueron");
  assert.equal(await n("areas where id = any ($1)", [[ids.diario, ids.unica]]), 0);
  assert.equal(await n("records where collection_id = $1", [ids.cDiario]), 0);
  // ni en el JSON ni en el texto de lo que quedó
  assert.equal(await n("ledger where before::text like '%' || $1 || '%' or after::text like '%' || $1 || '%' or target_id::text = $1", [ana.userId]), 0);
  assert.equal(await n("ledger where after ->> 'para' = 'ana'"), 0, "el nombre de usuario tampoco queda en una invitación");
  assert.equal(await n("access_invites where invitee_username = 'ana' or invited_by = $1", [ana.userId]), 0);
  assert.equal(await n("invitations where invited_by = $1 and accepted_at is null", [SENTINELA]), 0, "las pendientes que hizo se fueron");
  assert.equal(await n("invitations where accepted_at is not null and invited_by = $1", [SENTINELA]), 1, "la que ya se aceptó se queda, sin su nombre");

  // lo que escribió en lo ajeno se queda, sin ella
  assert.deepEqual(await sql("select count(*) as n from records where area_id = $1", [ids.mesa]), huellaDeClub, "Club conserva todo su contenido");
  assert.equal((await sql("select created_by from records where id = $1", [ids.deAnaEnMesa]))[0].created_by, SENTINELA);
  assert.equal(await n("ledger where key_id = $1", [ids.llave]), 0);
  assert.equal(await n("ledger where workspace_id = $1 and actor_user_id = $2", [ids.club, SENTINELA]), 3, "sus renglones en Club ahora son de «Persona eliminada»");
  assert.equal(await n("ledger where workspace_id = $1 and action = 'delete_account'", [ids.club]), 1, "y Club tiene la constancia, sin datos de nadie");
  const constancia = (await sql("select * from ledger where action = 'delete_account'"))[0];
  assert.equal(constancia.actor_user_id, SENTINELA);
  assert.equal(constancia.target_id, SENTINELA);
  assert.equal(await n("memberships where user_id = $1", [ana.userId]), 0);
  assert.equal(await n("area_grants where user_id = $1", [ana.userId]), 0);

  // Hogar sigue, con Beto de dueño, y su contenido intacto; Caro sigue viendo Casa
  assert.equal((await sql("select owner_id from workspaces where id = $1", [ids.hogar]))[0].owner_id, beto.userId);
  assert.equal(await n("records where area_id = $1", [ids.casa]), 1);
  assert.equal(await n("ledger where workspace_id = $1 and action = 'delete_account'", [ids.hogar]), 1);
  assert.equal(await como(caro, async (tx) => (await tx.query("select app.can($1, 'read') as ok", [ids.casa])).rows[0].ok), true);
  assert.equal(await n("workspaces where owner_id = $1", [ana.userId]), 0, "ningún espacio queda sin dueño ni con una dueña que ya no existe");

  // quien queda lee «Persona eliminada», no un hueco
  const nombre = await como(beto, async (tx) => (await tx.query("select p.name, p.username from records r join profiles p on p.user_id = r.created_by where r.id = $1", [ids.deAnaEnMesa])).rows[0]);
  assert.deepEqual(nombre, { name: "Persona eliminada", username: "persona_eliminada" });

  // la constancia mínima: solo el id y la fecha, para volver a aplicarla al restaurar
  assert.deepEqual((await sql("select kind from purges order by kind, target_id")).map((r) => r.kind), ["espacio", "espacio", "persona"]);
  assert.equal(await n("purges where kind = 'persona' and target_id = $1", [ana.userId]), 1);
  assert.equal(await purgar(ana.userId, enTreintaYUno), false, "repetirlo no hace nada ni falla");
});

test("el borrado definitivo se puede repetir sobre lo que ya se fue, y deja la base como si nunca hubiera existido", async () => {
  const antes = { ledger: await n("ledger"), records: await n("records"), profiles: await n("profiles") };
  await sql("select app.purge_person_data($1, '{}')", [ana.userId]);
  assert.deepEqual({ ledger: await n("ledger"), records: await n("records"), profiles: await n("profiles") }, antes);
});

test("un espacio que ella eligió eliminar se borra con todo; uno que se quedó con gente nueva pasa al administrador más antiguo", async () => {
  const fer: Actor = { userId: randomUUID() };
  await como(null, (tx) => tx.query("select app.register_user($1, 'fer', 'Fer')", [fer.userId]));
  const ws = await como(fer, async (tx) => (await tx.query("select app.create_workspace('Taller') as ws")).rows[0].ws as string);
  const otro = await como(fer, async (tx) => (await tx.query("select app.create_workspace('Cine') as ws")).rows[0].ws as string);
  await sql("insert into memberships (workspace_id, user_id, role, since) values ($1, $2, 'member', now() - interval '2 days'), ($1, $3, 'admin', now() - interval '1 day'), ($4, $2, 'member', now())", [ws, caro.userId, beto.userId, otro]);
  await pedir(fer, [{ espacio: ws, accion: "eliminar" }, { espacio: otro, accion: "transferir", a: caro.userId }]);
  // mientras esperaba, Beto entró a Cine: el borrado definitivo no deja huérfano ningún espacio
  await sql("insert into memberships (workspace_id, user_id, role, since) values ($1, $2, 'admin', now() - interval '3 days')", [otro, beto.userId]);
  await sql("update workspaces set owner_id = $2 where id = $1", [otro, fer.userId]);
  await sql("update memberships set role = 'owner' where workspace_id = $1 and user_id = $2", [otro, fer.userId]);
  await sql("update memberships set role = 'member' where workspace_id = $1 and user_id = $2", [otro, caro.userId]);
  await purgar(fer.userId, enTreintaYUno);
  assert.equal(await n("workspaces where id = $1", [ws]), 0, "el que eligió eliminar");
  assert.equal(await n("workspaces where id = $1 and owner_id = $2", [otro, beto.userId]), 1, "el administrador va primero aunque sea más nuevo que un miembro");
  assert.equal(await n("memberships where workspace_id = $1 and role = 'owner'", [otro]), 1);
  assert.equal(await n("purges where target_id = $1 and kind = 'espacio'", [ws]), 1);
});

test("todas las columnas que apuntan a una persona están en la lista de lo que el borrado atiende", async () => {
  // si una migración nueva añade una, esta prueba falla hasta que se decida qué pasa con ella en app.purge_person_data
  const conocidas = new Set(
    ["access_invites.invited_by", "access_invites.invitee_id", "agent_keys.user_id", "approval_requests.user_id", "area_grants.user_id", "area_order.user_id", "connections.user_id", "connector_apps.updated_by", "day_plans.user_id", "documents.user_id", "export_files.user_id", "fotos_de_perfil.user_id", "fotos_de_perfil_cambios.user_id", "friend_links.owner_id", "gift_budgets.user_id", "gift_dates.user_id", "gift_ideas.user_id", "gift_people.user_id", "gift_photos.user_id", "imagenes_de_registro.user_id", "imagenes_pedidas.user_id", "instance_invites.created_by", "invitations.accepted_by", "invitations.invited_by", "jobs.user_id", "key_connections.user_id", "ledger.actor_user_id", "memberships.user_id", "memories.user_id", "memory_photos.user_id", "memory_settings.user_id", "mood_days.user_id", "mood_settings.user_id", "notification_settings.user_id", "oauth_requests.user_id", "people.user_id", "people_links.user_id", "people_notes.user_id", "people_settings.user_id", "people_talks.user_id", "plantilla_enlace_reportes.user_id", "plantilla_enlaces.owner_id", "public_links.owner_id", "push_subscriptions.user_id", "recetario_miembros.user_id", "recetas.autor_id", "recetas_favoritas.user_id", "recetas_moderacion.admin_id", "recetas_precios.user_id", "recetas_reportes.user_id", "recetas_sin_contar.user_id", "records.created_by", "support_grants.granted_by", "support_sessions.operator_id", "symptom_days.user_id", "symptoms.user_id", "tickets.user_id", "ubicaciones_cache.user_id", "ubicar_pedidas.user_id", "vistas_de_enlace.user_id", "vistas_pedidas.user_id", "webhook_endpoints.user_id", "widgets.owner_id", "workspaces.owner_id", "money_links.created_by", "money_preferences.user_id"],
  );
  const hay = new Set((await columnasDePersona()).map(({ t, c }) => `${t}.${c}`));
  assert.deepEqual([...hay].filter((x) => !conocidas.has(x)), [], "una tabla nueva con referencia a una persona: decide en app.purge_person_data y en infra/purgas.sql qué pasa con ella");
  assert.deepEqual([...conocidas].filter((x) => !hay.has(x)), [], "la lista menciona una columna que ya no existe");
});

const concede = (actor: Actor, ws: string | null, area: string | null = null, horas = 24) => como(actor, async (tx) => (await tx.query("select app.grant_support($1, $2, $3, 'ayuda') as id", [ws, area, horas])).rows[0].id as string);
const abre = (actor: Actor, ws: string, area: string | null = null, motivo = "ayuda", horas = 2) => como(actor, async (tx) => (await tx.query("select app.open_support($1, $2, $3, $4) as id", [ws, area, motivo, horas])).rows[0].id as string);
const verMesa = (actor: Actor) => como(actor, async (tx) => ({ registros: (await tx.query("select 1 from records where area_id = $1", [ids.mesa])).rowCount, area: (await tx.query("select 1 from areas where id = $1", [ids.mesa])).rowCount }));
const nada = { registros: 0, area: 0 };

test("soporte sin consentimiento: la operadora no abre nada y recibe la misma negativa que cualquier cuenta", async () => {
  await assert.rejects(abre(dani, ids.club), (e) => code(DENIED)(e) && /no ha concedido/.test((e as Error).message));
  await assert.rejects(como(eli, (tx) => tx.query("select app.open_support($1, null, 'ayuda', 1)", [ids.club])), code(DENIED), "quien no es operador, tampoco");
  await assert.rejects(como({ userId: dani.userId, keyId: ids.llave }, (tx) => tx.query("select app.open_support($1, null, 'ayuda', 1)", [ids.club])), code(DENIED), "con llave, ni aparece");
  assert.deepEqual(await verMesa(dani), nada);
  assert.equal(await n("support_sessions"), 0);
  // concede quien posee el espacio: ni una miembro ni una administradora que no es la dueña
  await assert.rejects(concede(ana, ids.club), code(DENIED), "Ana es miembro de Club, no su dueña");
  await assert.rejects(como(beto, (tx) => tx.query("select app.grant_support($1, null, 169, 'x')", [ids.club])), invalido, "hasta 7 días");
  await assert.rejects(como(beto, (tx) => tx.query("select app.grant_support(null, $1, 5, 'x')", [ids.mesa])), invalido, "un área pide su espacio");
  await assert.rejects(como({ userId: beto.userId, keyId: ids.llave }, (tx) => tx.query("select app.grant_support($1, null, 5, 'x')", [ids.club])), code(DENIED), "con llave no se concede");
  // la concesión de otra persona no sirve para este espacio
  await concede(eli, null);
  await assert.rejects(abre(dani, ids.club), code(DENIED));
});

test("soporte con consentimiento: solo lectura, contada, visible para quien concedió y revocable a media sesión", async () => {
  const concesion = await concede(beto, ids.club);
  const sid = await abre(dani, ids.club, null, "recuperar una ficha");
  assert.deepEqual(await verMesa(dani), { registros: 2, area: 1 }, "con soporte, lee");
  assert.deepEqual(await verMesa({ userId: dani.userId, keyId: ids.llave }), nada, "una llave de la operadora no hereda el soporte");
  assert.deepEqual(await verMesa(eli), nada);
  // nunca escribe: ni registros, ni definiciones, ni la sesión misma
  await assert.rejects(como(dani, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4)", [ids.club, ids.mesa, ids.cMesa, dani.userId])), code(DENIED));
  assert.equal(await n("records where area_id = $1", [ids.mesa]), 2);
  assert.equal(await como(dani, async (tx) => (await tx.query("select app.can($1, 'write') as ok", [ids.mesa])).rows[0].ok), false);
  assert.equal(await como(dani, async (tx) => (await tx.query("select app.can($1, 'define') as ok", [ids.mesa])).rows[0].ok), false);
  assert.equal((await como(dani, (tx) => tx.query("update records set data = '{}' where area_id = $1", [ids.mesa]))).rowCount, 0, "ni cambia lo que lee");
  // ni ve secretos ni la tabla de concesiones: solo las vigentes por la función
  assert.equal(await como(dani, async (tx) => (await tx.query("select count(*) as n from connections")).rows[0].n), "0");
  assert.equal(await como(dani, async (tx) => (await tx.query("select count(*) as n from agent_keys")).rows[0].n), "0");
  assert.equal((await como(dani, (tx) => tx.query("select * from support_grants"))).rowCount, 0, "la tabla de concesiones no es suya");
  assert.equal((await como(dani, (tx) => tx.query("select * from app.support_grants_overview()"))).rows.length, 2, "ve las vigentes: la de Beto y la de Eli");
  assert.equal((await como(eli, (tx) => tx.query("select * from app.support_grants_overview()"))).rows.length, 1, "Eli solo ve la suya");

  // cada llamada queda contada y Beto lo ve, con el motivo
  await como(dani, (tx) => tx.query("select app.support_note('nucleo.leer_registros')"));
  await como(dani, (tx) => tx.query("select app.support_note('nucleo.leer_registros')"));
  const visto = (await como(beto, (tx) => tx.query("select * from app.support_overview()"))).rows;
  assert.equal(visto.length, 1);
  assert.equal(visto[0].reason, "recuperar una ficha");
  assert.equal(Number(visto[0].reads), 2);
  assert.equal(visto[0].workspace, "Club");
  assert.equal((await como(eli, (tx) => tx.query("select * from app.support_overview()"))).rowCount, 0);
  assert.deepEqual((await sql("select action from ledger where workspace_id = $1 and action like 'support_%' order by id", [ids.club])).map((r) => r.action), ["support_grant", "support_open"], "el libro del espacio dice los dos");

  // otra persona no revoca; Beto sí, y el acceso se va a media sesión, en la misma petición
  assert.equal(await como(eli, async (tx) => (await tx.query("select app.revoke_support($1) as ok", [concesion])).rows[0].ok), false);
  assert.deepEqual(await verMesa(dani), { registros: 2, area: 1 }, "no se movió");
  assert.equal(await como(beto, async (tx) => (await tx.query("select app.revoke_support($1) as ok", [concesion])).rows[0].ok), true);
  assert.deepEqual(await verMesa(dani), nada);
  assert.equal((await sql("select closed_by from support_sessions where id = $1", [sid]))[0].closed_by, "dueno");
  assert.equal(await como(beto, async (tx) => (await tx.query("select app.revoke_support($1) as ok", [concesion])).rows[0].ok), false, "ya estaba revocada");
  await assert.rejects(abre(dani, ids.club), code(DENIED), "revocada, no se abre otra");
  assert.ok((await sql("select action from ledger where workspace_id = $1", [ids.club])).some((r) => r.action === "support_revoke"));
});

test("soporte: la concesión vence sola, una de un área no abre otra, y la sesión nunca pasa de lo concedido", async () => {
  const dosArea = randomUUID();
  await sql("insert into areas (id, workspace_id, module, name) values ($1, $2, 'libre', 'Otra mesa')", [dosArea, ids.club]);
  // una concesión de una sola área
  const gArea = await concede(beto, ids.club, ids.mesa, 1);
  await assert.rejects(abre(dani, ids.club), code(DENIED), "sin decir el área, no cubre el espacio entero");
  await assert.rejects(abre(dani, ids.club, dosArea), code(DENIED), "otra área, tampoco");
  const sid = await abre(dani, ids.club, ids.mesa, "una sola", 24);
  assert.ok((await sql("select expires_at <= now() + interval '1 hour 1 minute' as ok from support_sessions where id = $1", [sid]))[0].ok, "la sesión no pasa de la concesión");
  assert.deepEqual(await verMesa(dani), { registros: 2, area: 1 });
  assert.equal(await como(dani, async (tx) => (await tx.query("select app.can($1, 'read') as ok", [dosArea])).rows[0].ok), false);
  // vence la concesión a media sesión
  await sql("update support_grants set expires_at = now() - interval '1 second', granted_at = now() - interval '2 hours' where id = $1", [gArea]);
  assert.deepEqual(await verMesa(dani), nada, "pasada la hora, no existe aunque la sesión siga abierta");
  await assert.rejects(abre(dani, ids.club, ids.mesa), code(DENIED));
  // todo lo mío: cubre los espacios que posee, no los de otra persona, y deja de cubrir uno que pasó a otra dueña
  await concede(beto, null);
  assert.ok(await abre(dani, ids.club));
  await sql("update workspaces set owner_id = $2 where id = $1", [ids.club, eli.userId]);
  assert.deepEqual(await verMesa(dani), nada, "ya no es de quien concedió");
  await sql("update workspaces set owner_id = $2 where id = $1", [ids.club, beto.userId]);
  assert.deepEqual(await verMesa(dani), { registros: 2, area: 1 });
  // abrir otra sesión cierra la anterior
  await abre(dani, ids.club, null, "dos");
  assert.equal(await n("support_sessions where workspace_id = $1 and operator_id = $2 and closed_at is null", [ids.club, dani.userId]), 1);
});

test("exportar a nivel de base: una sola en curso, tope diario, de un solo uso, de su dueña y con constancia en el libro", async () => {
  const id = (await como(eli, (tx) => tx.query("select app.request_export() as id"))).rows[0].id as string;
  await assert.rejects(como(eli, (tx) => tx.query("select app.request_export()")), code("NI002"), "una a la vez");
  assert.equal(await n("jobs where kind = 'exportar' and user_id = $1", [eli.userId]), 1);
  await assert.rejects(como({ userId: eli.userId, keyId: ids.llave }, (tx) => tx.query("select app.request_export()")), code(DENIED));
  const clave = Buffer.alloc(32, 7);
  await assert.rejects(como(beto, (tx) => tx.query("select app.export_ready($1, 10, $2, $3, '24 hours')", [id, "a".repeat(64), clave])), code("P0002"), "solo su dueña la termina");
  await como(eli, (tx) => tx.query("select app.export_ready($1, 10, $2, $3, '99 hours')", [id, "a".repeat(64), clave]));
  assert.equal(await n("jobs where kind = 'limpiar_exportacion' and user_id = $1", [eli.userId]), 1);
  const hasta = (await sql("select expires_at, ready_at from export_files where id = $1", [id]))[0];
  assert.ok(hasta.expires_at.getTime() - hasta.ready_at.getTime() <= 86_400_000 + 1000, "nunca más de 24 horas");
  // la aplicación no puede leer la clave guardada
  await assert.rejects(como(eli, (tx) => tx.query("select file_key from export_files")), code(DENIED));
  assert.equal(await como(eli, async (tx) => (await tx.query("select count(*) as n from export_files")).rows[0].n), "1");
  assert.equal(await como(beto, async (tx) => (await tx.query("select count(*) as n from export_files")).rows[0].n), "0", "ajena: no existe");

  assert.equal((await como(beto, (tx) => tx.query("select * from app.export_claim($1)", [id]))).rowCount, 0);
  const bajada = await como(eli, (tx) => tx.query("select * from app.export_claim($1)", [id]));
  assert.deepEqual(Buffer.from(bajada.rows[0].out_key), clave);
  assert.equal((await como(eli, (tx) => tx.query("select * from app.export_claim($1)", [id]))).rowCount, 0, "la segunda vez no hay nada");
  assert.equal((await sql("select state, file_key from export_files where id = $1", [id]))[0].file_key, null, "y la clave ya no existe en ningún sitio");
  assert.deepEqual((await sql("select action from ledger where target_id = $1 order by at, id", [id])).map((r) => r.action), ["export_request", "export_download"], "queda constancia, sin contenido");

  // expira: pasadas las 24 horas no se entrega aunque nadie la haya bajado
  const otra = (await como(eli, (tx) => tx.query("select app.request_export() as id"))).rows[0].id as string;
  await como(eli, (tx) => tx.query("select app.export_ready($1, 10, $2, $3, '1 hour')", [otra, "b".repeat(64), clave]));
  await sql("update export_files set expires_at = now() - interval '1 second' where id = $1", [otra]);
  assert.equal((await como(eli, (tx) => tx.query("select * from app.export_claim($1)", [otra]))).rowCount, 0);
  assert.equal((await como(null, (tx) => tx.query("select * from app.export_live()"))).rowCount, 0);
  await como(eli, (tx) => tx.query("select app.export_discard($1)", [otra]));
  assert.equal((await sql("select state from export_files where id = $1", [otra]))[0].state, "expired");
  // un tercer intento el mismo día es el último; el cuarto, no
  await como(eli, (tx) => tx.query("select app.export_failed(app.request_export(), 'sin espacio')"));
  await assert.rejects(como(eli, (tx) => tx.query("select app.request_export()")), code("NI002"));
});

test("Casa: el id de quien se borra no queda en los datos y su nombre se busca por igualdad; un espacio no se pasa a quien ya pidió borrar su cuenta", async () => {
  const gus: Actor = { userId: randomUUID() };
  const hugo: Actor = { userId: randomUUID() };
  const ajena: Actor = { userId: randomUUID() };
  await como(null, async (tx) => {
    for (const [a, nombre] of [[gus, "gus"], [hugo, "hugo"], [ajena, "ajena"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]);
  });
  const ws = await como(gus, async (tx) => (await tx.query("select app.create_workspace('Piso') as ws")).rows[0].ws as string);
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, hugo.userId]);
  const area = (await sql("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws]))[0].id as string;
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, ws, hugo.userId]);
  const coleccion = async (clave: string) => (await sql("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, '{}', 'casa') returning id", [ws, area, clave]))[0].id as string;
  const [liquidaciones, ausencias, quehaceres] = [await coleccion("liquidaciones"), await coleccion("ausencias"), await coleccion("quehaceres")];
  const registro = (c: string, data: object, por: Actor) => sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ws, area, c, JSON.stringify(data), por.userId]);
  await registro(liquidaciones, { fecha: "2026-12-01", de: hugo.userId, a: gus.userId, monto: 100, moneda: "MXN" }, hugo);
  // un uuid cualquiera dentro de un texto libre no basta para averiguar el nombre de esa persona
  await registro(ausencias, { persona: gus.userId, desde: "2026-12-01", hasta: "2026-12-02", motivo: `ver ${ajena.userId}` }, gus);
  await registro(quehaceres, { tarea: "Sacar la basura", responsable_id: hugo.userId }, gus);
  const nombres = (ids: string[]) => como(gus, async (tx) => (await tx.query("select name from app.person_names($1, $2::uuid[]) order by name", [area, ids])).rows.map((r) => r.name));
  assert.deepEqual(await nombres([ajena.userId]), [], "el id que solo aparece dentro de un texto no da el nombre");
  await sql("delete from area_grants where area_id = $1 and user_id = $2", [area, hugo.userId]);
  assert.deepEqual(await nombres([hugo.userId]), ["hugo"], "quien salió sigue nombrado en lo que firmó: aparece en un campo de persona");

  // no se le pasa un espacio a quien ya pidió borrar su cuenta: la purga se lo heredaría a quien fuera
  await pedir(hugo, []);
  await assert.rejects(como(gus, (tx) => tx.query("select app.transfer_workspace($1, $2, 'se lo paso')", [ws, hugo.userId])), /pidió borrar su cuenta/);

  await sql("select app.purge_person_data($1, '{}')", [hugo.userId]);
  const datos = (await sql("select data::text as t from records where area_id = $1", [area])).map((r) => r.t).join(" ");
  assert.ok(!datos.includes(hugo.userId), "su id ya no está en los datos de Casa");
  assert.ok(datos.includes(SENTINELA), "en su lugar queda «Persona eliminada»");
  assert.equal((await sql("select count(*)::int as n from records where area_id = $1 and created_by = $2", [area, SENTINELA]))[0].n, 1);
  assert.deepEqual(await nombres([SENTINELA, hugo.userId]), ["Persona eliminada"], "el saldo o el turno viejo sigue diciendo que fue alguien que ya no está");
});
