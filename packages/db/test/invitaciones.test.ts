import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, type Tx, createPool, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

const DENIED = "42501";
const NOT_FOUND = "P0002";
const DUPLICATE = "23505";
const CHECK = "23514";

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() }; // dueña
const beto: Actor = { userId: randomUUID() }; // miembro
const caro: Actor = { userId: randomUUID() }; // ajena
const dani: Actor = { userId: randomUUID() }; // sin cuenta de miembro todavía
let ws = "";
let area = "";
let otraArea = "";

const one = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query(sql, params)).rows[0];
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const invitar = (tx: Tx, hash: string, extra: { role?: string; grants?: unknown; days?: number } = {}) =>
  tx.query("insert into invitations (workspace_id, invited_by, role, grants, token_hash, expires_at) values ($1, app.user_id(), $2, $3, $4, now() + make_interval(days => $5))", [
    ws, extra.role ?? "member", JSON.stringify(extra.grants ?? [{ area, level: "read" }]), hash, extra.days ?? 7,
  ]);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [caro, "caro"], [dani, "dani"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await withActor(pool, ana, async (tx) => {
    ws = (await one(tx, "select app.create_workspace('Casa') as ws")).ws;
    area = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Cocina') returning id", [ws])).id;
    otraArea = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Finanzas') returning id", [ws])).id;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
  });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

/** Cada rechazo en su propia transacción: tras un error la anterior queda abortada. */
const rechaza = (actor: Actor | null, c: string, fn: (tx: Tx) => Promise<unknown>, msg?: string) => assert.rejects(withActor(pool, actor, fn), code(c), msg);

test("solo quien administra ve, crea y revoca invitaciones; nadie edita otra columna", async () => {
  await withActor(pool, ana, (tx) => invitar(tx, "h-ana"));
  await withActor(pool, beto, async (tx) => {
    assert.equal(Number((await one(tx, "select count(*) as n from invitations")).n), 0, "un miembro no las ve");
    assert.equal((await tx.query("update invitations set revoked_at = now()")).rowCount, 0);
  });
  await rechaza(beto, DENIED, (tx) => invitar(tx, "h-beto"));
  await withActor(pool, caro, async (tx) => assert.equal(Number((await one(tx, "select count(*) as n from invitations")).n), 0));
  await rechaza(caro, DENIED, (tx) => invitar(tx, "h-caro"));
  await rechaza(ana, DENIED, (tx) => tx.query("insert into invitations (workspace_id, invited_by, role, token_hash, expires_at) values ($1, $2, 'member', 'h-otro', now())", [ws, beto.userId]), "no se firma a nombre de otro");
  await rechaza(ana, DENIED, (tx) => tx.query("update invitations set expires_at = now() + interval '1 year'"));
  await rechaza(ana, DENIED, (tx) => tx.query("update invitations set accepted_at = now()"));
  await rechaza(ana, DENIED, (tx) => tx.query("delete from invitations"));
  await withActor(pool, ana, async (tx) => assert.equal((await tx.query("update invitations set revoked_at = now() where token_hash = 'h-ana'")).rowCount, 1));
});

test("no existe la invitación de dueño ni con SQL directo, y el token_hash es único", async () => {
  await rechaza(ana, CHECK, (tx) => invitar(tx, "h-dueno", { role: "owner" }));
  await withActor(pool, ana, (tx) => invitar(tx, "h-repetido"));
  await rechaza(ana, DUPLICATE, (tx) => invitar(tx, "h-repetido"));
});

test("invitation_open responde sí o no, sin actor, y solo sí para una abierta", async () => {
  await withActor(pool, ana, async (tx) => {
    await invitar(tx, "h-abierta");
    await invitar(tx, "h-revocada");
    await invitar(tx, "h-caducada");
    await tx.query("update invitations set revoked_at = now() where token_hash = 'h-revocada'");
  });
  const admin = await base.admin();
  await admin.query("update invitations set expires_at = now() - interval '1 second' where token_hash = 'h-caducada'");
  await admin.end();
  await withActor(pool, null, async (tx) => {
    const abierta = async (h: string) => (await one(tx, "select app.invitation_open($1) as ok", [h])).ok;
    assert.equal(await abierta("h-abierta"), true);
    for (const h of ["h-revocada", "h-caducada", "h-no-existe"]) assert.equal(await abierta(h), false, h);
    assert.equal((await tx.query("select * from invitations")).rowCount, 0, "sin actor no se lee la tabla");
  });
});

test("accept_invitation exige actor, da el mismo error por cada causa y crea membresía y concesiones", async () => {
  await withActor(pool, ana, (tx) => invitar(tx, "h-buena", { grants: [{ area, level: "write" }, { area, level: "read" }] }));
  await rechaza(null, DENIED, (tx) => tx.query("select app.accept_invitation('h-buena')"));
  for (const h of ["h-revocada", "h-caducada", "h-no-existe", "h-ana"]) await rechaza(caro, NOT_FOUND, (tx) => tx.query("select app.accept_invitation($1)", [h]), h);
  await rechaza(beto, DUPLICATE, (tx) => tx.query("select app.accept_invitation('h-buena')"), "ya es miembro");
  await withActor(pool, dani, async (tx) => {
    assert.equal((await one(tx, "select app.accept_invitation('h-buena') as ws")).ws, ws);
    assert.deepEqual((await tx.query("select area_id, level from area_grants where user_id = app.user_id()")).rows, [{ area_id: area, level: "write" }]);
    assert.equal((await one(tx, "select app.can($1, 'write') as ok", [area])).ok, true);
    assert.equal((await one(tx, "select app.can($1, 'read') as ok", [otraArea])).ok, false);
  });
  await rechaza(caro, NOT_FOUND, (tx) => tx.query("select app.accept_invitation('h-buena')"), "ya usada");
  const admin = await base.admin();
  try {
    const fila = (await admin.query("select accepted_by, accepted_at from invitations where token_hash = 'h-buena'")).rows[0];
    assert.equal(fila.accepted_by, dani.userId);
    assert.ok(fila.accepted_at);
  } finally {
    await admin.end();
  }
});

test("al aceptar, las áreas de otro espacio no se conceden, y un administrador no necesita concesiones", async () => {
  const ajena = await withActor(pool, caro, async (tx) => (await one(tx, "insert into areas (workspace_id, module, name) values ((select id from workspaces where owner_id = $1 and kind = 'personal'), 'libre', 'Ajena') returning id", [caro.userId])).id as string);
  await withActor(pool, ana, async (tx) => {
    await invitar(tx, "h-mezcla", { grants: [{ area: ajena, level: "define" }, { area: otraArea, level: "read" }] });
    await invitar(tx, "h-admin", { role: "admin", grants: [{ area, level: "read" }] });
  });
  const outsider: Actor = { userId: randomUUID() };
  const otro: Actor = { userId: randomUUID() };
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ema', 'ema')", [outsider.userId]);
    await tx.query("select app.register_user($1, 'fer', 'fer')", [otro.userId]);
  });
  await withActor(pool, outsider, async (tx) => {
    await tx.query("select app.accept_invitation('h-mezcla')");
    assert.deepEqual((await tx.query("select area_id from area_grants where user_id = app.user_id()")).rows, [{ area_id: otraArea }]);
  });
  await withActor(pool, otro, async (tx) => {
    await tx.query("select app.accept_invitation('h-admin')");
    assert.equal((await one(tx, "select role from memberships where user_id = app.user_id() and workspace_id = $1", [ws])).role, "admin");
    assert.equal((await one(tx, "select count(*) as n from area_grants where user_id = app.user_id()")).n, "0");
  });
});

test("al aceptar queda un renglón en el libro, a nombre de quien acepta y sin el token", async () => {
  const admin = await base.admin();
  try {
    const { rows } = await admin.query("select actor_user_id, area_id, reason, target_type from ledger where action = 'accept' and actor_user_id = $1", [dani.userId]);
    assert.deepEqual(rows, [{ actor_user_id: dani.userId, area_id: null, reason: "invitación aceptada", target_type: "invitation" }]);
  } finally {
    await admin.end();
  }
});

test("quien se va borra sus propias concesiones, pero no las de otro", async () => {
  await withActor(pool, ana, async (tx) => {
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
  });
  await withActor(pool, caro, async (tx) => {
    assert.equal((await tx.query("delete from area_grants where user_id = $1", [beto.userId])).rowCount, 0);
  });
  await withActor(pool, dani, async (tx) => {
    assert.equal((await tx.query("delete from area_grants where user_id = $1", [beto.userId])).rowCount, 0);
    assert.equal((await tx.query("delete from area_grants where user_id = app.user_id()")).rowCount, 1);
  });
});
