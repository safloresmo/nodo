import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import type pg from "pg";
import { type Actor, type Tx, createPool, newKeyToken, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Compartir con cuentas que existen (0010): lo que la base impone, sin pasar por las acciones.

const DENIED = "42501";
const NOT_FOUND = "P0002";
const LIMIT = "NI002";

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
const ids = {} as Record<"anaWs" | "hogar" | "equipo" | "casa" | "finanzas" | "cocina" | "proyecto" | "compras" | "compra" | "tablero", string>;

const one = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query(sql, params)).rows[0];
const count = async (tx: Tx, sql: string, params: unknown[] = []) => Number((await one(tx, `select count(*) as n from ${sql}`, params)).n);
const invalido = (e: unknown) => e instanceof DomainError && e.code === "invalido";
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const conLlave = (persona: Actor, keyId: string): Actor => ({ userId: persona.userId, keyId });
const sql = async (texto: string, params: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

const invitar = (actor: Actor, o: { ws: string; area?: string | null; usuario: string; nivel?: string | null; rol?: string; grants?: unknown[]; dias?: number }): Promise<string> =>
  withActor(pool, actor, async (tx) =>
    (await one(tx, "select app.invite_user($1, $2, $3, $4::member_role, $5::access_level, $6::jsonb, $7, 'prueba') as id", [
      o.ws, o.area ?? null, o.usuario, o.rol ?? "member", o.area ? (o.nivel ?? "write") : null, JSON.stringify(o.grants ?? []), o.dias ?? 30,
    ])).id,
  );
const responder = (actor: Actor, id: string, aceptar: boolean) =>
  withActor(pool, actor, async (tx) => (await tx.query("select * from app.respond_invitation($1, $2)", [id, aceptar])).rows[0]);
const bandeja = (actor: Actor) => withActor(pool, actor, async (tx) => (await tx.query("select * from app.my_invitations()")).rows);
const poda = (actor: Actor, ws: string, usuario: Actor) => withActor(pool, actor, (tx) => tx.query("select app.prune_access($1, $2)", [ws, usuario.userId]));

async function crearLlave(persona: Actor, nombre: string, area: string, ws: string, level: string): Promise<string> {
  const llave = newKeyToken();
  return withActor(pool, persona, async (tx) => {
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, $4) returning id", [persona.userId, nombre, llave.hash, llave.prefix]);
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k.id, area, ws, level]);
    return k.id as string;
  });
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    ids.anaWs = (await one(tx, "select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).ws;
    for (const [a, n, nombre] of [[beto, "beto", "Beto"], [caro, "caro", "Caro"], [dani, "dani", "Dani"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, n, nombre]);
  });
  await withActor(pool, ana, async (tx) => {
    const area = async (ws: string, nombre: string) => (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', $2) returning id", [ws, nombre])).id as string;
    ids.casa = await area(ids.anaWs, "Casa");
    ids.finanzas = await area(ids.anaWs, "Finanzas");
    ids.compras = (await one(tx, "insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'compras', 'Compras', '{}') returning id", [ids.anaWs, ids.casa])).id;
    ids.compra = (await one(tx, "insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"cosa\":\"huevo\"}', $4) returning id", [ids.anaWs, ids.casa, ids.compras, ana.userId])).id;
    ids.tablero = (await one(tx, "insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Súper', '{\"bloques\":[]}') returning id", [ids.anaWs, ids.casa])).id;
    await tx.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, $2, $3, 'create', 'record', $4, 'alta')", [ids.anaWs, ids.casa, ana.userId, ids.compra]);
    const colF = (await one(tx, "insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cuentas', 'Cuentas', '{}') returning id", [ids.anaWs, ids.finanzas])).id;
    await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"saldo\":1}', $4)", [ids.anaWs, ids.finanzas, colF, ana.userId]);
    ids.hogar = (await one(tx, "select app.create_workspace('Hogar') as ws")).ws;
    ids.cocina = await area(ids.hogar, "Cocina");
    ids.equipo = (await one(tx, "select app.create_workspace('Equipo') as ws")).ws;
    ids.proyecto = await area(ids.equipo, "Proyecto");
  });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la invitada ve la suya en su bandeja, acepta, y ve esa área y nada más del espacio", async () => {
  assert.deepEqual(await bandeja(beto), []);
  const inv = await invitar(ana, { ws: ids.anaWs, area: ids.casa, usuario: "beto", nivel: "write" });
  // antes de aceptar no ve nada de nada
  await withActor(pool, beto, async (tx) => {
    for (const t of ["areas", "collections", "records", "dashboards", "ledger", "area_grants"]) assert.equal(await count(tx, t), 0, t);
    assert.equal(await count(tx, "access_invites"), 0, "el texto de la invitación lo ve quien administra, no quien la recibe por la tabla");
  });
  const [recibida] = await bandeja(beto);
  assert.deepEqual([recibida.id, recibida.workspace, recibida.area, recibida.level, recibida.by_username], [inv, "Personal de Ana", "Casa", "write", "ana"]);
  assert.deepEqual(await bandeja(caro), [], "ninguna otra cuenta la ve");

  const r = await responder(beto, inv, true);
  assert.deepEqual([r.out_workspace, r.out_area], [ids.anaWs, ids.casa]);
  assert.deepEqual(await bandeja(beto), []);

  await withActor(pool, beto, async (tx) => {
    assert.deepEqual((await tx.query("select name from areas")).rows.map((x) => x.name), ["Casa"]);
    assert.deepEqual((await tx.query("select key from collections order by key")).rows.map((x) => x.key), ["compras", "notas"]);
    assert.equal(await count(tx, "records"), 1);
    assert.equal(await count(tx, "dashboards"), 1);
    assert.equal(await count(tx, "ledger where area_id <> $1", [ids.casa]), 0, "ni un renglón de otra área");
    assert.equal(await count(tx, "ledger where area_id is null"), 0, "ni los del espacio");
    assert.deepEqual((await tx.query("select name from workspaces where kind = 'shared' or owner_id = $1", [ana.userId])).rows.map((x) => x.name), ["Personal"], "el espacio de Ana, nada de Hogar ni de Equipo");
    // no ve a los demás miembros ni las concesiones de otros
    assert.deepEqual((await tx.query("select user_id from memberships where workspace_id = $1", [ids.anaWs])).rows.map((x) => x.user_id), [beto.userId]);
    assert.deepEqual((await tx.query("select user_id from area_grants")).rows.map((x) => x.user_id), [beto.userId]);
    assert.deepEqual((await tx.query("select username from profiles where username <> 'persona_eliminada' order by username")).rows.map((x) => x.username), ["ana", "beto"], "ve a quien administra y a sí mismo; a Caro y a Dani, no");
    assert.equal(await count(tx, "agent_keys"), 0);
    assert.equal((await one(tx, "select app.is_member($1) as m, app.is_admin($1) as a, app.is_guest($1) as g", [ids.anaWs])).g, true);
  });
  assert.equal((await sql("select guest from memberships where user_id = $1 and workspace_id = $2", [beto.userId, ids.anaWs]))[0].guest, true);

  // con su nivel puede escribir datos y dejar renglón, pero no la estructura
  await withActor(pool, beto, async (tx) => {
    await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"cosa\":\"pan\"}', $4)", [ids.anaWs, ids.casa, ids.compras, beto.userId]);
    await tx.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, $2, $3, 'create', 'record', $4, 'pan')", [ids.anaWs, ids.casa, beto.userId, ids.compra]);
  });
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'x', 'X', '{}')", [ids.anaWs, ids.casa])), code(DENIED));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'x', '{}')", [ids.anaWs, ids.casa])), code(DENIED));
  const cuentas = (await sql("select id from collections where area_id = $1 and key = 'cuentas'", [ids.finanzas]))[0].id;
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4)", [ids.anaWs, ids.finanzas, cuentas, beto.userId])), code(DENIED));

  // y desde el otro lado: Ana lo ve en sus miembros e invitaciones, con la autoría
  await withActor(pool, ana, async (tx) => {
    assert.equal(await count(tx, "memberships where guest"), 1);
    assert.equal(await count(tx, "access_invites where accepted_at is not null"), 1);
    assert.equal(await count(tx, "ledger where action = 'accept_invite'"), 1);
  });
});

