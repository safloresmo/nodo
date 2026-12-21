import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// La 0016 sobre lo que ya hay en producción (hasta la 0015): marca las colecciones de dinero de Finanzas y no toca datos.
test("0016 encima de datos de la 0015: marca movimientos y cuotas, conserva registros y huellas", async () => {
  const base = await startDatabase("0015");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id;
    const col: Record<string, string> = {};
    for (const key of ["cuentas", "movimientos", "cuotas", "metas"]) {
      col[key] = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, '{\"campos\":{}}', 'finanzas') returning id", [ws, area, key])).rows[0].id;
    }
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, fingerprint, created_by) values ($1, $2, $3, '{}', 'h1', $4), ($1, $2, $3, '{}', null, $4)", [ws, area, col.cuentas, user]);
    const antes = (await admin.query("select count(*)::int as n from records")).rows[0].n;

    assert.equal((await base.migrar()).map((n) => n.slice(0, 4))[0], "0016"); // las posteriores también se aplican encima

    const marcadas = (await admin.query("select key from collections where module_writes_only order by key")).rows.map((r) => r.key);
    assert.deepEqual(marcadas, ["cuotas", "movimientos"]);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, antes);
    // la huella sigue siendo única entre los vivos
    await assert.rejects(admin.query("insert into records (workspace_id, area_id, collection_id, data, fingerprint, created_by) values ($1, $2, $3, '{}', 'h1', $4)", [ws, area, col.cuentas, user]), /records_fingerprint/);
  } finally {
    await admin.end();
    await base.stop();
  }
});
