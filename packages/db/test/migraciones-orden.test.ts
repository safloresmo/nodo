import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { migrate } from "../src/index.ts";
import { startDatabase } from "./base.ts";

// Una migración con número menor que la última aplicada se aplica igual (las ramas llegan fuera de orden).
test("una migración con número menor que la última aplicada se aplica", async () => {
  const base = await startDatabase();
  const dir = await mkdtemp(join(tmpdir(), "nodo-migraciones-"));
  const carpeta = pathToFileURL(`${dir}/`);
  const admin = await base.admin();
  try {
    await writeFile(join(dir, "9001_a.sql"), "create table orden_a (id int)");
    await writeFile(join(dir, "9003_c.sql"), "create table orden_c (id int)");
    assert.deepEqual(await migrate(base.adminUrl, {}, undefined, carpeta), ["9001_a.sql", "9003_c.sql"]);
    await writeFile(join(dir, "9002_b.sql"), "create table orden_b (id int)");
    assert.deepEqual(await migrate(base.adminUrl, {}, undefined, carpeta), ["9002_b.sql"]);
    assert.deepEqual(await migrate(base.adminUrl, {}, undefined, carpeta), []);
    assert.equal((await admin.query("select to_regclass('orden_b') as t")).rows[0].t, "orden_b");
  } finally {
    await admin.end();
    await base.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("la 0024 se aplica después de las migraciones de main y la 0031 restaura los tipos públicos", async () => {
  const base = await startDatabase("0023_deseados.sql");
  const dir = await mkdtemp(join(tmpdir(), "nodo-migraciones-main-"));
  const carpeta = pathToFileURL(`${dir}/`);
  const migraciones = join(dirname(fileURLToPath(import.meta.url)), "../migrations");
  try {
    for (const nombre of await readdir(migraciones)) {
      if (/^002[5-9]_.*\.sql$/.test(nombre) || nombre === "0030_rendimientos.sql") {
        await copyFile(join(migraciones, nombre), join(dir, nombre));
      }
    }
    assert.deepEqual(await migrate(base.adminUrl, {}, undefined, carpeta), [
      "0025_logos_logodev.sql", "0026_casa_lo_propio.sql", "0027_oauth_conectores.sql",
      "0028_editar_y_eliminar_llaves.sql", "0029_orden_de_areas.sql", "0030_rendimientos.sql",
    ]);
    // las posteriores a la 0031 no son de esta prueba
    assert.deepEqual((await base.migrar()).slice(0, 2), ["0024_enlaces_y_webhooks.sql", "0031_tipos_de_llave_publicos.sql"]);
    const admin = await base.admin();
    try {
      const user = "10000000-0000-4000-8000-000000000024";
      await admin.query("insert into profiles (user_id, username, name) values ($1, 'orden24', 'Orden')", [user]);
      await admin.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'enlace', 'enlace', 'hash', 'nodo_hash')", [user]);
      await admin.query("insert into agent_keys (user_id, name, kind) values ($1, 'webhook', 'webhook')", [user]);
    } finally {
      await admin.end();
    }
  } finally {
    await base.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