test("nadie sube su propio nivel, ni se agrega solo, ni toca a otro", async () => {
  await withActor(pool, beto, async (tx) => {
    assert.equal((await tx.query("update area_grants set level = 'define'")).rowCount, 0);
    assert.equal((await tx.query("update memberships set role = 'admin'")).rowCount, 0);
    assert.equal((await tx.query("delete from memberships where user_id <> $1", [beto.userId])).rowCount, 0);
  });
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'define')", [ids.finanzas, ids.anaWs, beto.userId])), code(DENIED));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [ids.hogar, beto.userId])), code(DENIED));
  await assert.rejects(sql("update memberships set guest = true where role = 'owner'"), code("23514"), "un dueño no es invitado");
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("update memberships set guest = false")), code(DENIED), "la columna no se edita desde la aplicación");
  // quien no administra no invita, ni aunque sea invitado de ese espacio
  await assert.rejects(invitar(beto, { ws: ids.anaWs, area: ids.casa, usuario: "caro" }), code(DENIED));
  await assert.rejects(invitar(caro, { ws: ids.anaWs, area: ids.casa, usuario: "dani" }), code(DENIED));
  // con llave nadie invita
  const llave = await crearLlave(ana, "todo", ids.casa, ids.anaWs, "define");
  await assert.rejects(invitar(conLlave(ana, llave), { ws: ids.anaWs, area: ids.casa, usuario: "caro" }), code(DENIED));
  await assert.rejects(withActor(pool, null, (tx) => tx.query("select app.invite_user($1, null, 'caro', 'member', null, '[]', 30, 'x')", [ids.anaWs])), code(DENIED));
});

