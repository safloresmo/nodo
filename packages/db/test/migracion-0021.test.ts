import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Lo que hay hoy en producción (hasta la 0020): la 0021 se aplica encima sin tocar sus datos, y lo que ya estaba como
// área de Trabajo genérica (colecciones sin dueño de módulo) sigue siendo libre: las reglas solo valen para lo del módulo.
test("0021 encima de una base en la 0020: conserva los datos, no toca lo genérico y no queda nada pendiente", async () => {
  const base = await startDatabase("0020");
  const admin = await base.admin();
  try {
    const usuario = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [usuario])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'trabajo', 'Trabajo') returning id", [ws])).rows[0].id;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'turnos', 'Turnos', $3) returning id", [ws, area, JSON.stringify({ campos: { entrada: { tipo: "texto" }, salida: { tipo: "texto" } }, orden: ["entrada", "salida"] })])).rows[0].id;
    // un turno genérico «al revés»: antes de la 0021 se podía y la migración no lo juzga
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ws, area, col, JSON.stringify({ entrada: "22:30", salida: "05:30" }), usuario]);
    const antes = (await admin.query("select count(*)::int as n from records")).rows[0].n;

    // las posteriores a la 0021 no son de esta prueba
    assert.equal((await base.migrar())[0]!.slice(0, 4), "0021");
    assert.deepEqual(await base.migrar(), []);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, antes);
    // lo genérico sigue libre
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ws, area, col, JSON.stringify({ entrada: "23:00", salida: "06:00" }), usuario]);
    // y las reglas del módulo existen
    assert.equal((await admin.query("select count(*)::int as n from pg_trigger where tgname in ('records_4_work', 'records_6_work_tree')")).rows[0].n, 2);
  } finally {
    await admin.end();
    await base.stop();
  }
});
