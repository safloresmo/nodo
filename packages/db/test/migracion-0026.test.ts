import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Lo que hay en producción (hasta la 0020): la 0026 declara las reglas de persona de las colecciones de Casa que ya existen y
// cierra las ausencias a las llaves, sin tocar un solo registro.
test("0026 encima de una base en la 0020: pone las reglas de persona a Casa, cierra ausencias y conserva los datos", async () => {
  const base = await startDatabase("0020");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws])).rows[0].id;
    const col = async (key: string, modulo: string | null, soloModulo: boolean) =>
      (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module, module_writes_only) values ($1, $2, $3, $3, '{\"campos\":{}}', $4, $5) returning id", [ws, area, key, modulo, soloModulo])).rows[0].id as string;
    const claves = ["super", "quehaceres", "gastos", "partes", "liquidaciones", "hechos", "ausencias", "vencimientos"];
    for (const k of claves) await col(k, "casa", ["gastos", "partes", "liquidaciones", "hechos"].includes(k));
    const propia = await col("cosas", null, false);
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4)", [ws, area, propia, user]);

    // pueden aplicarse otras de número menor que llegaron después
    assert.ok((await base.migrar()).some((n) => n.startsWith("0026")));
    const filas = Object.fromEntries((await admin.query("select key, own_rules, module_writes_only from collections where area_id = $1", [area])).rows.map((r) => [r.key, r]));
    assert.deepEqual(filas.gastos.own_rules, { soloCreador: true, soloPropio: ["pago"] });
    assert.deepEqual(filas.partes.own_rules, { soloCreador: true, relacionPropia: ["gasto"] });
    assert.deepEqual(filas.liquidaciones.own_rules, { soloCreador: true, alMenosUno: [["de", "a"]] });
    assert.deepEqual(filas.ausencias.own_rules, { filaDe: "persona" });
    assert.deepEqual(filas.hechos.own_rules, { filaDe: "persona" });
    assert.deepEqual(filas.quehaceres.own_rules, { cedible: ["responsable_id"], soloPropio: ["ultimo_por"] });
    assert.deepEqual(filas.super.own_rules, { soloPropio: ["comprado_por"] });
    assert.deepEqual(filas.vencimientos.own_rules, {});
    assert.deepEqual(filas.cosas.own_rules, {}, "lo que no es de un módulo no se toca");
    assert.deepEqual(Object.keys(filas).filter((k) => filas[k].module_writes_only).sort(), ["ausencias", "gastos", "hechos", "liquidaciones", "partes"]);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, 1);
    // una colección que no es de un módulo no puede traer reglas de persona
    await assert.rejects(admin.query("update collections set own_rules = '{\"soloCreador\": true}' where id = $1", [propia]), /collections_own_rules/);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
