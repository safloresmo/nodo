import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// Sobre una base en la 0061: la 0062 solo añade. Lo que había queda igual, las reglas de las tandas valen desde ahí también por la vía cruda
// y quien no tiene acceso al área no ve nada de ellas.

test("0062: se aplica sin tocar lo que había y deja las reglas de las tandas; otra persona no ve nada", async () => {
  const base = await startDatabase("0061");
  const admin = await base.admin();
  const pool = createPool(base.appUrl, 2);
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
    await admin.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'finanzas') returning id", [ws, area, clave, JSON.stringify({ campos: {}, orden: [] })])).rows[0].id as string;
    const [cuentas, tandas, lugares, pagos] = [await col("cuentas"), await col("tandas"), await col("tanda_lugares"), await col("tanda_pagos")];
    await admin.query("set session_replication_role = replica");
    const nuevo = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, coleccion, JSON.stringify(data), ana.userId])).rows[0].id as string;
    const cuenta = await nuevo(cuentas, { nombre: "Tanda Oficina", clase: "prestamo", moneda: "MXN" });
    const banco = await nuevo(cuentas, { nombre: "Banco", clase: "corriente", moneda: "MXN" });
    await admin.query("set session_replication_role = origin");
    const antes = (await admin.query("select id, version, data, archived from records order by id")).rows;

    assert.ok((await base.migrar()).some((n) => n.startsWith("0062")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select id, version, data, archived from records order by id")).rows, antes, "ni un registro cambió");

    const crudo = (actor: typeof ana, coleccion: string, data: object) =>
      withActor(pool, actor, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id()) returning id", [ws, area, coleccion, JSON.stringify(data)]));
    const tanda = { nombre: "Oficina", rol: "participo", aportacion: 100_000, frecuencia: "mensual", primera_fecha: "2027-01-31", cuenta };
    await assert.rejects(crudo(ana, tandas, { ...tanda, rol: "ayudo" }), /se participa o se organiza/);
    await assert.rejects(crudo(ana, tandas, { ...tanda, frecuencia: "diaria" }), /semanal, quincenal o mensual/);
    await assert.rejects(crudo(ana, tandas, { ...tanda, aportacion: 10.5 }), /entero de centavos/);
    await assert.rejects(crudo(ana, tandas, { ...tanda, cuenta: banco }), /préstamo en pesos/);
    const t = (await crudo(ana, tandas, tanda)).rows[0].id as string;
    await assert.rejects(crudo(ana, lugares, { tanda: randomUUID(), nombre: "A", numero: 1 }), /no existe|apunta/);
    const l1 = (await crudo(ana, lugares, { tanda: t, nombre: "A", numero: 1 })).rows[0].id as string;
    await assert.rejects(crudo(ana, pagos, { tanda: t, lugar: l1, turno: 2, fecha: "2027-01-31", monto: 100 }), /del 1 al 1/);
    await crudo(ana, pagos, { tanda: t, lugar: l1, turno: 1, fecha: "2027-01-31", monto: 60_000 });
    await assert.rejects(crudo(ana, pagos, { tanda: t, lugar: l1, turno: 1, fecha: "2027-01-31", monto: 40_001 }), /no pasa de la aportación/);
    await crudo(ana, pagos, { tanda: t, lugar: l1, turno: 1, fecha: "2027-01-31", monto: 40_000 });

    const vistos = (actor: typeof ana) => withActor(pool, actor, async (tx) => (await tx.query("select count(*)::int as n from records where collection_id = any($1::uuid[])", [[tandas, lugares, pagos]])).rows[0].n as number);
    assert.equal(await vistos(ana), 4);
    assert.equal(await vistos(beto), 0, "quien no tiene acceso al área no ve nada de las tandas");
  } finally {
    await pool.end();
    await admin.end();
    await base.stop();
  }
});
