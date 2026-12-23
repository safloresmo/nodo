import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// Lo que hay hasta la 0074: la 0075 solo añade las reglas de Mascotas, sin tocar un registro ni un área que ya existe, y no admite repetirse.

test("0075 encima de una base en la 0074: no toca lo que había y deja las reglas de Mascotas listas", async () => {
  const base = await startDatabase("0074");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Libre') returning id", [ws])).rows[0].id as string;
    const libre = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, JSON.stringify({ campos: { mascota: { tipo: "texto" } }, orden: ["mascota"] })])).rows[0].id as string;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"mascota\":\"no es una mascota\"}', $4)", [ws, area, libre, user]);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0075")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select data, version from records where collection_id = $1", [libre])).rows, [{ data: { mascota: "no es una mascota" }, version: 1 }]);
    assert.deepEqual((await admin.query("select proname from pg_proc where proname in ('check_mascotas_record', 'check_mascotas_tree') order by proname")).rows.map((r) => r.proname), ["check_mascotas_record", "check_mascotas_tree"]);

    const areaM = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'mascotas', 'Mascotas') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'mascotas') returning id", [ws, areaM, clave, JSON.stringify({ campos: { mascota: { tipo: "texto" } }, orden: ["mascota"] })])).rows[0].id as string;
    const [mascotas, pesos] = [await col("mascotas"), await col("pesos")];
    const inserta = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, areaM, coleccion, JSON.stringify(data), user])).rows[0].id as string;
    const luna = await inserta(mascotas, { nombre: "Luna", especie: "Perro" });
    await assert.rejects(inserta(mascotas, { nombre: " luna ", especie: "Gato" }), /ya hay una mascota con ese nombre/);
    await assert.rejects(inserta(pesos, { mascota: luna, fecha: "2026-12-01", kilos: 12.34 }), /un decimal/);
    await inserta(pesos, { mascota: luna, fecha: "2026-12-01", kilos: 12.3 });
  } finally {
    await admin.end();
    await base.stop();
  }
});
