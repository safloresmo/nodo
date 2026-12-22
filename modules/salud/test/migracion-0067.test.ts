import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// Sobre una base en la 0066: la 0067 solo añade tablas. Lo que había queda igual y las reglas valen desde ahí, también por la vía cruda:
// cada fila es de su autor, el síntoma y el día van de la mano y un día no se anota más allá de mañana.

test("0067: se aplica sobre una base en la 0066 sin tocar lo que había y deja las reglas de ánimo y síntomas", async () => {
  const base = await startDatabase("0066");
  const admin = await base.admin();
  const pool = createPool(base.appUrl, 2);
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
    await admin.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await admin.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'salud', 'Salud') returning id", [ws])).rows[0].id as string;
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, ws, beto.userId]);
    const antes = (await admin.query("select id, name, module from areas order by id")).rows;

    assert.equal((await admin.query("select to_regclass('mood_days') as t")).rows[0].t, null);
    assert.ok((await base.migrar()).some((n) => n.startsWith("0067")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select id, name, module from areas order by id")).rows, antes);

    const como = <T>(actor: Actor, fn: (q: (t: string, p?: unknown[]) => Promise<any>) => Promise<T>) => withActor(pool, actor, (tx) => fn((t, p) => tx.query(t, p)));
    const s = (await como(ana, async (q) => (await q("insert into symptoms (user_id, area_id, name) values ($1, $2, 'Dolor de cabeza') returning id", [ana.userId, area])).rows[0].id)) as string;
    await assert.rejects(como(ana, (q) => q("insert into symptoms (user_id, area_id, name) values ($1, $2, 'dolor DE cabeza')", [ana.userId, area])), /symptoms_name/);
    await assert.rejects(como(ana, (q) => q("insert into symptoms (user_id, area_id, name) values ($1, $2, '')", [ana.userId, area])));
    await assert.rejects(como(ana, (q) => q("insert into mood_days (user_id, area_id, day, mood) values ($1, $2, '2026-12-10', 6)", [ana.userId, area])));
    await assert.rejects(como(ana, (q) => q("insert into mood_days (user_id, area_id, day) values ($1, $2, '2026-12-10')", [ana.userId, area])), /check|mood_days/, "un día sin ánimo ni nota no existe");
    await assert.rejects(como(ana, (q) => q("insert into mood_days (user_id, area_id, day, mood) values ($1, $2, '2999-01-01', 3)", [ana.userId, area])), /aún no llega/);
    await assert.rejects(como(ana, (q) => q("insert into symptom_days (user_id, area_id, symptom_id, day, strength) values ($1, $2, $3, '2026-12-10', 4)", [ana.userId, area, s])));
    // un síntoma de otra persona no se usa aunque el día sea propio
    const sb = (await como(beto, async (q) => (await q("insert into symptoms (user_id, area_id, name) values ($1, $2, 'Cansancio') returning id", [beto.userId, area])).rows[0].id)) as string;
    await assert.rejects(como(ana, (q) => q("insert into symptom_days (user_id, area_id, symptom_id, day, strength) values ($1, $2, $3, '2026-12-10', 1)", [ana.userId, area, sb])));
    await assert.rejects(como(beto, (q) => q("insert into mood_days (user_id, area_id, day, mood) values ($1, $2, '2026-12-10', 3)", [ana.userId, area])), /row-level security/);
    // borrar el área se lleva todo
    await admin.query("delete from areas where id = $1", [area]);
    assert.equal((await admin.query("select count(*)::int as n from symptoms")).rows[0].n, 0);
  } finally {
    await pool.end();
    await admin.end();
    await base.stop();
  }
});
