import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// El listado de una colección (vivos, del más nuevo al más viejo) se sirve del índice y no recorre toda la tabla.

test("0049: el listado por id usa su índice y el libro tiene índice por lote", async () => {
  const base = await startDatabase();
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws])).rows[0].id;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, JSON.stringify({ campos: { nombre: { tipo: "texto" } } })])).rows[0].id;
    const otra = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'otras', 'Otras', $3) returning id", [ws, area, JSON.stringify({ campos: { nombre: { tipo: "texto" } } })])).rows[0].id;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select $1, $2, $3, '{\"nombre\":\"x\"}', $4 from generate_series(1, 300)", [ws, area, col, user]);
    // la colección buscada es la más vieja entre muchos registros ajenos: recorrer la llave primaria sale caro
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select $1, $2, $3, '{\"nombre\":\"x\"}', $4 from generate_series(1, 5000)", [ws, area, otra, user]);
    await admin.query("analyze records");
    const plan = (await admin.query("explain select id from records where collection_id = $1 and not archived order by id desc limit 100", [col])).rows.map((r) => r["QUERY PLAN"]).join("\n");
    assert.match(plan, /records_vivos_por_id/);
    const indices = (await admin.query("select indexname from pg_indexes where indexname in ('records_vivos_por_id', 'ledger_lote')")).rows;
    assert.equal(indices.length, 2);
  } finally {
    await admin.end();
    await base.stop();
  }
});