test("invitar a un nombre que no existe deja lo mismo que a uno que existe, y no se liga a nadie", async () => {
  const real = await invitar(ana, { ws: ids.anaWs, area: ids.finanzas, usuario: "caro", nivel: "read" });
  const falso = await invitar(ana, { ws: ids.anaWs, area: ids.finanzas, usuario: "nadie_asi", nivel: "read" });
  const filas = await withActor(pool, ana, async (tx) =>
    (await tx.query("select id, invitee_username, role, level, area_id is not null as de_area, expires_at - created_at as vale from access_invites where id = any($1)", [[real, falso]])).rows,
  );
  const sinNombre = ({ id: _, invitee_username: __, ...resto }: Record<string, unknown>) => resto;
  assert.deepEqual(sinNombre(filas.find((f) => f.id === real)), sinNombre(filas.find((f) => f.id === falso)));
  const libro = await withActor(pool, ana, async (tx) => (await tx.query("select action, target_type, reason, jsonb_object_keys(after) as k from ledger where target_id = any($1) order by target_id, k", [[real, falso]])).rows);
  assert.equal(libro.length, 10);
  assert.deepEqual(libro.slice(0, 5).map((x) => [x.action, x.target_type, x.reason, x.k]).sort(), libro.slice(5).map((x) => [x.action, x.target_type, x.reason, x.k]).sort());

  // quien se registre después con ese nombre no recibe nada
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'nadie_asi', 'Llegó tarde')", [randomUUID()]));
  const tarde = (await sql("select user_id from profiles where username = 'nadie_asi'"))[0].user_id;
  assert.deepEqual(await bandeja({ userId: tarde }), []);
  await assert.rejects(responder({ userId: tarde }, falso, true), code(NOT_FOUND));
  // y nadie más puede responder por la que sí existe
  await assert.rejects(responder(beto, real, true), code(NOT_FOUND), "ajena");
  await assert.rejects(responder(ana, real, true), code(NOT_FOUND), "ni quien la hizo");
  await assert.rejects(responder(caro, randomUUID(), true), code(NOT_FOUND), "inexistente");
  // repetir la misma invitación pendiente se rechaza igual para ambos
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.finanzas, usuario: "caro", nivel: "read" }), code("23505"));
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.finanzas, usuario: "nadie_asi", nivel: "read" }), code("23505"));
});

test("no se puede invitar a uno mismo ni a un nombre inválido, y hay tope por hora", async () => {
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.casa, usuario: "ana" }), invalido);
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.casa, usuario: "ANA" }), invalido, "mayúsculas incluidas");
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.casa, usuario: "no válido!" }), invalido);
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.cocina, usuario: "dani" }), invalido, "un área de otro espacio");
  await assert.rejects(invitar(ana, { ws: ids.anaWs, area: ids.casa, usuario: "beto", nivel: "read" }), invalido, "ya tiene ese acceso");
  // dani sirve para el tope: 30 por hora, contadas las ya hechas
  const hechas = Number((await sql("select count(*) as n from access_invites where invited_by = $1", [ana.userId]))[0].n);
  for (let i = hechas; i < 30; i++) await invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: `tanteo_${i}` });
  await assert.rejects(invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: "tanteo_x1" }), code(LIMIT));
  // cancelar no devuelve el cupo
  const una = (await sql("select id from access_invites where invitee_username = 'tanteo_5'"))[0].id;
  await withActor(pool, ana, (tx) => tx.query("select app.cancel_invite($1, 'prueba')", [una]));
  await assert.rejects(invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: "tanteo_x2" }), code(LIMIT));
  await sql("update access_invites set created_at = now() - interval '2 hours' where invitee_username like 'tanteo_%'");
});

