import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// La 0097 añade los campos de Steam a los títulos de un área de Ver y jugar que ya existía, sin tocar sus registros.

test("0097 encima de una base en la 0096: el área vieja recibe los campos de Steam una sola vez y sus títulos quedan igual", async () => {
  const base = await startDatabase("0096");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'ver', 'Ver') returning id", [ws])).rows[0].id as string;
    const schema = { campos: { nombre: { tipo: "texto", etiqueta: "Título" }, nota: { tipo: "texto", etiqueta: "Nota" } }, orden: ["nombre", "nota"] };
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'titulos', 'Títulos', $3, 'ver') returning id", [ws, area, JSON.stringify(schema)])).rows[0].id as string;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"nombre\":\"Dark\"}', $4)", [ws, area, col, user]);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0097")));
    assert.deepEqual(await base.migrar(), []);
    const { rows } = await admin.query("select schema, version from collections where id = $1", [col]);
    assert.deepEqual(rows[0].schema.orden, ["nombre", "nota", "steam_appid", "minutos_steam", "trakt_id"]);
    assert.equal(rows[0].schema.campos.minutos_steam.tipo, "entero");
    assert.equal(rows[0].version, 3);
    assert.deepEqual((await admin.query("select data, version from records where collection_id = $1", [col])).rows, [{ data: { nombre: "Dark" }, version: 1 }]);
  } finally {
    await admin.end();
    await base.stop();
  }
});
