import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "../src/index.ts";
import { startDatabase } from "./base.ts";

const CHECK = "23514";
const DENEGADO = "42501";
const ins = "insert into documents (user_id, kind, name, expires_on) values (app.user_id(), $1, $2, $3)";
const lista = (...hechos: boolean[]) => JSON.stringify(hechos.map((hecho, i) => ({ id: `c${i}`, texto: `Paso ${i}`, hecho })));

test("0061: los documentos son de cada quien: nadie más los ve, ni el operador, y la base pone sus límites", async () => {
  const base = await startDatabase("0060");
  const pool = createPool(base.appUrl, 4);
  const admin = await base.admin();
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    const oli: Actor = { userId: randomUUID() };
    let espacioAna = "";
    let area = "";
    await withActor(pool, null, async (tx) => {
      espacioAna = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
      await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
      await tx.query("select app.register_user($1, 'oli', 'Oli')", [oli.userId]);
    });
    await admin.query("update profiles set is_operator = true where user_id = $1", [oli.userId]);
    assert.equal((await admin.query("select to_regclass('documents') as t")).rows[0].t, null);
    assert.ok((await base.migrar()).includes("0061_documentos.sql"));

    await withActor(pool, ana, (tx) => tx.query("insert into documents (user_id, kind, name, last_digits, issued_on, expires_on) values (app.user_id(), 'licencia', 'Licencia', '2040', '2024-01-10', '2027-01-10')"));
    // otra persona, aunque comparta espacio y área con Ana, no ve nada ni cambia nada ni escribe a nombre de ella
    area = (await withActor(pool, ana, (tx) => tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Casa') returning id", [espacioAna]))).rows[0].id;
    await admin.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [espacioAna, beto.userId]);
    await withActor(pool, beto, async (tx) => {
      assert.equal((await tx.query("select 1 from documents")).rowCount, 0);
      assert.equal((await tx.query("update documents set name = 'x'")).rowCount, 0);
      await assert.rejects(tx.query("insert into documents (user_id, kind, name, expires_on) values ($1, 'otro', 'x', '2027-01-01')", [ana.userId]), (e: any) => e.code === DENEGADO);
    });
    // el operador tampoco, ni con soporte abierto
    await withActor(pool, oli, async (tx) => assert.equal((await tx.query("select 1 from documents")).rowCount, 0));
    await withActor(pool, oli, (tx) => tx.query(ins, ["ine", "INE", "2029-12-31"]));
    await withActor(pool, null, async (tx) => assert.equal((await tx.query("select 1 from documents")).rowCount, 0));

    // una llave, aunque sea de Ana y tenga un área, no ve ni escribe nada
    const sinAreas = await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'vacía', 'llave', 'h1', 'nodo_xxxx1') returning id", [ana.userId]);
    await withActor(pool, { userId: ana.userId, keyId: sinAreas.rows[0].id }, async (tx) => {
      assert.equal((await tx.query("select 1 from documents")).rowCount, 0);
      await assert.rejects(tx.query(ins, ["otro", "x", "2027-01-01"]), (e: any) => e.code === DENEGADO);
    });
    const conArea = await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'con área', 'llave', 'h2', 'nodo_xxxx2') returning id", [ana.userId]);
    await admin.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [conArea.rows[0].id, area, espacioAna]);
    await withActor(pool, { userId: ana.userId, keyId: conArea.rows[0].id }, async (tx) => {
      assert.equal((await tx.query("select 1 from documents")).rowCount, 0);
      await assert.rejects(tx.query(ins, ["otro", "x", "2027-01-01"]), (e: any) => e.code === DENEGADO);
    });
    await withActor(pool, { userId: beto.userId, keyId: conArea.rows[0].id }, async (tx) => assert.equal((await tx.query("select 1 from documents")).rowCount, 0));

    // nadie borra desde la aplicación
    await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from documents")), (e: any) => e.code === DENEGADO);

    // límites: tipo, últimos dígitos (hasta 4, nunca el número completo), nombre, fechas, aviso, lista e historial
    const rechaza = (sql: string, params: unknown[] = []) => assert.rejects(withActor(pool, ana, (tx) => tx.query(sql, params)), (e: any) => e.code === CHECK, sql.slice(0, 90));
    await rechaza(ins, ["pasaje", "x", "2027-01-01"]);
    await rechaza(ins, ["otro", "", "2027-01-01"]);
    await rechaza(ins, ["otro", "n".repeat(61), "2027-01-01"]);
    for (const digitos of ["12345", "1234567890123456", "12 34", "", "12-3"]) await rechaza("insert into documents (user_id, kind, name, last_digits, expires_on) values (app.user_id(), 'otro', 'x', $1, '2027-01-01')", [digitos]);
    await withActor(pool, ana, (tx) => tx.query("insert into documents (user_id, kind, name, last_digits, expires_on) values (app.user_id(), 'otro', 'Con 4', 'AB12', '2027-01-01')"));
    await rechaza("insert into documents (user_id, kind, name, issued_on, expires_on) values (app.user_id(), 'otro', 'x', '2027-02-01', '2027-01-01')");
    await rechaza("insert into documents (user_id, kind, name, expires_on, notice_days) values (app.user_id(), 'otro', 'x', '2027-01-01', 0)");
    await rechaza("insert into documents (user_id, kind, name, expires_on, notice_days) values (app.user_id(), 'otro', 'x', '2027-01-01', 731)");
    await rechaza("insert into documents (user_id, kind, name, expires_on, checklist) values (app.user_id(), 'otro', 'x', '2027-01-01', $1)", [lista(...Array(13).fill(false))]);
    await rechaza("insert into documents (user_id, kind, name, expires_on, checklist) values (app.user_id(), 'otro', 'x', '2027-01-01', '[{\"id\":\"a\",\"texto\":\"\",\"hecho\":false}]')");
    await rechaza("insert into documents (user_id, kind, name, expires_on, checklist) values (app.user_id(), 'otro', 'x', '2027-01-01', '[{\"id\":\"a\",\"texto\":\"x\"}]')");
    await rechaza("insert into documents (user_id, kind, name, expires_on, checklist) values (app.user_id(), 'otro', 'x', '2027-01-01', '{\"a\":1}')");
    await rechaza("insert into documents (user_id, kind, name, expires_on, history) values (app.user_id(), 'otro', 'x', '2027-01-01', '[{\"vencia\":\"ayer\",\"renovado\":\"2026-01-01\"}]')");
    await withActor(pool, ana, (tx) => tx.query("insert into documents (user_id, kind, name, expires_on, checklist, history) values (app.user_id(), 'otro', 'Bien', '2027-01-01', $1, '[{\"vencia\":\"2024-01-10\",\"renovado\":\"2024-01-05\"}]')", [lista(true, false)]));
    await rechaza("update documents set last_digits = '12345' where name = 'Licencia'");

    // la cuenta se lleva sus documentos, los de nadie más
    await withActor(pool, beto, (tx) => tx.query(ins, ["ine", "INE", "2029-12-31"]));
    await admin.query("delete from agent_keys where user_id = $1", [ana.userId]);
    await admin.query("delete from workspaces where owner_id = $1", [ana.userId]);
    await admin.query("delete from profiles where user_id = $1", [ana.userId]);
    assert.deepEqual((await admin.query("select user_id from documents where user_id <> $1", [oli.userId])).rows, [{ user_id: beto.userId }]);
  } finally {
    await admin.end();
    await pool.end();
    await base.stop();
  }
});
