import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, hoyDe, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 2);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("hoyDe es el día de la zona del perfil, y UTC si no hay perfil", async () => {
  const instante = new Date("2026-12-23T02:00:00Z"); // en México todavía es el 22
  await withActor(pool, ana, (tx) => tx.query("update profiles set timezone = 'America/Mexico_City' where user_id = app.user_id()"));
  assert.equal(await withActor(pool, ana, (tx) => hoyDe(tx, instante)), "2026-12-22");
  await withActor(pool, ana, (tx) => tx.query("update profiles set timezone = 'Pacific/Auckland' where user_id = app.user_id()"));
  assert.equal(await withActor(pool, ana, (tx) => hoyDe(tx, instante)), "2026-12-23");
  assert.equal(await withActor(pool, null, (tx) => hoyDe(tx, instante)), "2026-12-23", "sin persona: UTC");
  assert.match(await withActor(pool, ana, (tx) => hoyDe(tx)), /^\d{4}-\d{2}-\d{2}$/);
});
