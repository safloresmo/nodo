import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Lo que hay en producción (hasta la 0018): la 0019 y la 0020 se aplican encima sin tocar sus datos.
test("0019 y 0020 encima de una base en la 0018: conservan los datos y no queda nada pendiente", async () => {
  const base = await startDatabase("0018");
  const admin = await base.admin();
  try {
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [randomUUID()])).rows[0].ws;
    await admin.query("insert into areas (workspace_id, module, name) values ($1, 'salud', 'Salud')", [ws]);
    const antes = (await admin.query("select count(*)::int as n from areas")).rows[0].n;

    // las posteriores a la 0020 no son de esta prueba
    assert.deepEqual((await base.migrar()).map((n) => n.slice(0, 4)).filter((n) => n <= "0020"), ["0019", "0020"]);
    assert.deepEqual(await base.migrar(), []);
    assert.equal((await admin.query("select count(*)::int as n from areas")).rows[0].n, antes);
  } finally {
    await admin.end();
    await base.stop();
  }
});
