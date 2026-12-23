import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Actor, createPool, withActor } from "../src/index.ts";
import { startDatabase } from "./base.ts";

const CHECK = "23514";
const DENEGADO = "42501";
const FK = "23503";
const TABLAS = ["gift_people", "gift_dates", "gift_ideas", "gift_budgets"];

test("0064: los regalos son de cada quien: ni el espacio, ni quien comparte el área, ni el operador, ni una llave los ven, y la base pone sus límites", async () => {
  const base = await startDatabase("0062");
  const pool = createPool(base.appUrl, 4);
  const admin = await base.admin();
  try {
    const ana: Actor = { userId: randomUUID() };
    const beto: Actor = { userId: randomUUID() };
    const oli: Actor = { userId: randomUUID() };
    let espacio = "";
    await withActor(pool, null, async (tx) => {
      espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
      await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
      await tx.query("select app.register_user($1, 'oli', 'Oli')", [oli.userId]);
    });
    await admin.query("update profiles set is_operator = true where user_id = $1", [oli.userId]);
    assert.equal((await admin.query("select to_regclass('gift_people') as t")).rows[0].t, null);
    assert.ok((await base.migrar()).includes("0064_regalos.sql"));

    const persona = async (actor: Actor, nombre: string) => (await withActor(pool, actor, (tx) => tx.query("insert into gift_people (user_id, name) values (app.user_id(), $1) returning id", [nombre]))).rows[0].id as string;
    const elena = await persona(ana, "Elena");
    await withActor(pool, ana, async (tx) => {
      await tx.query("insert into gift_dates (user_id, recipient_id, kind, month, day, year) values (app.user_id(), $1, 'cumple', 1, 6, 1997)", [elena]);
      await tx.query("insert into gift_ideas (user_id, recipient_id, name, price_cents) values (app.user_id(), $1, 'Tetera de barro', 60000)", [elena]);
      await tx.query("insert into gift_budgets (user_id, recipient_id, year, amount_cents) values (app.user_id(), $1, 2027, 150000)", [elena]);
    });

    // otra persona, aunque comparta espacio y área con Ana, no ve nada ni cambia nada ni escribe a nombre de ella
    const area = (await withActor(pool, ana, (tx) => tx.query("insert into areas (workspace_id, module, name) values ($1, 'deseados', 'Por comprar') returning id", [espacio]))).rows[0].id;
    await admin.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [espacio, beto.userId]);
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'define')", [area, espacio, beto.userId]);
    await withActor(pool, beto, async (tx) => {
      for (const t of TABLAS) assert.equal((await tx.query(`select 1 from ${t}`)).rowCount, 0, t);
      assert.equal((await tx.query("update gift_ideas set name = 'x'")).rowCount, 0);
      await assert.rejects(tx.query("insert into gift_people (user_id, name) values ($1, 'x')", [ana.userId]), (e: any) => e.code === DENEGADO);
    });
    // ni siquiera poniendo una idea en una persona ajena, aunque se conozca su id
    await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into gift_ideas (user_id, recipient_id, name) values (app.user_id(), $1, 'x')", [elena])), (e: any) => e.code === FK);
    // el operador y quien no es nadie tampoco
    await withActor(pool, oli, async (tx) => { for (const t of TABLAS) assert.equal((await tx.query(`select 1 from ${t}`)).rowCount, 0, t); });
    await withActor(pool, null, async (tx) => { for (const t of TABLAS) assert.equal((await tx.query(`select 1 from ${t}`)).rowCount, 0, t); });

    // ninguna llave: ni sin áreas, ni con el área de Por comprar, ni la de otra persona
    const sinAreas = (await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'vacía', 'llave', 'g1', 'nodo_gxx1') returning id", [ana.userId])).rows[0].id;
    const conArea = (await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'con área', 'llave', 'g2', 'nodo_gxx2') returning id", [ana.userId])).rows[0].id;
    await admin.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [conArea, area, espacio]);
    const oauth = (await admin.query("insert into agent_keys (user_id, name, kind, client_id) values ($1, 'conexión', 'oauth', 'cliente-x') returning id", [ana.userId])).rows[0].id;
    await admin.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [oauth, area, espacio]);
    for (const [quien, llave] of [[ana, sinAreas], [ana, conArea], [ana, oauth], [beto, conArea]] as const) {
      await withActor(pool, { userId: quien.userId, keyId: llave }, async (tx) => {
        for (const t of TABLAS) assert.equal((await tx.query(`select 1 from ${t}`)).rowCount, 0, `${t} con llave`);
        assert.equal((await tx.query("update gift_people set name = 'x'")).rowCount, 0);
        await assert.rejects(tx.query("insert into gift_people (user_id, name) values (app.user_id(), 'x')"), (e: any) => e.code === DENEGADO);
      });
    }

    // nadie borra personas ni ideas desde la aplicación
    await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from gift_people")), (e: any) => e.code === DENEGADO);
    await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from gift_ideas")), (e: any) => e.code === DENEGADO);

    // límites
    const rechaza = (sql: string, params: unknown[] = []) => assert.rejects(withActor(pool, ana, (tx) => tx.query(sql, params)), (e: any) => e.code === CHECK, sql.slice(0, 100));
    const fecha = "insert into gift_dates (user_id, recipient_id, kind, label, month, day, year) values (app.user_id(), $1, $2, $3, $4, $5, $6)";
    await rechaza("insert into gift_people (user_id, name) values (app.user_id(), '')");
    await rechaza("insert into gift_people (user_id, name) values (app.user_id(), $1)", ["n".repeat(61)]);
    await rechaza("insert into gift_people (user_id, name, notice_days) values (app.user_id(), 'x', 0)");
    await rechaza(fecha, [elena, "cumple", null, 2, 30, null]);
    await rechaza(fecha, [elena, "cumple", null, 4, 31, null]);
    await rechaza(fecha, [elena, "cumple", null, 13, 1, null]);
    await rechaza(fecha, [elena, "navidad", null, 12, 24, null]);
    await rechaza(fecha, [elena, "madres", null, 5, 11, null]);
    await rechaza(fecha, [elena, "otro", null, 3, 19, null]);
    await rechaza(fecha, [elena, "puente", null, 3, 19, null]);
    await withActor(pool, ana, async (tx) => {
      await tx.query(fecha, [elena, "cumple", null, 2, 29, null]);
      await tx.query(fecha, [elena, "navidad", null, 12, 25, null]);
      await tx.query(fecha, [elena, "madres", null, 5, 10, null]);
      await tx.query(fecha, [elena, "otro", "Su santo", 3, 19, null]);
    });
    const idea = "insert into gift_ideas (user_id, recipient_id, name, link, price_cents, status, bought_on, paid_cents, given_on) values (app.user_id(), $1, $2, $3, $4, $5, $6, $7, $8)";
    await rechaza(idea, [elena, "", null, null, "idea", null, null, null]);
    await rechaza(idea, [elena, "x", "http://tienda.example/a", null, "idea", null, null, null]);
    await rechaza(idea, [elena, "x", "javascript:alert(1)", null, "idea", null, null, null]);
    await rechaza(idea, [elena, "x", null, 0, "idea", null, null, null]);
    await rechaza(idea, [elena, "x", null, null, "comprado", null, null, null]);
    await rechaza(idea, [elena, "x", null, null, "idea", "2026-12-01", 100, null]);
    await rechaza(idea, [elena, "x", null, null, "regalado", "2026-12-01", 100, null]);
    await rechaza(idea, [elena, "x", null, null, "perdido", null, null, null]);
    await withActor(pool, ana, async (tx) => {
      await tx.query(idea, [elena, "Bufanda azul", "https://tienda.example/b", 45000, "comprado", "2026-12-01", 45000, null]);
      await tx.query(idea, [elena, "Mochila", null, null, "regalado", "2026-05-01", 60000, "2026-05-06"]);
    });
    await rechaza("insert into gift_ideas (user_id, recipient_id, name, prices) values (app.user_id(), $1, 'x', '[{\"fecha\":\"ayer\",\"precio\":1}]')", [elena]);
    await rechaza("insert into gift_ideas (user_id, recipient_id, name, prices) values (app.user_id(), $1, 'x', '[{\"fecha\":\"2026-12-01\",\"precio\":0}]')", [elena]);
    await rechaza("insert into gift_ideas (user_id, recipient_id, name, prices) values (app.user_id(), $1, 'x', '{\"a\":1}')", [elena]);
    await withActor(pool, ana, (tx) => tx.query("insert into gift_ideas (user_id, recipient_id, name, prices) values (app.user_id(), $1, 'Con precios', '[{\"fecha\":\"2026-12-01\",\"precio\":4500,\"tienda\":\"Vivero\"}]')", [elena]));
    await rechaza("insert into gift_budgets (user_id, recipient_id, year, amount_cents) values (app.user_id(), $1, 2027, -1)", [elena]);

    // la foto: solo de quien la puso, nunca con llave, ni desde otra persona
    const ideaId = (await withActor(pool, ana, (tx) => tx.query("select id from gift_ideas where name = 'Tetera de barro'"))).rows[0].id;
    const bytes = Buffer.from("foto-de-prueba");
    const poner = (actor: Actor, ref: string) => withActor(pool, actor, async (tx) => (await tx.query("select app.regalo_foto_poner($1, 'image/png', 10, 10, $2, 100000000) as r", [ref, bytes])).rows[0].r as string);
    assert.equal(await poner(ana, ideaId), "ok");
    assert.equal(await poner(ana, elena), "ok");
    assert.equal(await poner(beto, ideaId), "no_existe");
    assert.equal(await poner(ana, randomUUID()), "no_existe");
    await assert.rejects(poner({ userId: ana.userId, keyId: conArea }, ideaId), (e: any) => e.code === DENEGADO);
    const de = (actor: Actor, ref: string) => withActor(pool, actor, async (tx) => (await tx.query("select * from app.regalo_foto_de($1)", [ref])).rowCount);
    assert.equal(await de(ana, ideaId), 1);
    assert.equal(await de(beto, ideaId), 0);
    assert.equal(await de(oli, ideaId), 0);
    assert.equal(await de({ userId: ana.userId, keyId: conArea }, ideaId), 0);
    assert.equal(await withActor(pool, beto, async (tx) => (await tx.query("select * from app.regalo_fotos_propias()")).rowCount), 0);
    assert.equal(await withActor(pool, ana, async (tx) => (await tx.query("select * from app.regalo_fotos_propias()")).rowCount), 2);
    await withActor(pool, beto, async (tx) => assert.equal((await tx.query("select app.regalo_foto_quitar($1) as ok", [ideaId])).rows[0].ok, false));
    await withActor(pool, ana, async (tx) => assert.equal((await tx.query("select app.regalo_foto_quitar($1) as ok", [elena])).rows[0].ok, true));
    // cuenta para el espacio de fotos de la persona
    assert.equal(await withActor(pool, ana, async (tx) => (await tx.query("select count(*)::int as n from app.fotos_de_persona()")).rows[0].n), 1);
    assert.equal(await withActor(pool, beto, async (tx) => (await tx.query("select count(*)::int as n from app.fotos_de_persona()")).rows[0].n), 0);
    // la limpieza no borra una foto que un regalo usa (ni siquiera pasado el día)
    await admin.query("update imagenes set creada_en = now() - interval '3 days'");
    await admin.query("select app.imagenes_limpiar(now())");
    assert.equal((await admin.query("select 1 from imagenes")).rowCount, 1);

    // la cuenta se lleva sus regalos, los de nadie más
    const rosa = await persona(beto, "Rosa");
    await admin.query("delete from agent_keys where user_id = $1", [ana.userId]);
    await admin.query("delete from workspaces where owner_id = $1", [ana.userId]);
    await admin.query("delete from profiles where user_id = $1", [ana.userId]);
    for (const t of ["gift_people", "gift_dates", "gift_ideas", "gift_budgets", "gift_photos"]) assert.equal((await admin.query(`select 1 from ${t} where user_id = $1`, [ana.userId])).rowCount, 0, t);
    assert.deepEqual((await admin.query("select id from gift_people")).rows, [{ id: rosa }]);
  } finally {
    await admin.end();
    await pool.end();
    await base.stop();
  }
});
