import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Encima de la 0086: el «lugar» del súper de Casa que ya existe gana «opciones_propias»; las demás colecciones no cambian.

test("0087 marca el lugar del súper de Casa y deja el resto como estaba", async () => {
  const base = await startDatabase("0086");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws])).rows[0].id;
    const esquema = JSON.stringify({ campos: { cosa: { tipo: "texto" }, lugar: { tipo: "texto", opciones: ["Súper", "Otro"] } } });
    const coleccion = async (clave: string, modulo: string | null) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, $5) returning id", [ws, area, clave, esquema, modulo])).rows[0].id as string;
    const superCasa = await coleccion("super", "casa");
    const libre = await coleccion("super_libre", null);
    assert.ok((await base.migrar()).some((n) => n.startsWith("0087")));
    const lugar = async (id: string) => (await admin.query("select schema->'campos'->'lugar' as lugar from collections where id = $1", [id])).rows[0].lugar;
    assert.deepEqual(await lugar(superCasa), { tipo: "texto", opciones: ["Súper", "Otro"], opciones_propias: true });
    assert.deepEqual(await lugar(libre), { tipo: "texto", opciones: ["Súper", "Otro"] });
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