test("rechazar, cancelar, caducar o perder a quien invitó anulan la invitación, y todas dan el mismo error", async () => {
  const a = await invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: "dani", nivel: "read" });
  await responder(dani, a, false);
  await assert.rejects(responder(dani, a, true), code(NOT_FOUND), "rechazada");
  assert.deepEqual(await bandeja(dani), []);
  assert.equal(await count_(`memberships where user_id = '${dani.userId}' and workspace_id = '${ids.hogar}'`), 0, "rechazar no agrega a nadie");

  const b = await invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: "dani", nivel: "read" });
  await withActor(pool, ana, (tx) => tx.query("select app.cancel_invite($1, 'me equivoqué')", [b]));
  await assert.rejects(responder(dani, b, true), code(NOT_FOUND), "cancelada");
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.cancel_invite($1, 'otra vez')", [b])), code(NOT_FOUND));
  await assert.rejects(withActor(pool, dani, (tx) => tx.query("select app.cancel_invite($1, 'x')", [b])), code(NOT_FOUND), "quien recibe no cancela");

  const c = await invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: "dani", nivel: "read" });
  await sql("update access_invites set expires_at = now() - interval '1 minute' where id = $1", [c]);
  await assert.rejects(responder(dani, c, true), code(NOT_FOUND), "caducada");
  assert.deepEqual(await bandeja(dani), []);
  // una caducada no estorba para invitar de nuevo
  const d = await invitar(ana, { ws: ids.hogar, area: ids.cocina, usuario: "dani", nivel: "write" });
  assert.equal((await sql("select revoked_at is not null as r from access_invites where id = $1", [c]))[0].r, true);

  // quien invitó ya no administra: la invitación pendiente ya no vale
  await sql("update memberships set role = 'member' where workspace_id = $1 and user_id = $2", [ids.hogar, ana.userId]);
  await assert.rejects(responder(dani, d, true), code(NOT_FOUND));
  await sql("update memberships set role = 'owner' where workspace_id = $1 and user_id = $2", [ids.hogar, ana.userId]);
  await responder(dani, d, true);
  assert.equal((await sql("select level from area_grants where user_id = $1 and area_id = $2", [dani.userId, ids.cocina]))[0].level, "write");
  // quitar la concesión para no estorbar a las pruebas que siguen
  await sql("delete from area_grants where user_id = $1", [dani.userId]);
  await sql("delete from memberships where user_id = $1 and workspace_id = $2", [dani.userId, ids.hogar]);
});
const count_ = async (consulta: string) => Number((await sql(`select count(*) as n from ${consulta}`))[0].n);

test("al invitar al espacio entero, el rol y las áreas llegan al aceptar", async () => {
  const inv = await invitar(ana, { ws: ids.hogar, usuario: "caro", rol: "member", grants: [{ area: ids.cocina, level: "write" }] });
  await responder(caro, inv, true);
  assert.deepEqual((await sql("select role, guest from memberships where user_id = $1 and workspace_id = $2", [caro.userId, ids.hogar]))[0], { role: "member", guest: false });
  assert.equal((await sql("select level from area_grants where user_id = $1", [caro.userId]))[0].level, "write");
  await withActor(pool, caro, async (tx) => {
    // una miembra sí ve a los demás miembros, pero no a los invitados
    assert.equal(await count(tx, "memberships where workspace_id = $1", [ids.hogar]), 2);
  });
  // quien ya es miembro no recibe otra invitación de miembro; sí una de administrador
  await assert.rejects(invitar(ana, { ws: ids.hogar, usuario: "caro", rol: "member", grants: [{ area: ids.cocina, level: "read" }] }), invalido);
  const sube = await invitar(ana, { ws: ids.hogar, usuario: "caro", rol: "admin" });
  await responder(caro, sube, true);
  assert.equal((await sql("select role from memberships where user_id = $1 and workspace_id = $2", [caro.userId, ids.hogar]))[0].role, "admin");
  await assert.rejects(invitar(ana, { ws: ids.hogar, usuario: "caro", rol: "admin" }), invalido, "ya administra");
  await sql("delete from area_grants where user_id = $1", [caro.userId]);
  await sql("delete from memberships where user_id = $1 and workspace_id = $2", [caro.userId, ids.hogar]);
});

