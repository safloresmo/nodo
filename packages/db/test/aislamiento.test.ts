import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, type Tx, createPool, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

const DENIED = "42501"; // permiso insuficiente o fila rechazada por una política
const FOREIGN_KEY = "23503";
const CHECK = "23514";

let base: Base;
let pool: pg.Pool;

const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
const ids = {} as Record<
  "anaWs" | "betoWs" | "finanzas" | "movimientos" | "movimiento" | "tablero" | "casaWs" | "casa" | "viajes" | "compras" | "compra" | "betoArea" | "betoCol",
  string
>;

const one = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query(sql, params)).rows[0];
const count = async (tx: Tx, table: string) => Number((await one(tx, `select count(*) as n from ${table}`)).n);
const denied = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

async function addArea(tx: Tx, ws: string, name: string): Promise<string> {
  return (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', $2) returning id", [ws, name])).id;
}
async function addCollection(tx: Tx, ws: string, area: string, key: string): Promise<string> {
  return (
    await one(tx, "insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, $3, $3, '{}') returning id", [ws, area, key])
  ).id;
}
async function addRecord(tx: Tx, ws: string, area: string, collection: string, by: Actor, data: object): Promise<string> {
  return (
    await one(tx, "insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [
      ws,
      area,
      collection,
      JSON.stringify(data),
      by.userId,
    ])
  ).id;
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);

  // altas: todavía no hay actor
  await withActor(pool, null, async (tx) => {
    ids.anaWs = (await one(tx, "select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).ws;
    ids.betoWs = (await one(tx, "select app.register_user($1, 'beto', 'Beto') as ws", [beto.userId])).ws;
    await one(tx, "select app.register_user($1, 'caro', 'Caro') as ws", [caro.userId]);
  });

  // Ana: su área de finanzas con un movimiento, un tablero y un renglón del libro
  await withActor(pool, ana, async (tx) => {
    ids.finanzas = await addArea(tx, ids.anaWs, "Finanzas");
    ids.movimientos = await addCollection(tx, ids.anaWs, ids.finanzas, "movimientos");
    ids.movimiento = await addRecord(tx, ids.anaWs, ids.finanzas, ids.movimientos, ana, { concepto: "secreto de Ana", monto: 12000 });
    ids.tablero = (
      await one(tx, "insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Hoy', '{}') returning id", [ids.anaWs, ids.finanzas])
    ).id;
    await tx.query(
      "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, $3, 'create', 'record', $4, '{}', 'alta de prueba')",
      [ids.anaWs, ids.finanzas, ana.userId, ids.movimiento],
    );

    // Ana: espacio compartido «Casa» con dos áreas; Beto entra y solo puede leer una
    ids.casaWs = (await one(tx, "select app.create_workspace('Casa') as ws")).ws;
    ids.casa = await addArea(tx, ids.casaWs, "Casa");
    ids.viajes = await addArea(tx, ids.casaWs, "Viajes");
    ids.compras = await addCollection(tx, ids.casaWs, ids.casa, "compras");
    ids.compra = await addRecord(tx, ids.casaWs, ids.casa, ids.compras, ana, { cosa: "huevo" });
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.casaWs, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [ids.casa, ids.casaWs, beto.userId]);
  });

  await withActor(pool, beto, async (tx) => {
    ids.betoArea = await addArea(tx, ids.betoWs, "Finanzas");
    ids.betoCol = await addCollection(tx, ids.betoWs, ids.betoArea, "movimientos");
  });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("una cuenta ajena no ve nada del espacio personal de otra", async () => {
  await withActor(pool, caro, async (tx) => {
    for (const table of ["areas", "collections", "records", "dashboards", "ledger", "area_grants"]) {
      assert.equal(await count(tx, table), 0, table);
    }
    assert.equal(await count(tx, "workspaces"), 1, "solo su espacio personal");
    assert.equal(await count(tx, "memberships"), 1);
    assert.equal(await count(tx, "profiles where username <> 'persona_eliminada'"), 1, "no ve perfiles de gente con la que no comparte espacio");
  });
});

test("una cuenta ajena no puede cambiar ni añadir en el espacio de otra", async () => {
  await withActor(pool, caro, async (tx) => {
    const cambio = await tx.query("update records set data = '{\"robado\": true}' where id = $1", [ids.movimiento]);
    assert.equal(cambio.rowCount, 0);
    assert.equal((await tx.query("update areas set name = 'mía' where id = $1", [ids.finanzas])).rowCount, 0);
    assert.equal((await tx.query("update workspaces set name = 'mío' where id = $1", [ids.anaWs])).rowCount, 0);
  });
  await assert.rejects(withActor(pool, caro, (tx) => addRecord(tx, ids.anaWs, ids.finanzas, ids.movimientos, caro, { x: 1 })), denied(DENIED));
  await assert.rejects(withActor(pool, caro, (tx) => addArea(tx, ids.anaWs, "intrusa")), denied(DENIED));
  await assert.rejects(
    withActor(pool, caro, (tx) => tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [ids.anaWs, caro.userId])),
    denied(DENIED),
  );
  await withActor(pool, ana, async (tx) => {
    assert.deepEqual((await one(tx, "select data from records where id = $1", [ids.movimiento])).data, { concepto: "secreto de Ana", monto: 12000 });
  });
});

