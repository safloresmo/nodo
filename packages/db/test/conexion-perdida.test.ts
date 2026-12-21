import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as esperar } from "node:timers/promises";
import { createPool, withActor } from "../src/index.ts";
import { startDatabase } from "./base.ts";

test("si la base corta una conexión en uso, falla esa operación y las siguientes siguen", async () => {
  const base = await startDatabase();
  const pool = createPool(base.appUrl, 1);
  const admin = await base.admin();
  try {
    await assert.rejects(
      withActor(pool, null, async (tx) => {
        const { pid } = (await tx.query("select pg_backend_pid() as pid")).rows[0];
        await admin.query("select pg_terminate_backend($1)", [pid]);
        await esperar(200); // el corte llega sin ninguna consulta en curso
        await tx.query("select 1");
      }),
    );
    const { rows } = await withActor(pool, null, (tx) => tx.query("select 1 as ok"));
    assert.equal(rows[0].ok, 1);
  } finally {
    await admin.end();
    await pool.end();
    await base.stop();
  }
});
