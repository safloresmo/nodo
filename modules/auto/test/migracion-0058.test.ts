import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// Hasta la 0057 la foto de ticket solo cabía en un movimiento de Finanzas: la 0058 la deja también en un auto, y en nada más.

const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

test("0058: la foto de ticket cabe en un auto, no en sus placas, y quien no tiene acceso no la ve ni la quita", async () => {
  const base = await startDatabase("0057");
  const admin = await base.admin();
  const pool = createPool(base.appUrl, 2);
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    const cleo: Actor = { userId: randomUUID() };
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
    await admin.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await admin.query("select app.register_user($1, 'cleo', 'Cleo')", [cleo.userId]);
    await admin.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'auto', 'Auto') returning id", [ws])).rows[0].id as string;
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'auto') returning id", [ws, area, clave, JSON.stringify({ campos: { nombre: { tipo: "texto" } }, orden: ["nombre"] })])).rows[0].id as string;
    const [autos, placas] = [await col("autos"), await col("placas")];
    // sin las reglas de Auto: aquí solo importa quién puede poner la foto y dónde
    const nuevo = async (coleccion: string) => {
      await admin.query("set session_replication_role = replica");
      return (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4) returning id", [ws, area, coleccion, ana.userId])).rows[0].id as string;
    };
    const auto = await nuevo(autos);
    const placa = await nuevo(placas);
    const poner = (actor: Actor, registro: string) => withActor(pool, actor, async (tx) => (await tx.query("select app.ticket_poner($1, 'image/jpeg', 1, 1, $2, 1000000) as r", [registro, FOTO])).rows[0].r as string);

    assert.equal(await poner(ana, auto), "no_existe", "antes de la 0058 un auto no admite foto");
    assert.ok((await base.migrar()).some((n) => n.startsWith("0058")));
    assert.deepEqual(await base.migrar(), []);

    assert.equal(await poner(ana, auto), "ok");
    assert.equal(await poner(ana, placa), "no_existe", "la placa es otra colección: no lleva foto");
    assert.equal(await poner(beto, auto), "sin_permiso", "quien solo lee no la cambia");
    assert.equal(await poner(cleo, auto), "no_existe", "quien no tiene acceso no sabe que existe");
    const estado = (actor: Actor) => withActor(pool, actor, async (tx) => (await tx.query("select * from app.ticket_estado($1)", [auto])).rows);
    assert.equal((await estado(ana)).length, 1);
    assert.equal((await estado(beto)).length, 1, "quien lee la ve");
    assert.equal((await estado(cleo)).length, 0);
    const quitar = (actor: Actor) => withActor(pool, actor, async (tx) => (await tx.query("select app.ticket_quitar($1) as ok", [auto])).rows[0].ok as boolean);
    assert.equal(await quitar(cleo), false);
    assert.equal(await quitar(beto), false);
    assert.equal(await quitar(ana), true);
    assert.equal((await estado(ana)).length, 0);
    // un movimiento de Finanzas sigue como estaba
    const areaF = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id as string;
    const movs = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'movimientos', 'Movimientos', '{\"campos\":{}}', 'finanzas') returning id", [ws, areaF])).rows[0].id as string;
    const mov = (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4) returning id", [ws, areaF, movs, ana.userId])).rows[0].id as string;
    assert.equal(await poner(ana, mov), "ok");
  } finally {
    await pool.end();
    await admin.end();
    await base.stop();
  }
});