test("sin actor no hay filas en ninguna tabla", async () => {
  await withActor(pool, null, async (tx) => {
    for (const table of ["profiles", "workspaces", "memberships", "areas", "area_grants", "collections", "records", "dashboards", "ledger"]) {
      assert.equal(await count(tx, table), 0, table);
    }
  });
  await assert.rejects(withActor(pool, null, (tx) => tx.query("select app.create_workspace('Fantasma')")), denied(DENIED));
});

test("toda tabla con datos tiene la seguridad por filas activa y forzada", async () => {
  const admin = await base.admin();
  try {
    const { rows } = await admin.query(`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'schema_migrations'`);
    assert.ok(rows.length >= 9);
    for (const row of rows) assert.ok(row.relrowsecurity && row.relforcerowsecurity, `${row.relname} sin seguridad por filas`);
    const rol = (await admin.query("select rolsuper, rolbypassrls from pg_roles where rolname = 'nodo_app'")).rows[0];
    assert.deepEqual(rol, { rolsuper: false, rolbypassrls: false });
    const propias = await admin.query("select count(*) as n from pg_tables where schemaname = 'public' and tableowner = 'nodo_app'");
    assert.equal(Number(propias.rows[0].n), 0, "nodo_app no debe ser dueño de ninguna tabla");
  } finally {
    await admin.end();
  }
});

test("un miembro con solo lectura lee su área, no escribe y no ve las demás", async () => {
  await withActor(pool, beto, async (tx) => {
    const areas = (await tx.query("select name from areas where workspace_id = $1", [ids.casaWs])).rows.map((r) => r.name);
    assert.deepEqual(areas, ["Casa"], "Viajes no se le concedió");
    assert.deepEqual((await one(tx, "select data from records where id = $1", [ids.compra])).data, { cosa: "huevo" });
    assert.equal((await tx.query("update records set archived = true where id = $1", [ids.compra])).rowCount, 0);
    assert.equal(await count(tx, "profiles where username <> 'persona_eliminada'"), 2, "ve a Ana porque comparten espacio");
    const subida = await tx.query("update area_grants set level = 'define' where area_id = $1 and user_id = $2", [ids.casa, beto.userId]);
    assert.equal(subida.rowCount, 0, "no puede subirse el permiso a sí mismo");
  });
  await assert.rejects(withActor(pool, beto, (tx) => addRecord(tx, ids.casaWs, ids.casa, ids.compras, beto, { cosa: "pan" })), denied(DENIED));
  await assert.rejects(withActor(pool, beto, (tx) => addCollection(tx, ids.casaWs, ids.casa, "mias")), denied(DENIED));
});

