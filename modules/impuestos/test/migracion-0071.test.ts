import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// Hasta la 0068 no había cotejo: la 0071 solo añade el disparador de sus tres colecciones, sin tocar un registro ni lo de Impuestos.

test("0071 encima de la 0068: no toca lo que había y desde entonces la base cuida el cotejo", async () => {
  const base = await startDatabase("0068");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'impuestos', 'Impuestos') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'impuestos') returning id", [ws, area, clave, JSON.stringify({ campos: { monto: { tipo: "dinero", moneda: "MXN" } } })])).rows[0].id as string;
    const pagos = await col("pagos");
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"tipo\":\"otro\",\"monto\":1050}', $4)", [ws, area, pagos, user]);
    // un comprobante que existía antes de la regla (con decimales) no se toca: la regla solo mira lo que se escribe después
    const comprobantes = await col("cotejo_comprobantes");
    const mete = (coleccion: string, data: object) => admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [ws, area, coleccion, JSON.stringify(data), user]);
    await mete(comprobantes, { uuid: "x", tipo: "N", monto: 10.5 });

    assert.ok((await base.migrar()).some((n) => n.startsWith("0071")));
    assert.deepEqual(await base.migrar(), []);
    assert.equal((await admin.query("select count(*)::int as n from records where area_id = $1", [area])).rows[0].n, 2);

    const uuid = "00000000-0000-4000-8000-000000000001";
    await assert.rejects(mete(comprobantes, { uuid, fecha: "2098-01-01", tipo: "N", monto: 10.5 }), /entero de centavos/);
    await mete(comprobantes, { uuid, fecha: "2098-01-01", tipo: "N", monto: 1050 });
    await assert.rejects(mete(comprobantes, { uuid, fecha: "2098-01-01", tipo: "N", monto: 1050 }), /ya está guardado/);
    await assert.rejects(mete(comprobantes, { uuid: "00000000-0000-4000-8000-000000000002", fecha: "2098-01-01", tipo: "X", monto: 1 }), /N, I o E/);
    const cargas = await col("cotejo_cargas");
    await mete(cargas, { ejercicio: 2098, via: "totales", corte: "2098-12-01", traido: "2098-12-02" });
    await assert.rejects(mete(cargas, { ejercicio: 2098, via: "totales", corte: "2098-12-05", traido: "2098-12-06" }), /ya hay una carga/);
    await mete(cargas, { ejercicio: 2098, via: "xml", corte: "2098-12-05", traido: "2098-12-06" });
    const notas = await col("cotejo_notas");
    await mete(notas, { ejercicio: 2098, clave: "r:1", estado: "pedido", fecha: "2098-12-01" });
    await assert.rejects(mete(notas, { ejercicio: 2098, clave: "r:1", estado: "entendido", fecha: "2098-12-02" }), /ya tiene su nota/);
    await mete(notas, { ejercicio: 2098, clave: "r:1", estado: "confirmado", fecha: "2098-12-02" });
    await assert.rejects(mete(notas, { ejercicio: 2098, clave: "r:1", estado: "confirmado", fecha: "2098-12-03" }), /ya tiene su nota/);
    await mete(notas, { ejercicio: 2098, clave: "r:1", estado: "arreglado", fecha: "2098-12-02" });
    // lo que no es del módulo o no es del cotejo no se revisa
    await mete(pagos, { tipo: "otro", monto: 2000 });
  } finally {
    await admin.end();
    await base.stop();
  }
});
