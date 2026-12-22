import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "../src/index.ts";
import { startDatabase } from "./base.ts";

const CHECK = "23514";
const DENEGADO = "42501";
const cosa = (n: number, extra: object = {}) => ({ id: `c${n}`, texto: `Cosa ${n}`, ...extra });
const ins = "insert into day_plans (user_id, day, items) values (app.user_id(), $1, $2)";

test("0059: el plan del día es de cada quien, una llave no entra y la base pone sus límites", async () => {
  // una base de antes de esta migración, que la recibe sin tocar lo que ya había
  const base = await startDatabase("0058");
  const pool = createPool(base.appUrl, 4);
  const admin = await base.admin();
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    await withActor(pool, null, async (tx) => {
      await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]);
      await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    });
    assert.equal((await admin.query("select to_regclass('day_plans') as t")).rows[0].t, null);
    const perfiles = (await admin.query("select count(*)::int as n from profiles")).rows[0].n;
    assert.equal((await base.migrar())[0], "0059_tu_dia.sql");
    assert.equal((await admin.query("select count(*)::int as n from profiles")).rows[0].n, perfiles, "lo anterior sigue ahí");

    await withActor(pool, ana, (tx) => tx.query(ins, ["2026-12-22", JSON.stringify([cosa(1), cosa(2)])]));
    // Beto no ve el plan de Ana, ni lo cambia, ni escribe a nombre de ella
    await withActor(pool, beto, async (tx) => {
      assert.equal((await tx.query("select 1 from day_plans")).rowCount, 0);
      assert.equal((await tx.query("update day_plans set note = 'x' where day = '2026-12-22'")).rowCount, 0);
      await assert.rejects(tx.query("insert into day_plans (user_id, day) values ($1, '2026-12-23')", [ana.userId]), (e: any) => e.code === DENEGADO);
    });
    await withActor(pool, beto, (tx) => tx.query(ins, ["2026-12-22", "[]"]));
    assert.equal((await admin.query("select count(*)::int as n from day_plans")).rows[0].n, 2);
    // una persona, un plan por día
    await assert.rejects(withActor(pool, ana, (tx) => tx.query(ins, ["2026-12-22", "[]"])), (e: any) => e.code === "23505");

    // una llave, aunque sea de Ana, no lee ni escribe
    const llave: Actor = { userId: ana.userId, keyId: randomUUID() };
    await withActor(pool, llave, async (tx) => {
      assert.equal((await tx.query("select 1 from day_plans")).rowCount, 0);
      assert.equal((await tx.query("update day_plans set note = 'x'")).rowCount, 0);
    });
    await assert.rejects(withActor(pool, llave, (tx) => tx.query(ins, ["2026-12-24", "[]"])), (e: any) => e.code === DENEGADO);

    // sin actor no hay nada; y nadie borra desde la aplicación
    await withActor(pool, null, async (tx) => assert.equal((await tx.query("select 1 from day_plans")).rowCount, 0));
    await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from day_plans")), (e: any) => e.code === DENEGADO);

    // límites: seis cosas, una sin texto, un texto de 201 letras, no ser lista, una línea de 281, una cosa enorme
    const rechaza = (dia: string, items: unknown, nota: string | null = null) =>
      assert.rejects(withActor(pool, ana, (tx) => tx.query("insert into day_plans (user_id, day, items, note) values (app.user_id(), $1, $2, $3)", [dia, JSON.stringify(items), nota])), (e: any) => e.code === CHECK, `${dia}`);
    await withActor(pool, ana, (tx) => tx.query(ins, ["2026-12-25", JSON.stringify([1, 2, 3, 4, 5].map((n) => cosa(n)))]));
    await rechaza("2026-12-26", [1, 2, 3, 4, 5, 6].map((n) => cosa(n)));
    await rechaza("2026-12-26", [{ id: "a" }]);
    await rechaza("2026-12-26", [{ id: "a", texto: "" }]);
    await rechaza("2026-12-26", [{ id: "a", texto: "x".repeat(201) }]);
    await rechaza("2026-12-26", [{ texto: "sin id" }]);
    await rechaza("2026-12-26", ["texto suelto"]);
    await rechaza("2026-12-26", { id: "a", texto: "no es lista" });
    await rechaza("2026-12-26", [1, 2, 3, 4, 5].map((n) => cosa(n, { ir: "y".repeat(1500) })));
    await rechaza("2026-12-26", [], "n".repeat(281));
    await withActor(pool, ana, (tx) => tx.query("insert into day_plans (user_id, day, items, note) values (app.user_id(), '2026-12-26', $1, $2)", [JSON.stringify([cosa(1, { texto: "x".repeat(200) })]), "n".repeat(280)]));
    // editar cuenta igual
    await assert.rejects(withActor(pool, ana, (tx) => tx.query("update day_plans set items = $1 where day = '2026-12-25'", [JSON.stringify([1, 2, 3, 4, 5, 6].map((n) => cosa(n)))])), (e: any) => e.code === CHECK);

    // la cuenta se lleva su plan, el de nadie más
    await admin.query("delete from workspaces where owner_id = $1", [ana.userId]);
    await admin.query("delete from profiles where user_id = $1", [ana.userId]);
    assert.deepEqual((await admin.query("select user_id from day_plans")).rows, [{ user_id: beto.userId }]);
  } finally {
    await admin.end();
    await pool.end();
    await base.stop();
  }
});