test("al retirar acceso, las llaves de esa persona sobre esa área dejan de servir y no reviven, y su widget solo ve «sin acceso»", async () => {
  // beto sigue con «write» sobre Casa; sus llaves ven Casa
  const llave = await crearLlave(beto, "mandados", ids.casa, ids.anaWs, "write");
  const widget = await withActor(pool, beto, async (tx) => {
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'widget', 'widget', 'hash-w', 'nodo_w_xxxx') returning id", [beto.userId]);
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k.id, ids.casa, ids.anaWs]);
    await tx.query("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'Súper', $5)", [ids.anaWs, ids.casa, beto.userId, ids.tablero, k.id]);
    return k.id as string;
  });
  await withActor(pool, conLlave(beto, llave), async (tx) => assert.equal(await count(tx, "records"), 2));
  await withActor(pool, conLlave(beto, widget), async (tx) => assert.equal(await count(tx, "records"), 2));

  // bajar el nivel recorta la llave sin tocarla: el tope es el menor de los dos
  await sql("update area_grants set level = 'read' where user_id = $1 and area_id = $2", [beto.userId, ids.casa]);
  await withActor(pool, conLlave(beto, llave), async (tx) => assert.equal((await one(tx, "select app.can($1, 'write') as ok", [ids.casa])).ok, false));
  await sql("update area_grants set level = 'write' where user_id = $1 and area_id = $2", [beto.userId, ids.casa]);

  // Ana le quita la concesión: en la siguiente petición nada de lo suyo ve el área, aunque nadie podó todavía
  await withActor(pool, ana, (tx) => tx.query("delete from area_grants where user_id = $1 and area_id = $2", [beto.userId, ids.casa]));
  for (const actor of [beto, conLlave(beto, llave), conLlave(beto, widget)]) {
    await withActor(pool, actor, async (tx) => {
      assert.equal(await count(tx, "areas"), 0);
      assert.equal(await count(tx, "records"), 0);
    });
  }
  // la poda borra lo que ya no sirve: sin ella, un nuevo acceso resucitaría llaves viejas
  await poda(ana, ids.anaWs, beto);
  assert.equal(await count_(`memberships where user_id = '${beto.userId}'  and workspace_id = '${ids.anaWs}'`), 0, "un invitado sin concesiones deja de ser miembro");
  assert.equal(await count_(`key_grants where key_id = '${llave}'`), 0);
  assert.equal(await count_(`widgets where key_id = '${widget}'`), 1, "el widget sigue, pero sin nada que ver");

  // vuelve a invitarla: la llave de antes no revive
  const otra = await invitar(ana, { ws: ids.anaWs, area: ids.casa, usuario: "beto", nivel: "write" });
  await responder(beto, otra, true);
  await withActor(pool, beto, async (tx) => assert.equal(await count(tx, "records"), 2));
  await withActor(pool, conLlave(beto, llave), async (tx) => assert.equal(await count(tx, "records"), 0));

  // la poda solo la pide quien administra o la propia persona
  await assert.rejects(poda(caro, ids.anaWs, beto), code(DENIED));
  await poda(beto, ids.anaWs, beto);
  assert.equal(await count_(`memberships where user_id = '${beto.userId}' and workspace_id = '${ids.anaWs}'`), 1, "con concesión sigue siendo miembro");
});

