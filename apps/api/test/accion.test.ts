import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { after, before, test } from "node:test";
import { createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";

// accion.ts: una acción a nombre de alguien, por la base de la aplicación y con la seguridad por filas de su sesión.

const correr = promisify(execFile);
const guion = join(import.meta.dirname, "..", "accion.ts");
let base: Base;
const ana = randomUUID();
const beto = randomUUID();

before(async () => {
  base = await startDatabase();
  const pool = createPool(base.appUrl, 2);
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana]);
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto]);
  });
  await pool.end();
});
after(() => base?.stop());

const accion = (usuario: string, id: string, entrada: unknown) => correr(process.execPath, [guion, "--usuario", usuario, id, JSON.stringify(entrada)], { env: { ...process.env, DATABASE_URL_APP: base.appUrl } });

test("crea a nombre de quien se dice y nadie más lo ve", async () => {
  const espacio = JSON.parse((await accion(ana, "nucleo.listar_espacios", {})).stdout).espacios[0].espacio;
  const { area } = JSON.parse((await accion(ana, "nucleo.crear_area", { espacio, nombre: "Casa", modulo: "casa", motivo: "prueba" })).stdout);
  assert.ok(area);
  const ajena = await accion(beto, "nucleo.archivar_area", { area, version: 1, motivo: "prueba" }).catch((e) => e);
  assert.equal(ajena.code, 1);
  assert.equal(JSON.parse(ajena.stderr).error, "no_existe");
});
