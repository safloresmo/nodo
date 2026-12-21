import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Un campo «enlace» que pasa a «imagen» pide la foto de cada registro vivo que ya tenía una dirección; al volver, las suelta.

test("0043: enlace a imagen encarga las fotos de los registros con dirección y de vuelta las suelta", async () => {
  const base = await startDatabase();
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [ws])).rows[0].id;
    const esquema = (tipo: string) => JSON.stringify({ campos: { nombre: { tipo: "texto" }, foto: { tipo } } });
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'casas', 'Casas', $3) returning id", [ws, area, esquema("enlace")])).rows[0].id;
    const reg = async (data: object, archived = false) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by, archived) values ($1, $2, $3, $4, $5, $6) returning id", [ws, area, col, JSON.stringify(data), user, archived])).rows[0].id as string;
    const con = await reg({ nombre: "a", foto: "https://x.example/a.jpg" });
    await reg({ nombre: "b", foto: "" });
    await reg({ nombre: "c" });
    await reg({ nombre: "d", foto: "https://x.example/d.jpg" }, true);
    const filas = async () => (await admin.query("select registro_id, campo, url, estado from imagenes_de_registro")).rows;
    const cambiar = async (tipo: string, quien: string | null) => {
      await admin.query("select set_config('app.user_id', $1, false)", [quien ?? ""]);
      await admin.query("update collections set schema = $2 where id = $1", [col, esquema(tipo)]);
      await admin.query("select set_config('app.user_id', '', false)");
    };

    assert.deepEqual(await filas(), []);
    await cambiar("imagen", null);
    assert.deepEqual(await filas(), [], "sin actor no hace nada");
    await cambiar("enlace", user);
    await cambiar("imagen", user);
    assert.deepEqual(await filas(), [{ registro_id: con, campo: "foto", url: "https://x.example/a.jpg", estado: "pendiente" }]);
    assert.equal((await admin.query("select count(*)::int as n from jobs where kind = 'imagen'")).rows[0].n, 1);
    await cambiar("enlace", user);
    assert.deepEqual(await filas(), []);
    assert.equal((await admin.query("select data ->> 'foto' as f from records where id = $1", [con])).rows[0].f, "https://x.example/a.jpg");
  } finally {
    await admin.end();
    await base.stop();
  }
});