test("mover un área conserva todo, respeta permisos y deja renglón en los dos espacios", async () => {
  const antes = await sql("select (select count(*) from collections where area_id = $1) as c, (select count(*) from records where area_id = $1) as r, (select count(*) from dashboards where area_id = $1) as d, (select count(*) from ledger where area_id = $1) as l, (select max(version) from records where area_id = $1) as v", [ids.casa]);
  const llave = await crearLlave(ana, "casa", ids.casa, ids.anaWs, "define");
  const widget = await withActor(pool, ana, async (tx) => {
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'w', 'widget', 'hash-w2', 'nodo_w_yyyy') returning id", [ana.userId]);
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k.id, ids.casa, ids.anaWs]);
    await tx.query("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'Mío', $5)", [ids.anaWs, ids.casa, ana.userId, ids.tablero, k.id]);
    return k.id as string;
  });

  // sin administrar los dos lados no se mueve
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.move_area($1, $2, 'x')", [ids.casa, ids.hogar])), code(DENIED));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.move_area($1, $2, 'x')", [ids.casa, base_ws_ajeno])), code(DENIED));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.move_area($1, $2, 'x')", [ids.casa, ids.anaWs])), invalido, "al mismo espacio");
  await assert.rejects(withActor(pool, conLlave(ana, llave), (tx) => tx.query("select app.move_area($1, $2, 'x')", [ids.casa, ids.hogar])), code(DENIED));

  await withActor(pool, ana, (tx) => tx.query("select app.move_area($1, $2, 'Casa va al espacio compartido')", [ids.casa, ids.hogar]));
  const despues = await sql("select (select count(*) from collections where area_id = $1 and workspace_id = $2) as c, (select count(*) from records where area_id = $1 and workspace_id = $2) as r, (select count(*) from dashboards where area_id = $1 and workspace_id = $2) as d, (select count(*) from ledger where area_id = $1 and workspace_id = $2) as l, (select max(version) from records where area_id = $1) as v", [ids.casa, ids.hogar]);
  assert.deepEqual(despues[0], { ...antes[0], l: String(Number(antes[0].l) + 1) }, "todo se fue con ella, y el libro ganó el renglón de la mudanza");
  assert.equal(await count_(`records where workspace_id <> '${ids.hogar}' and area_id = '${ids.casa}'`), 0);
  assert.equal(await count_(`ledger where area_id = '${ids.casa}' and workspace_id <> '${ids.hogar}'`), 0);
  assert.equal(await count_(`area_grants where area_id = '${ids.casa}' and workspace_id <> '${ids.hogar}'`), 0);
  const filas = await sql("select workspace_id, area_id, action, reason, before ->> 'workspace' as de, after ->> 'workspace' as a from ledger where action in ('move', 'move_out') order by action");
  assert.deepEqual(filas.map((f) => [f.action, f.workspace_id, f.area_id, f.reason]), [["move", ids.hogar, ids.casa, "Casa va al espacio compartido"], ["move_out", ids.anaWs, null, "Casa va al espacio compartido"]]);

  // quien tenía la concesión sigue con ella, ahora como invitado del espacio nuevo
  await withActor(pool, beto, async (tx) => {
    assert.deepEqual((await tx.query("select name from areas")).rows.map((x) => x.name), ["Casa"]);
    assert.equal(await count(tx, "records"), 2);
  });
  assert.equal(await count_(`memberships where user_id = '${beto.userId}' and workspace_id = '${ids.anaWs}'`), 0, "ya no es invitado del espacio de origen");
  assert.equal((await sql("select guest from memberships where user_id = $1 and workspace_id = $2", [beto.userId, ids.hogar]))[0].guest, true);
  // las llaves y widgets de quien conserva acceso siguen sirviendo
  await withActor(pool, conLlave(ana, llave), async (tx) => assert.equal(await count(tx, "records"), 2));
  await withActor(pool, conLlave(ana, widget), async (tx) => assert.equal(await count(tx, "records"), 2));
  assert.equal(await count_(`key_grants where key_id = '${llave}' and workspace_id = '${ids.hogar}'`), 1);
});

const base_ws_ajeno = randomUUID();

test("mover un área quita las llaves a quien pierde el acceso (y su widget ya no ve nada), y cancela las invitaciones pendientes", async () => {
  // dani administra Equipo y tiene una llave y un widget sobre Proyecto; no administra el espacio de Ana
  const mem = await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin') returning user_id", [ids.equipo, dani.userId]);
  assert.equal(mem.length, 1);
  const llave = await crearLlave(dani, "proyecto", ids.proyecto, ids.equipo, "define");
  const tab = await withActor(pool, ana, async (tx) => (await one(tx, "insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'T', '{\"bloques\":[]}') returning id", [ids.equipo, ids.proyecto])).id as string);
  const widget = await withActor(pool, dani, async (tx) => {
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'w', 'widget', 'hash-w3', 'nodo_w_zzzz') returning id", [dani.userId]);
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k.id, ids.proyecto, ids.equipo]);
    await tx.query("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'Dani', $5)", [ids.equipo, ids.proyecto, dani.userId, tab, k.id]);
    return k.id as string;
  });
  const pendiente = await invitar(ana, { ws: ids.equipo, area: ids.proyecto, usuario: "caro", nivel: "read" });
  await withActor(pool, conLlave(dani, llave), async (tx) => assert.equal(await count(tx, "areas"), 1));

  await withActor(pool, ana, (tx) => tx.query("select app.move_area($1, $2, 'Proyecto pasa a mi espacio')", [ids.proyecto, ids.anaWs]));

  await withActor(pool, dani, async (tx) => assert.equal(await count(tx, "areas where id = $1", [ids.proyecto]), 0));
  for (const k of [llave, widget]) await withActor(pool, conLlave(dani, k), async (tx) => assert.equal(await count(tx, "areas"), 0));
  assert.equal(await count_(`key_grants where key_id = '${llave}'`), 0);
  await assert.rejects(responder(caro, pendiente, true), code(NOT_FOUND), "la invitación pendiente al área se canceló");
  // Ana sigue viendo todo y las filas con área y espacio dicen lo mismo
  assert.equal(await count_(`areas a where a.id = '${ids.proyecto}' and a.workspace_id = '${ids.anaWs}'`), 1);
});

