import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Aislamiento de Casa con cuatro cuentas: la dueña, una invitada con «datos», una con «leer» y una cuenta ajena.
// Lo mira la base (seguridad por filas), sin pasar por la lógica del módulo.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let otra = "";
let cols: Record<string, string> = {};

const lee = <T = any>(actor: Actor, texto: string, params: unknown[] = []) => withActor(pool, actor, async (tx) => (await tx.query(texto, params)).rows as T[]);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[beto, "beto", "Beto"], [carla, "carla", "Carla"], [dani, "dani", "Dani"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const casa = (await runAction(pool, registro, ana, "casa.crear_casa", { espacio, motivo: "prueba" })) as any;
  area = casa.area;
  cols = casa.colecciones;
  otra = (await runAction(pool, registro, ana, "casa.crear_casa", { espacio, nombre: "Casa de la playa", motivo: "prueba" }) as any).area;
  const admin = await base.admin();
  for (const [a, nivel] of [[beto, "write"], [carla, "read"]] as const) {
    await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, a.userId]);
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, $4)", [area, espacio, a.userId, nivel]);
  }
  await admin.end();
  await runAction(pool, registro, ana, "casa.anadir_al_super", { area, cosa: "Leche", motivo: "prueba" });
  await runAction(pool, registro, ana, "casa.registrar_gasto", { area, concepto: "Luz", monto: "100.00", motivo: "prueba" });
  await runAction(pool, registro, ana, "casa.anadir_al_super", { area: otra, cosa: "Bloqueador", motivo: "prueba" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("una cuenta ajena no ve nada: ni áreas, ni colecciones, ni registros, ni tableros, ni libro, ni personas", async () => {
  for (const consulta of ["select id from areas", "select id from collections", "select id from records", "select id from dashboards", "select id from ledger", "select user_id from area_grants"]) {
    assert.deepEqual(await lee(dani, consulta), [], consulta);
  }
  assert.deepEqual(await lee(dani, "select * from app.area_people($1)", [area]), []);
  assert.deepEqual(await lee(dani, "select * from app.person_names($1, $2::uuid[])", [area, [ana.userId, beto.userId]]), []);
  // ni siquiera el perfil de quienes comparten Casa
  assert.deepEqual(await lee(dani, "select username from profiles where user_id = any($1::uuid[])", [[ana.userId, beto.userId, carla.userId]]), []);
});

test("las dos invitadas ven Casa y no la otra área de la dueña; la de «datos» escribe y la de «leer» no", async () => {
  for (const quien of [beto, carla]) {
    assert.deepEqual((await lee(quien, "select id from areas order by id")).map((a) => a.id), [area]);
    assert.ok((await lee(quien, "select id from records where area_id = $1", [area])).length >= 3);
    assert.deepEqual(await lee(quien, "select id from records where area_id = $1", [otra]), []);
    assert.deepEqual(await lee(quien, "select id from ledger where area_id = $1", [otra]), []);
    assert.deepEqual((await lee(quien, "select name from app.area_people($1) order by name", [area])).map((p) => p.name), ["Ana", "Beto", "Carla"]);
  }
  const alta = (quien: Actor) => withActor(pool, quien, (tx) => applyChange(tx, { collectionId: cols.super!, change: { kind: "create", data: { cosa: "Pan", comprado: false } }, reason: "prueba", unit: "centavos" }));
  assert.ok(await alta(beto));
  await assert.rejects(alta(carla), (e: any) => e.code === "sin_permiso");
  // ni escribe en la otra área de la dueña
  const admin = await base.admin();
  const deLaOtra = (await admin.query("select id from collections where area_id = $1 and key = 'super'", [otra])).rows[0].id;
  await admin.end();
  await assert.rejects(withActor(pool, beto, (tx) => applyChange(tx, { collectionId: deLaOtra, change: { kind: "create", data: { cosa: "x" } }, reason: "prueba" })), (e: any) => e.code === "no_existe" || e.code === "sin_permiso");
});

test("las llaves de una invitada no pasan de su nivel, y retirarle el acceso corta lo que leía", async () => {
  const k = await withActor(pool, carla, async (tx) => (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente de Carla', 'llave', $2, 'nodo_xxxxx') returning id", [carla.userId, randomUUID()])).rows[0].id as string);
  // Carla solo lee: ni siquiera puede darle a una llave un tope de «datos»
  await assert.rejects(withActor(pool, carla, (tx) => tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, espacio])), /row-level security/);
  await withActor(pool, carla, (tx) => tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, espacio]));
  const llave: Actor = { userId: carla.userId, keyId: k };
  await assert.rejects(runAction(pool, registro, llave, "casa.anadir_al_super", { area, cosa: "Café", motivo: "x" }), (e: any) => e.code === "sin_permiso");
  assert.ok(await runAction(pool, registro, llave, "casa.resumen_casa", { area }));
  const admin = await base.admin();
  await admin.query("delete from area_grants where area_id = $1 and user_id = $2", [area, carla.userId]);
  await admin.end();
  await assert.rejects(runAction(pool, registro, llave, "casa.resumen_casa", { area }), (e: any) => e.code === "sin_permiso" || e.code === "no_existe");
  assert.deepEqual(await lee(carla, "select id from records where area_id = $1", [area]), []);
});

test("lo de siempre cuenta lo archivado comprado, no lo archivado sin comprar, y no se ve desde una cuenta ajena", async () => {
  const admin = await base.admin();
  const deLaOtra = (await admin.query("select id from collections where area_id = $1 and key = 'super'", [otra])).rows[0].id;
  await admin.end();
  const archivar = (cosa: string, comprado: boolean, el: string) =>
    withActor(pool, ana, async (tx) => {
      const r = await applyChange(tx, { collectionId: deLaOtra, change: { kind: "create", data: { cosa, comprado, comprado_el: el, cantidad: "1 pieza", lugar: "Súper" } }, reason: "prueba" });
      await applyChange(tx, { collectionId: deLaOtra, recordId: r.recordId, change: { kind: "archive", version: r.record.version }, reason: "prueba" });
    });
  for (const el of ["2026-12-01", "2026-12-08", "2026-12-15"]) {
    await archivar("Jabón", true, el);
    await archivar("Cera", false, el);
  }
  const r = (await runAction(pool, registro, ana, "casa.lo_de_siempre", { area: otra, hoy: "2026-12-22" })) as any;
  assert.deepEqual(r.sugerencias.map((s: any) => [s.cosa, s.cantidad, s.lugar, s.dias_desde, s.cada_dias]), [["Jabón", "1 pieza", "Súper", 7, 7]]);
  await assert.rejects(runAction(pool, registro, dani, "casa.lo_de_siempre", { area: otra }), (e: any) => e.code === "sin_permiso" || e.code === "no_existe");
});
