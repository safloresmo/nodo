import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// La 0080 cambia el nombre de fábrica «Deseados» por «Por comprar» y respeta los nombres que puso la persona.

test("0080: cambia solo los nombres de fábrica, y un tablero sin editar sigue sin editar", async () => {
  const base = await startDatabase("0076");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = async (modulo: string, nombre: string) => (await admin.query("insert into areas (workspace_id, module, name) values ($1, $2, $3) returning id", [ws, modulo, nombre])).rows[0].id as string;
    const tablero = async (a: string, nombre: string, version: number, fabrica: number | null) =>
      (await admin.query("insert into dashboards (workspace_id, area_id, name, definition, version, factory_version) values ($1, $2, $3, '{\"bloques\":[]}', $4, $5) returning id", [ws, a, nombre, version, fabrica])).rows[0].id as string;
    const [deFabrica, propia, ajena] = [await area("deseados", "Deseados"), await area("deseados", "Mis antojos"), await area("libre", "Deseados")];
    const [nuevo, alDia, editado, otro] = [await tablero(deFabrica, "Deseados", 1, null), await tablero(propia, "Deseados", 4, 4), await tablero(propia, "Deseados", 5, 2), await tablero(ajena, "Deseados", 1, null)];
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'deseados', 'Deseados', '{\"campos\":{\"cosa\":{\"tipo\":\"texto\"}}}', 'deseados') returning id", [ws, deFabrica])).rows[0].id as string;

    assert.ok((await base.migrar()).some((n) => n.startsWith("0080")));

    const nombre = async (tabla: string, id: string) => (await admin.query(`select name from ${tabla} where id = $1`, [id])).rows[0].name;
    assert.deepEqual([await nombre("areas", deFabrica), await nombre("areas", propia), await nombre("areas", ajena)], ["Por comprar", "Mis antojos", "Deseados"]);
    assert.equal(await nombre("collections", col), "Por comprar");
    const t = async (id: string) => (await admin.query("select name, version, factory_version from dashboards where id = $1", [id])).rows[0];
    assert.deepEqual(await t(nuevo), { name: "Por comprar", version: 2, factory_version: 2 });
    assert.deepEqual(await t(alDia), { name: "Por comprar", version: 5, factory_version: 5 });
    assert.deepEqual(await t(editado), { name: "Por comprar", version: 6, factory_version: 2 }, "lo editado sigue contando como editado");
    assert.deepEqual(await t(otro), { name: "Deseados", version: 1, factory_version: null });
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