test("al subirle el permiso a escritura, puede añadir registros pero no colecciones", async () => {
  await withActor(pool, ana, (tx) => tx.query("update area_grants set level = 'write' where area_id = $1 and user_id = $2", [ids.casa, beto.userId]));
  const nuevo = await withActor(pool, beto, (tx) => addRecord(tx, ids.casaWs, ids.casa, ids.compras, beto, { cosa: "pan" }));
  assert.ok(nuevo);
  await assert.rejects(withActor(pool, beto, (tx) => addCollection(tx, ids.casaWs, ids.casa, "mias")), denied(DENIED));
  await assert.rejects(
    withActor(pool, beto, (tx) => addRecord(tx, ids.casaWs, ids.casa, ids.compras, ana, { cosa: "a nombre de Ana" })),
    denied(DENIED),
    "no puede firmar un registro como otra persona",
  );
});

test("no se puede colgar un registro de una colección ajena diciendo que es de un área propia", async () => {
  await assert.rejects(withActor(pool, beto, (tx) => addRecord(tx, ids.betoWs, ids.betoArea, ids.movimientos, beto, { x: 1 })), denied(FOREIGN_KEY));
});

test("una conexión devuelta al pool no conserva al actor anterior", async () => {
  const uno = createPool(base.appUrl, 1); // una sola conexión: las dos transacciones la comparten
  try {
    await withActor(uno, ana, async (tx) => assert.ok((await count(tx, "records")) > 0));
    await withActor(uno, caro, async (tx) => assert.equal(await count(tx, "records"), 0));
    await withActor(uno, null, async (tx) => {
      assert.equal((await one(tx, "select app.user_id() as quien")).quien, null);
      assert.equal(await count(tx, "records"), 0);
    });
  } finally {
    await uno.end();
  }
});

test("el libro no se puede cambiar ni borrar, y exige motivo", async () => {
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update ledger set reason = 'otra historia'")), denied(DENIED));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from ledger")), denied(DENIED));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("delete from records")), denied(DENIED));
  const renglon = (reason: string, actor: Actor) =>
    withActor(pool, ana, (tx) =>
      tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) values ($1, $2, $3, 'change', 'record', $4, $5)",
        [ids.anaWs, ids.finanzas, actor.userId, ids.movimiento, reason],
      ),
    );
  await assert.rejects(renglon("   ", ana), denied(CHECK));
  await assert.rejects(renglon("a nombre de otro", beto), denied(DENIED));
});

test("el dueño de un espacio no se puede sacar ni degradar", async () => {
  await withActor(pool, ana, async (tx) => {
    assert.equal((await tx.query("delete from memberships where workspace_id = $1 and user_id = $2", [ids.casaWs, ana.userId])).rowCount, 0);
    assert.equal((await tx.query("update memberships set role = 'member' where workspace_id = $1 and user_id = $2", [ids.casaWs, ana.userId])).rowCount, 0);
  });
  await assert.rejects(
    withActor(pool, ana, (tx) => tx.query("update memberships set role = 'owner' where workspace_id = $1 and user_id = $2", [ids.casaWs, beto.userId])),
    denied(DENIED),
  );
});

test("si la base corta las conexiones, el proceso sigue y el pool se recupera", async () => {
  const propio = createPool(base.appUrl, 2);
  const admin = await base.admin();
  try {
    await withActor(propio, ana, async (tx) => assert.ok((await count(tx, "records")) > 0));
    assert.equal(propio.idleCount, 1, "queda una conexión en reposo");
    await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = 'nodo_app' and pid <> pg_backend_pid() and state = 'idle'");
    await new Promise((listo) => setTimeout(listo, 200)); // el corte llega como evento, no como respuesta
    await withActor(propio, ana, async (tx) => assert.ok((await count(tx, "records")) > 0));
  } finally {
    await admin.end();
    await propio.end();
  }
});
