import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";

// La línea de órdenes crea el área de Finanzas a nombre de una persona, con la acción de la web y su seguridad por filas.

const guion = new URL("../migrar.ts", import.meta.url).pathname;
const correr = promisify(execFile);
let base: Base;
let pool: Pool;
const ana = randomUUID();
const beto = randomUUID();
let espacio = "";

const migrar = (...args: string[]) => correr(process.execPath, [guion, ...args], { env: { ...process.env, DATABASE_URL_APP: base.appUrl } });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 2);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana])).rows[0].ws as string);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'beto', 'Beto')", [beto]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("--crear-area crea un área de Finanzas sembrada en el espacio de la persona y devuelve su id", async () => {
  const { stdout } = await migrar("--crear-area", "Mis finanzas", "--espacio", espacio, "--usuario", ana);
  const id = /^Área creada: ([0-9a-f-]{36})$/m.exec(stdout)?.[1];
  assert.ok(id, stdout);
  const area = await withActor(pool, { userId: ana }, async (tx) => (await tx.query("select name, module, workspace_id, (select count(*)::int from collections c where c.area_id = a.id) as cols, (select count(*)::int from dashboards d where d.area_id = a.id) as tabs from areas a where id = $1", [id])).rows[0]);
  assert.deepEqual({ name: area.name, module: area.module, workspace_id: area.workspace_id }, { name: "Mis finanzas", module: "finanzas", workspace_id: espacio });
  assert.ok(area.cols > 1 && area.tabs > 0, JSON.stringify(area));
});

test("--crear-area no crea nada en un espacio ajeno ni sin espacio", async () => {
  await assert.rejects(migrar("--crear-area", "Ajena", "--espacio", espacio, "--usuario", beto));
  await assert.rejects(migrar("--crear-area", "Sin espacio", "--usuario", ana), (e: { code?: number }) => e.code === 2);
  const n = await withActor(pool, { userId: ana }, async (tx) => (await tx.query("select count(*)::int as n from areas where name in ('Ajena', 'Sin espacio')")).rows[0].n);
  assert.equal(n, 0);
});