test("todo lo que cuelga de un área sigue a su espacio: ninguna llave foránea de 0001 a hoy queda sin «on update cascade»", async () => {
  const sinSeguir = await sql(`
    select con.conrelid::regclass::text as tabla, con.conname
    from pg_constraint con
    where con.contype = 'f' and con.connamespace = 'public'::regnamespace and con.confrelid in ('public.areas'::regclass, 'public.collections'::regclass)
      and con.confupdtype <> 'c'
      and exists (select 1 from unnest(con.confkey) k join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k where a.attname = 'workspace_id')`);
  assert.deepEqual(sinSeguir, [], "una tabla nueva con (area_id, workspace_id) debe declarar «on update cascade» o mover un área fallará");
  // y toda tabla con las dos columnas está cubierta por la mudanza
  const tablas = (await sql("select c.table_name from information_schema.columns c join information_schema.columns d using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'workspace_id' and d.column_name = 'area_id' order by 1")).map((r) => r.table_name);
  for (const t of ["area_grants", "collections", "dashboards", "ledger", "records", "key_grants", "widgets", "access_invites"]) assert.ok(tablas.includes(t), t);
});

test("el dueño transfiere la propiedad a un miembro, no a un invitado, y deja de ser dueño", async () => {
  const hogar = ids.hogar;
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.transfer_workspace($1, $2, 'x')", [hogar, beto.userId])), code(DENIED), "quien no es dueño");
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.transfer_workspace($1, $2, 'x')", [hogar, beto.userId])), invalido, "un invitado no recibe un espacio");
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.transfer_workspace($1, $2, 'x')", [hogar, ana.userId])), invalido);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select app.transfer_workspace($1, $2, 'x')", [ids.anaWs, beto.userId])), invalido, "el personal no se transfiere");
  const inv = await invitar(ana, { ws: hogar, usuario: "dani", rol: "admin" });
  await responder(dani, inv, true);
  await withActor(pool, ana, (tx) => tx.query("select app.transfer_workspace($1, $2, 'me mudo')", [hogar, dani.userId]));
  assert.deepEqual((await sql("select user_id, role from memberships where workspace_id = $1 and role in ('owner', 'admin') order by role", [hogar])).map((r) => [r.user_id, r.role]), [[dani.userId, "owner"], [ana.userId, "admin"]]);
  assert.equal((await sql("select owner_id from workspaces where id = $1", [hogar]))[0].owner_id, dani.userId);
  assert.equal((await sql("select action from ledger where workspace_id = $1 and action = 'transfer'", [hogar])).length, 1);
  // la antigua dueña ya puede salirse; la nueva no puede sacarse ni degradarse
  await withActor(pool, ana, async (tx) => assert.equal((await tx.query("delete from memberships where workspace_id = $1 and user_id = $2", [hogar, ana.userId])).rowCount, 1));
  await withActor(pool, dani, async (tx) => assert.equal((await tx.query("delete from memberships where workspace_id = $1 and user_id = $2", [hogar, dani.userId])).rowCount, 0));
});

