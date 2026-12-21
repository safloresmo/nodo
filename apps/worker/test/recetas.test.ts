import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";
import { crearCola } from "../src/cola.ts";
import { manejadorDeFotoDeReceta } from "../src/recetas.ts";
import { normalizarFoto } from "@nodo/core";

// La foto de una receta pedida por dirección https (migración 0047): el trabajo la baja y la deja en la receta.

const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const trozo = (t: string, d: Buffer) => Buffer.concat([be32(d.length), Buffer.from(t), d, be32(crc32(Buffer.concat([Buffer.from(t), d])))]);
const FOTO = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", Buffer.concat([be32(2), be32(2), Buffer.from([8, 0, 0, 0, 0])])), trozo("IDAT", deflateSync(Buffer.alloc(2))), trozo("IEND", Buffer.alloc(0))]);

let base: Awaited<ReturnType<typeof startDatabase>>;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const como = (fn: (tx: any) => Promise<any>) => withActor(pool, ana, fn);
const procesar = (bajar: (u: string) => Promise<any>) => crearCola({ pool, manejadores: { receta_foto: manejadorDeFotoDeReceta({ pool, bajar }) } }).procesar();

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  await como(async (tx) => {
    const ws = (await tx.query("select id from workspaces limit 1")).rows[0].id;
    await tx.query("insert into areas (workspace_id, module, name) values ($1, 'recetario', 'Recetario')", [ws]);
    await tx.query("insert into recetario_miembros (user_id) values ($1)", [ana.userId]);
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la foto pedida por dirección se baja, se guarda y suelta la dirección", async () => {
  const id = await como(async (tx) => (await tx.query("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Pozole', 'comida') returning id", [ana.userId])).rows[0].id);
  await como((tx) => tx.query("select app.receta_foto_pedir($1, 'https://cdn.ejemplo.com/a.png')", [id]));
  const n = normalizarFoto(FOTO);
  assert.ok("foto" in n);
  const pedidas: string[] = [];
  assert.deepEqual(await procesar(async (u) => (pedidas.push(u), n)), { hechos: 1, fallidos: 0 });
  assert.deepEqual(pedidas, ["https://cdn.ejemplo.com/a.png"]);
  assert.equal(await como(async (tx) => (await tx.query("select * from app.receta_foto($1)", [id])).rows.length), 1);
  assert.equal(await como(async (tx) => (await tx.query("select foto_url from recetas where id = $1", [id])).rows[0].foto_url), null);
});

test("una dirección que no sirve deja la receta sin foto y sin dirección pendiente", async () => {
  const id = await como(async (tx) => (await tx.query("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Mole', 'comida') returning id", [ana.userId])).rows[0].id);
  await como((tx) => tx.query("select app.receta_foto_pedir($1, 'https://cdn.ejemplo.com/mala.png')", [id]));
  await procesar(async () => ({ fallo: "No es una imagen." }));
  assert.equal(await como(async (tx) => (await tx.query("select * from app.receta_foto($1)", [id])).rows.length), 0);
  assert.equal(await como(async (tx) => (await tx.query("select foto_url from recetas where id = $1", [id])).rows[0].foto_url), null);
});
