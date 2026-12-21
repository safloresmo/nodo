import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const nombres = async (actor: Actor) => (await correr(actor, "nucleo.listar_areas", {})).areas.map((a: { nombre: string }) => a.nombre);
const ids: Record<string, string> = {};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select id from workspaces where owner_id = $1 and kind = 'personal'", [ana.userId])).rows[0].id;
    // se crean sin orden a propósito: el de omisión no es el de creación ni el alfabético
    for (const [nombre, modulo] of [["Cosas", "libre"], ["Casa", "casa"], ["Mis cuentas", "finanzas"], ["Ideas", "libre"]] as [string, string][]) {
      ids[nombre] = (await tx.query("insert into areas (workspace_id, module, name) values ($1, $2, $3) returning id", [ws, modulo, nombre])).rows[0].id;
    }
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("sin orden propio: las de módulo primero, por importancia, y las libres al final por fecha de alta", async () => {
  assert.deepEqual(await nombres(ana), ["Mis cuentas", "Casa", "Cosas", "Ideas"]);
});

test("guardar el orden vale para quien lo guarda, ignora lo que no ve y es idempotente", async () => {
  const pedido = [ids["Mis cuentas"], randomUUID(), ids["Casa"], ids["Mis cuentas"]];
  const r = await correr(ana, "nucleo.ordenar_areas", { areas: pedido });
  assert.deepEqual(r.areas, [ids["Mis cuentas"], ids["Casa"]]);
  assert.deepEqual(await correr(ana, "nucleo.ordenar_areas", { areas: pedido }), r);
  await correr(ana, "nucleo.ordenar_areas", { areas: [ids["Ideas"], ids["Casa"]] });
  // lo no mencionado queda al final, en el orden por omisión
  assert.deepEqual(await nombres(ana), ["Ideas", "Casa", "Mis cuentas", "Cosas"]);
  assert.deepEqual(await nombres(beto), []);
});

test("otra persona no ve ni cambia el orden de la primera, y no puede ordenar áreas ajenas", async () => {
  const r = await correr(beto, "nucleo.ordenar_areas", { areas: [ids["Casa"]] });
  assert.deepEqual(r.areas, []);
  assert.deepEqual(await nombres(ana), ["Ideas", "Casa", "Mis cuentas", "Cosas"]);
  const filas = await withActor(pool, beto, (tx) => tx.query("select user_id from area_order"));
  assert.equal(filas.rows.length, 1);
  assert.equal(filas.rows[0].user_id, beto.userId);
});
