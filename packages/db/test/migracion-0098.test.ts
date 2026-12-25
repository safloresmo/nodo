import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Encima de la 0097: en la colección de un módulo, un campo «propio» se puede renombrar y retirar; uno del módulo, no.

test("0098 deja cambiar los campos propios y protege los del módulo", async () => {
  const base = await startDatabase("0097");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws])).rows[0].id;
    const esquema = { campos: { cosa: { tipo: "texto" }, x_color: { tipo: "texto", propio: true, etiqueta: "Color" } } };
    const id = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'plantas', 'Plantas', $3, 'casa') returning id", [ws, area, JSON.stringify(esquema)])).rows[0].id as string;
    const poner = (campos: object) => admin.query("update collections set schema = $2 where id = $1", [id, JSON.stringify({ campos })]);
    await assert.rejects(poner({ ...esquema.campos, x_color: { tipo: "texto", propio: true, etiqueta: "Otro" } }), /NI001|módulo/, "antes de la 0098 no se podía");
    assert.ok((await base.migrar()).some((n) => n.startsWith("0098")));
    await poner({ ...esquema.campos, x_color: { tipo: "texto", propio: true, etiqueta: "Otro", oculto: true } });
    await assert.rejects(poner({ ...esquema.campos, cosa: { tipo: "texto", etiqueta: "Mía" } }), /es de un módulo/);
    await assert.rejects(poner({ cosa: esquema.campos.cosa }), /es de un módulo/, "un campo propio tampoco desaparece");
    await assert.rejects(poner({ ...esquema.campos, x_color: { tipo: "numero", propio: true } }), /es de un módulo/);
    await assert.rejects(poner({ ...esquema.campos, x_color: { tipo: "texto" } }), /es de un módulo/);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
