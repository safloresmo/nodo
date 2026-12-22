import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// Sobre una base en la 0059: la 0060 solo añade. Lo que había queda igual, la foto de la caja cabe en una medicina (y en nada más
// de Salud) y las reglas de Medicinas valen desde ahí, también por la vía cruda.

const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

test("0060: se aplica sobre una base en la 0059 sin tocar lo que había y deja la foto de la caja y las reglas", async () => {
  const base = await startDatabase("0059");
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
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'salud', 'Salud') returning id", [ws])).rows[0].id as string;
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'salud') returning id", [ws, area, clave, JSON.stringify({ campos: { nombre: { tipo: "texto" } }, orden: ["nombre"] })])).rows[0].id as string;
    const [agenda, medicinas, tomas] = [await col("agenda"), await col("medicinas"), await col("tomas")];
    await admin.query("set session_replication_role = replica");
    const nuevo = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, coleccion, JSON.stringify(data), ana.userId])).rows[0].id as string;
    const cita = await nuevo(agenda, { fecha: "2026-12-20", que: "Vitamina D", tipo: "Medicamento" });
    const med = await nuevo(medicinas, { nombre: "Presionil", forma: "Cubo" });
    const toma = await nuevo(tomas, { nombre: "x" });
    await admin.query("set session_replication_role = origin");
    const antes = (await admin.query("select id, version, data, archived from records order by id")).rows;
    const poner = (actor: Actor, registro: string) => withActor(pool, actor, async (tx) => (await tx.query("select app.ticket_poner($1, 'image/jpeg', 1, 1, $2, 1000000) as r", [registro, FOTO])).rows[0].r as string);

    assert.equal(await poner(ana, med), "no_existe", "antes de la 0060 una medicina no admite foto");
    assert.deepEqual((await base.migrar()).map((n) => n.slice(0, 4)), ["0060"]);
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select id, version, data, archived from records order by id")).rows, antes, "ni un registro cambió");

    assert.equal(await poner(ana, med), "ok");
    assert.equal(await poner(ana, toma), "no_existe", "una toma no lleva foto");
    assert.equal(await poner(ana, cita), "no_existe", "ni la agenda");
    assert.equal(await poner(beto, med), "sin_permiso", "quien solo lee no la cambia");
    assert.equal(await poner(cleo, med), "no_existe", "quien no tiene acceso no sabe que existe");
    const estado = (actor: Actor) => withActor(pool, actor, async (tx) => (await tx.query("select * from app.ticket_estado($1)", [med])).rows);
    assert.equal((await estado(ana)).length, 1);
    assert.equal((await estado(beto)).length, 1);
    assert.equal((await estado(cleo)).length, 0);
    assert.equal(await withActor(pool, ana, async (tx) => (await tx.query("select app.ticket_quitar($1) as ok", [med])).rows[0].ok as boolean), true);

    // las reglas valen desde la 0060; un registro viejo mal formado solo se revisa cuando se vuelve a escribir
    const crudo = (coleccion: string, data: object) => withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [ws, area, coleccion, JSON.stringify(data)]));
    await assert.rejects(crudo(medicinas, { nombre: "Nueva", forma: "Cubo" }), /la forma «Cubo» no existe/);
    await crudo(medicinas, { nombre: "Nueva", forma: "Perla", color: "Rojo", quedan: 3, por_toma: 1, horarios: ["08:00|Al despertar"] });
    await assert.rejects(crudo(tomas, { medicina: randomUUID(), fecha: "2026-12-23", hora: "08:00" }), /apunta|no existe/);
  } finally {
    await pool.end();
    await admin.end();
    await base.stop();
  }
});
