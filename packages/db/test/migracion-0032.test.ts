import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Lo que hay en producción (hasta la 0030): la 0032 solo añade el disparador de retiro y no toca un solo registro.
test("0032 encima de una base en la 0030: añade el disparador de retiro y conserva los datos", async () => {
  const base = await startDatabase("0030");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'cuentas', 'Cuentas', '{\"campos\":{}}', 'finanzas') returning id", [ws, area])).rows[0].id;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"clase\":\"inversion\"}', $4)", [ws, area, col, user]);
    assert.equal((await admin.query("select 1 from pg_trigger where tgname = 'records_9_retirement'")).rowCount, 0);

    // pueden aplicarse otras de número menor que llegaron después
    assert.ok((await base.migrar()).some((n) => n.startsWith("0032")));
    assert.equal((await admin.query("select 1 from pg_trigger where tgname = 'records_9_retirement'")).rowCount, 1);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, 1);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
