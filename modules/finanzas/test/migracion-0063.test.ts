import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";

// Sobre una base en la 0062: la 0063 solo añade. Lo que había queda igual, las reglas de las cuentas entre amigos valen también por la vía cruda,
// quien no tiene acceso al área no ve nada y las funciones públicas no abren nada fuera de su enlace.

test("0063: se aplica sin tocar lo que había; las partes suman el gasto, nadie más ve nada y el enlace solo lee y avisa", async () => {
  const base = await startDatabase("0062");
  const admin = await base.admin();
  const pool = createPool(base.appUrl, 2);
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
    await admin.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'finanzas') returning id", [ws, area, clave, JSON.stringify({ campos: {} })])).rows[0].id as string;
    const [cuentas, grupos, personas, gastos, partes, pagos, movimientos] = [await col("cuentas"), await col("grupos"), await col("grupo_personas"), await col("grupo_gastos"), await col("grupo_partes"), await col("grupo_pagos"), await col("movimientos")];
    await admin.query("set session_replication_role = replica");
    const nuevo = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, coleccion, JSON.stringify(data), ana.userId])).rows[0].id as string;
    const cuenta = await nuevo(cuentas, { nombre: "Amigos Playa", clase: "prestamo", moneda: "MXN" });
    const banco = await nuevo(cuentas, { nombre: "Banco", clase: "corriente", moneda: "MXN" });
    await admin.query("set session_replication_role = origin");
    const antes = (await admin.query("select id, version, data, archived from records order by id")).rows;

    assert.ok((await base.migrar()).some((n) => n.startsWith("0063")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select id, version, data, archived from records order by id")).rows, antes, "ni un registro cambió");

    // cada llamada es su propia transacción; lo que se comprueba al confirmar (sumas, números) va junto en una sola
    const tx = <T>(actor: Actor, fn: (q: (c: string, d: object) => Promise<string>) => Promise<T>) =>
      withActor(pool, actor, (t) => fn(async (c, d) => (await t.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id()) returning id", [ws, area, c, JSON.stringify(d)])).rows[0].id as string));
    await assert.rejects(tx(ana, (q) => q(grupos, { nombre: "Playa", cuenta: banco })), /préstamo en pesos/);
    await assert.rejects(tx(ana, (q) => q(grupos, { nombre: "", cuenta })), /1 a 40 letras/);
    await assert.rejects(tx(ana, (q) => q(grupos, { nombre: "Playa", cuenta, desde: "2026-12-20", hasta: "2026-12-18" })), /terminar antes/);
    const g = await tx(ana, async (q) => {
      const grupo = await q(grupos, { nombre: "Playa", cuenta });
      for (const [i, n] of ["Mariana", "Bruno", "Celia"].entries()) await q(personas, { grupo, nombre: n, numero: i + 1, tuyo: i === 0 });
      return grupo;
    });
    const gente = (await admin.query("select id, data->>'nombre' as nombre from records where collection_id = $1 order by (data->>'numero')::int", [personas])).rows;
    const [m, b, c] = gente.map((x) => x.id as string);
    // personas: sin repetir nombre, solo una eres tú, los números van del 1 al total
    await assert.rejects(tx(ana, (q) => q(personas, { grupo: g, nombre: "bruno", numero: 4 })), /no pueden llamarse igual/);
    await assert.rejects(tx(ana, (q) => q(personas, { grupo: g, nombre: "Dani", numero: 4, tuyo: true })), /solo una persona/);
    await assert.rejects(tx(ana, (q) => q(personas, { grupo: g, nombre: "Dani", numero: 6 })), /del 1 al total/);
    await assert.rejects(tx(ana, (q) => q(personas, { grupo: randomUUID(), nombre: "Dani", numero: 4 })), /no existe|apunta/);

    // un gasto: las partes suman exactamente lo que costó
    const gasto = (monto: number, pago: string, reparto: [string, number][]) =>
      tx(ana, async (q) => {
        const x = await q(gastos, { grupo: g, concepto: "Casa", monto, fecha: "2026-12-19", pago, division: "igual" });
        for (const [persona, parte] of reparto) await q(partes, { grupo: g, gasto: x, persona, monto: parte });
        return x;
      });
    await assert.rejects(gasto(100_000, m!, [[m!, 33_333], [b!, 33_333], [c!, 33_333]]), /suman lo que costó \(99999 contra 100000/);
    await assert.rejects(gasto(100_000, m!, []), /suman lo que costó/);
    await assert.rejects(gasto(100_000, randomUUID(), [[m!, 100_000]]), /quien pagó/);
    await assert.rejects(gasto(100_000.5, m!, [[m!, 100_000]]), /entero de centavos/);
    await assert.rejects(tx(ana, (q) => q(gastos, { grupo: g, concepto: "x", monto: 1, fecha: "2026-12-19", pago: m, division: "mitad" })), /por igual, por partes o por consumo/);
    const x = await gasto(100_000, m!, [[m!, 33_334], [b!, 33_333], [c!, 33_333]]);
    await assert.rejects(tx(ana, (q) => q(partes, { grupo: g, gasto: x, persona: m, monto: 1 })), /una sola vez/);
    // cambiar una parte sin cambiar las demás deja de sumar
    await assert.rejects(withActor(pool, ana, (t) => t.query("update records set data = jsonb_set(data, '{monto}', '1') where collection_id = $1 and data->>'persona' = $2", [partes, b])), /suman lo que costó/);

    // pagos: de y a son del grupo, distintos, y lo que se movió no pasa del pago
    const pago = (d: object) => tx(ana, (q) => q(pagos, { grupo: g, fecha: "2026-12-22", monto: 1000, ...d }));
    await assert.rejects(pago({ de: b, a: b }), /a sí mismo/);
    await assert.rejects(pago({ de: b, a: randomUUID() }), /de este grupo/);
    await assert.rejects(pago({ de: b, a: m, monto: 0 }), /mayor que cero/);
    await assert.rejects(pago({ de: b, a: m, movido: 2000 }), /no pasa del pago/);
    await pago({ de: b, a: m, movido: 1000 });

    // un movimiento del que vive un gasto no se archiva por su lado
    const mov = (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, movimientos, JSON.stringify({ fecha: "2026-12-19", cuenta, importe: -33_334, moneda: "MXN", concepto: "x", clase: "gasto" }), ana.userId])).rows[0].id as string;
    await admin.query("update records set data = data || jsonb_build_object('mov_gasto', $1::text) where id = $2", [mov, x]);
    await assert.rejects(withActor(pool, ana, (t) => t.query("update records set archived = true where id = $1", [mov])), /cuenta entre amigos/);

    // quien no tiene acceso al área no ve nada ni escribe a nombre de nadie
    const vistos = (actor: Actor) => withActor(pool, actor, async (t) => (await t.query("select count(*)::int as n from records where collection_id = any($1::uuid[])", [[grupos, personas, gastos, partes, pagos]])).rows[0].n as number);
    assert.equal(await vistos(ana), 1 + 3 + 1 + 3 + 1);
    assert.equal(await vistos(beto), 0);
    await assert.rejects(withActor(pool, beto, (t) => t.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [ws, area, personas, JSON.stringify({ grupo: g, nombre: "Zeta", numero: 4 })])));

    // el enlace: nadie lo crea sin permiso ni a nombre de otro; las funciones públicas solo conocen su hash
    const hash = "a".repeat(64);
    const enlace = (actor: Actor, dueno: string, h = hash) => withActor(pool, actor, (t) => t.query("insert into friend_links (workspace_id, area_id, owner_id, group_id, token_hash, prefix) values ($1, $2, $3, $4, $5, 'nodo_c_xxxxx')", [ws, area, dueno, g, h]));
    await assert.rejects(enlace(beto, beto.userId), /row-level security/);
    await assert.rejects(enlace(ana, beto.userId), /row-level security/);
    await assert.rejects(enlace(ana, ana.userId, "no-es-un-hash"), /check|violates/);
    await enlace(ana, ana.userId);
    assert.equal((await withActor(pool, beto, (t) => t.query("select 1 from friend_links"))).rowCount, 0);
    assert.equal((await withActor(pool, null, (t) => t.query("select 1 from friend_links"))).rowCount, 0, "sin actor no se lee la tabla");
    await assert.rejects(withActor(pool, null, (t) => t.query("insert into friend_notices (workspace_id, area_id, link_id, group_id, from_n, to_n, amount) select workspace_id, area_id, id, group_id, 2, 1, 5 from friend_links")), /permission denied|row-level/);
    await assert.rejects(withActor(pool, null, (t) => t.query("select * from app.friend_balances($1)", [g])), /permission denied/);
    await assert.rejects(withActor(pool, null, (t) => t.query("select app.friend_mark_settled($1)", [g])), /permission denied/);
    const vista = (h: string) => withActor(pool, null, async (t) => (await t.query("select app.friend_public_view($1) as v", [h])).rows[0].v);
    assert.equal(await vista("b".repeat(64)), null);
    const v = await vista(hash);
    assert.equal(v.nombre, "Playa");
    assert.deepEqual(v.personas.map((p: any) => p.n), [1, 2, 3]);
    assert.deepEqual(Object.keys(v).sort(), ["a_mano", "avisos", "desde", "foto", "gastos", "hasta", "nombre", "nota", "pagos", "pendientes", "personas"]);
    // el aviso: la pareja y el monto tienen que cuadrar con lo que se debe, y solo uno por pareja
    const avisa = (de: number, a: number, monto: number, h = hash) => withActor(pool, null, async (t) => (await t.query("select app.friend_notice_add($1, $2, $3, $4) as r", [h, de, a, monto])).rows[0].r as string);
    assert.equal(await avisa(3, 1, 10, "c".repeat(64)), "no_existe");
    // Celia debe $333.33 en el gasto de Mariana; Bruno ya pagó lo suyo ($10 de $333.33)
    assert.equal(await avisa(3, 1, 33_334), "invalido", "más de lo que debe");
    assert.equal(await avisa(1, 3, 100), "invalido", "quien recibe no avisa que pagó");
    assert.equal(await avisa(3, 3, 100), "invalido");
    assert.equal(await avisa(3, 2, 100), "invalido", "a Bruno no le deben nada: ya cubrió lo suyo");
    assert.equal(await avisa(3, 1, 33_333), "ok");
    assert.equal(await avisa(3, 1, 33_333), "repetido");
    assert.equal((await withActor(pool, ana, (t) => t.query("select 1 from friend_notices"))).rowCount, 1);
    assert.equal((await withActor(pool, beto, (t) => t.query("select 1 from friend_notices"))).rowCount, 0);
    assert.equal((await withActor(pool, beto, (t) => t.query("delete from friend_notices"))).rowCount, 0, "otra persona no resuelve avisos ajenos");
  } finally {
    await pool.end();
    await admin.end();
    await base.stop();
  }
});