test("un administrador que no es dueño no saca un área del alcance del dueño ni se queda con ella", async () => {
  const [casa, personalBeto, suyo] = await withActor(pool, ana, async (tx) => {
    const ws = (await one(tx, "select app.create_workspace('Casa compartida') as ws")).ws as string;
    const area = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Finanzas de la casa') returning id", [ws])).id as string;
    await tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select $1, $2, id, '{}', $3 from collections where area_id = $2 limit 1", [ws, area, ana.userId]);
    return [ws, (await sql("select id from workspaces where owner_id = $1 and kind = 'personal'", [beto.userId]))[0].id as string, area];
  });
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [casa, beto.userId]);
  const otroEspacio = await withActor(pool, beto, async (tx) => (await one(tx, "select app.create_workspace('De Beto') as ws")).ws as string);

  // el ataque: mover al espacio personal (o a otro suyo) y destruir
  for (const destino of [personalBeto, otroEspacio]) {
    await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.move_area($1, $2, 'x')", [suyo, destino])), code(DENIED));
  }
  await withActor(pool, beto, (tx) => tx.query("update areas set archived = true where id = $1", [suyo]));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.delete_area($1, 'Finanzas de la casa', 'x')", [suyo])), code(DENIED));
  await withActor(pool, ana, async (tx) => assert.equal((await one(tx, "select app.can($1, 'define') as ok", [suyo])).ok, true, "la dueña conserva el área"));
  assert.equal((await sql("select workspace_id from areas where id = $1", [suyo]))[0].workspace_id, casa);

  // y por las otras puertas: no puede nombrarse dueño, sacar a la dueña ni transferir
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("update memberships set role = 'owner' where workspace_id = $1 and user_id = $2", [casa, beto.userId])));
  await withActor(pool, beto, async (tx) => {
    assert.equal((await tx.query("delete from memberships where workspace_id = $1 and user_id = $2", [casa, ana.userId])).rowCount, 0);
    assert.equal((await tx.query("update memberships set role = 'member' where workspace_id = $1 and user_id = $2", [casa, ana.userId])).rowCount, 0);
  });
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.transfer_workspace($1, $2, 'x')", [casa, beto.userId])), code(DENIED));

  // la dueña sí puede, hacia donde administra
  await withActor(pool, ana, async (tx) => {
    await tx.query("update areas set archived = false where id = $1", [suyo]);
    await tx.query("select app.move_area($1, $2, 'ok')", [suyo, ids.anaWs]);
  });
});

test("las funciones internas de eliminar áreas no las llama cualquiera, y mover un área apaga sus enlaces de invitado", async () => {
  const casa = await withActor(pool, ana, async (tx) => (await one(tx, "select app.create_workspace('Origen') as ws")).ws as string);
  const destino = await withActor(pool, ana, async (tx) => (await one(tx, "select app.create_workspace('Destino') as ws")).ws as string);
  const area = await withActor(pool, ana, async (tx) => (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Gastos') returning id", [casa])).id as string);
  // ni siquiera quien administra las llama por su cuenta: solo las funciones de la base que las usan
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [casa, beto.userId]);
  for (const f of ["forget_area_in_invites", "drop_area_widgets"]) {
    await assert.rejects(withActor(pool, beto, (tx) => tx.query(`select app.${f}($1)`, [area])), code(DENIED), f);
    await assert.rejects(withActor(pool, ana, (tx) => tx.query(`select app.${f}($1)`, [area])), code(DENIED), f);
  }
  // un enlace de invitado a esa sola área
  const token = "enlace-gastos";
  await sql("insert into invitations (workspace_id, invited_by, role, guest, grants, token_hash, expires_at) values ($1, $2, 'member', true, $3, $4, now() + interval '1 day')", [casa, ana.userId, JSON.stringify([{ area, level: "read" }]), token]);
  await withActor(pool, ana, (tx) => tx.query("select app.move_area($1, $2, 'ya no va aquí')", [area, destino]));
  assert.equal((await sql("select revoked_at is not null as r from invitations where token_hash = $1", [token]))[0].r, true, "el enlace quedó cancelado");
  await assert.rejects(withActor(pool, dani, (tx) => tx.query("select app.accept_invitation($1)", [token])), code(NOT_FOUND));
  assert.equal(await count_(`memberships where user_id = '${dani.userId}' and workspace_id = '${casa}'`), 0, "no queda una membresía vacía");
  // aunque el enlace siguiera vivo, un invitado sin ninguna concesión no entra
  await sql("update invitations set revoked_at = null where token_hash = $1", [token]);
  await assert.rejects(withActor(pool, dani, (tx) => tx.query("select app.accept_invitation($1)", [token])), code(NOT_FOUND));
  assert.equal(await count_(`memberships where user_id = '${dani.userId}' and workspace_id = '${casa}'`), 0);
});
