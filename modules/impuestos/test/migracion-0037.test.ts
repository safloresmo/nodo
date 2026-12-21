import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// Lo que hay en producción (hasta la 0035): la 0037 solo añade las reglas de Impuestos y las funciones para convertir un área, sin
// tocar un solo registro ni un área que ya existe.

test("0037 encima de una base en la 0035: no toca lo que había y deja las reglas de Impuestos listas", async () => {
  const base = await startDatabase("0035");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'impuestos', 'Impuestos') returning id", [ws])).rows[0].id as string;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'deducciones', 'Deducciones', $3) returning id", [ws, area, JSON.stringify({ campos: { concepto: { tipo: "texto" } }, orden: ["concepto"] })])).rows[0].id as string;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"concepto\":\"Algo\"}', $4)", [ws, area, col, user]);

    // otras migraciones pueden aplicarse en la misma pasada: aquí importa que entre la 0037
    assert.ok(((await base.migrar()).map((n) => n.slice(0, 4))).some((n: string) => n.startsWith("0037")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select data, version from records where collection_id = $1", [col])).rows, [{ data: { concepto: "Algo" }, version: 1 }]);
    assert.equal((await admin.query("select owner_module from collections where id = $1", [col])).rows[0].owner_module, null);
    const funciones = (await admin.query("select proname from pg_proc where proname in ('impuestos_adopt', 'impuestos_release_area', 'check_tax_record') order by proname")).rows.map((r) => r.proname);
    assert.deepEqual(funciones, ["check_tax_record", "impuestos_adopt", "impuestos_release_area"]);

    // una colección del módulo: la base rechaza un monto con decimales y un porcentaje fuera de rango
    const modulo = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'pagos', 'Pagos', $3, 'impuestos') returning id", [ws, area, JSON.stringify({ campos: { monto: { tipo: "dinero", moneda: "MXN" } } })])).rows[0].id as string;
    const inserta = (data: object) => admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ws, area, modulo, JSON.stringify(data), user]);
    await assert.rejects(inserta({ tipo: "otro", monto: 10.5 }), /entero de centavos/);
    await assert.rejects(inserta({ tipo: "otro", monto: 0 }), /mayor que cero/);
    await inserta({ tipo: "otro", monto: 1050 });
  } finally {
    await admin.end();
    await base.stop();
  }
});
