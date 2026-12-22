import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// Sobre una base en la 0062: la 0065 solo añade. Lo que había queda igual, la foto cabe en una cosa y en un papel del Inventario (y
// sigue cabiendo donde ya cabía), y las reglas del Inventario valen desde ahí por la vía cruda. No supone que sea la última migración.

const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

test("0065: se aplica sobre una base en la 0062 sin tocar lo que había y deja la foto de cosas y papeles y sus reglas", async () => {
  const base = await startDatabase("0062");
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
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws])).rows[0].id as string;
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
    const col = async (clave: string, modulo = "casa") => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, $5) returning id", [ws, area, clave, JSON.stringify({ campos: { nombre: { tipo: "texto" } }, orden: ["nombre"] }), modulo])).rows[0].id as string;
    const [cosas, papeles, arreglos, super_] = [await col("cosas"), await col("papeles"), await col("arreglos"), await col("super")];
    await admin.query("set session_replication_role = replica");
    const nuevo = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, coleccion, JSON.stringify(data), ana.userId])).rows[0].id as string;
    const cosa = await nuevo(cosas, { nombre: "Refrigerador", cuarto: "Azotea" });
    const papel = await nuevo(papeles, { nombre: "x" });
    const pan = await nuevo(super_, { nombre: "Pan" });
    await admin.query("set session_replication_role = origin");
    const antes = (await admin.query("select id, version, data, archived from records order by id")).rows;
    const poner = (actor: Actor, registro: string) => withActor(pool, actor, async (tx) => (await tx.query("select app.ticket_poner($1, 'image/jpeg', 1, 1, $2, 1000000) as r", [registro, FOTO])).rows[0].r as string);

    assert.equal(await poner(ana, cosa), "no_existe", "antes de la 0065 una cosa no admite foto");
    const aplicadas = (await base.migrar()).map((n) => n.slice(0, 4));
    assert.ok(aplicadas.includes("0065"), `se aplicó la 0065: ${aplicadas}`);
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select id, version, data, archived from records order by id")).rows, antes, "ni un registro cambió");

    assert.equal(await poner(ana, cosa), "ok");
    assert.equal(await poner(ana, papel), "ok");
    assert.equal(await poner(ana, (await nuevoArreglo())), "no_existe", "el mantenimiento no lleva foto");
    assert.equal(await poner(ana, pan), "no_existe", "ni el súper");
    assert.equal(await poner(beto, cosa), "sin_permiso", "quien solo lee no la cambia");
    assert.equal(await poner(cleo, cosa), "no_existe", "quien no tiene acceso no sabe que existe");
    const estado = (actor: Actor, registro: string) => withActor(pool, actor, async (tx) => (await tx.query("select * from app.ticket_estado($1)", [registro])).rows);
    assert.equal((await estado(ana, cosa)).length, 1);
    assert.equal((await estado(beto, cosa)).length, 1);
    assert.equal((await estado(cleo, cosa)).length, 0);
    const fotos = (actor: Actor) => withActor(pool, actor, async (tx) => (await tx.query("select app.fotos_de_inventario($1) as id", [area])).rows.map((r) => r.id as string).sort());
    assert.deepEqual(await fotos(ana), [cosa, papel].sort());
    assert.deepEqual(await fotos(cleo), [], "un extraño no sabe qué tiene foto");
    assert.equal(await withActor(pool, ana, async (tx) => (await tx.query("select app.ticket_quitar($1) as ok", [cosa])).rows[0].ok as boolean), true);

    // la lista de lo que admite foto no pierde a nadie: si otra rama añade un lugar, esta prueba obliga a conservarlo
    const fuente = (await admin.query("select pg_get_functiondef('app.ticket_poner(uuid,text,integer,integer,bytea,bigint)'::regprocedure) as f")).rows[0].f as string;
    for (const parte of ["'movimientos', 'grupos'", "'autos'", "'medicinas'", "'cosas', 'papeles'"]) assert.ok(fuente.includes(parte), `ticket_poner conserva ${parte}`);
    assert.ok(fuente.includes("'finanzas'") && fuente.includes("'auto'") && fuente.includes("'salud'") && fuente.includes("'casa'"));

    // las reglas valen desde la 0065; un registro viejo mal formado solo se revisa cuando se vuelve a escribir
    const crudo = (coleccion: string, data: object) => withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [ws, area, coleccion, JSON.stringify(data)]));
    await assert.rejects(crudo(cosas, { nombre: "Nueva", cuarto: "Azotea" }), /el cuarto «Azotea» no existe/);
    await crudo(cosas, { nombre: "Nueva", cuarto: "Cocina", costo: 100, estado: "Tengo" });
    await assert.rejects(crudo(papeles, { nombre: "x", tipo: "Foto" } ), /el papel «Foto» no existe/);
    await assert.rejects(crudo(papeles, { nombre: "x", tipo: "Manual", enlace: "ftp://x" }), /http/);
    await crudo(papeles, { nombre: "x", tipo: "Manual", enlace: `https://marca.example/${"a".repeat(1500)}` });
    await assert.rejects(crudo(arreglos, { nombre: "x", costo: 1.5 }), /centavos enteros/);

    async function nuevoArreglo() {
      await admin.query("set session_replication_role = replica");
      try {
        return await nuevo(arreglos, { nombre: "x" });
      } finally {
        await admin.query("set session_replication_role = origin");
      }
    }
  } finally {
    await pool.end();
    await admin.end();
    await base.stop();
  }
});
