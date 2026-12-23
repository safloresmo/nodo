import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Encima de la 0071: solo los tableros cuyo último renglón del libro es una puesta al día quedan «de fábrica».

test("0072 rellena factory_version solo si el último renglón del libro es la puesta al día", async () => {
  const base = await startDatabase("0071");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'salud', 'Salud') returning id", [ws])).rows[0].id;
    const tablero = async (nombre: string, version: number) => (await admin.query("insert into dashboards (workspace_id, area_id, name, definition, version) values ($1, $2, $3, '{}', $4) returning id", [ws, area, nombre, version])).rows[0].id as string;
    const renglon = async (id: string, accion: string, motivo: string, version: number, segundos: number) =>
      admin.query("insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason, at) values ($1, $2, $3, $4, 'dashboard', $5, $6, $7, now() + make_interval(secs => $8))", [ws, area, user, accion, id, JSON.stringify({ version }), motivo, segundos]);
    const alDia = await tablero("al día", 2);
    await renglon(alDia, "update", "a mi gusto", 2, 1);
    await renglon(alDia, "update", "tableros puestos al día desde la web", 2, 2);
    const editadoDespues = await tablero("editado después", 3);
    await renglon(editadoDespues, "update", "tableros puestos al día desde la web", 2, 1);
    await renglon(editadoDespues, "update", "a mi gusto", 3, 2);
    const archivado = await tablero("archivado", 3);
    await renglon(archivado, "archive", "tableros puestos al día desde la web", 3, 1);
    const generico = await tablero("motivo genérico", 2);
    await renglon(generico, "update", "desde la web", 2, 1);
    const nuevo = await tablero("sin libro", 1);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0072")));
    const fabrica = Object.fromEntries((await admin.query("select id, factory_version from dashboards")).rows.map((r) => [r.id, r.factory_version]));
    assert.deepEqual([fabrica[alDia], fabrica[editadoDespues], fabrica[archivado], fabrica[generico], fabrica[nuevo]], [2, null, null, null, null]);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
