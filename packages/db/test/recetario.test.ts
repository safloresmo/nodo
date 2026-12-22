import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type pg from "pg";
import { type Actor, type Tx, createPool, newKeyToken, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Recetario público (docs/adr/0015): dos cuentas sin ningún espacio en común comparten recetas y nada más.

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() }; // sin Recetario
const dueno: Actor = { userId: randomUUID() }; // operador
let anaWs = "";
let areaAna = "";
let receta = "";

const one = async (tx: Tx, sql: string, params: unknown[] = []) => (await tx.query(sql, params)).rows[0];
const n = async (a: Actor, sql: string, params: unknown[] = []) => withActor(pool, a, async (tx) => Number((await one(tx, sql, params)).n));
const falla = async (fn: () => Promise<unknown>) => assert.rejects(fn, (e: { code?: string }) => typeof e.code === "string");
const nueva = (a: Actor, nombre: string) =>
  withActor(pool, a, async (tx) => (await one(tx, "insert into recetas (autor_id, nombre, tipo_comida, ingredientes) values ($1, $2, 'comida', $3) returning id", [a.userId, nombre, JSON.stringify([{ cantidad: 2, unidad: "taza", nombre: "Arroz" }, { cantidad: 1, unidad: "pieza", nombre: "Pollo" }])])).id as string);
const llave = (a: Actor, area: string, ws: string, nivel: string) =>
  withActor(pool, a, async (tx) => {
    const t = newKeyToken();
    const k = await one(tx, "insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $4, 'llave', $2, $3) returning id", [a.userId, t.hash, t.prefix, `k-${randomUUID()}`]);
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k.id, area, ws, nivel]);
    return { userId: a.userId, keyId: k.id as string } as Actor;
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const admin = await base.admin();
  await withActor(pool, null, async (tx) => {
    anaWs = (await one(tx, "select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).ws;
    await one(tx, "select app.register_user($1, 'beto', 'Beto') as ws", [beto.userId]);
    await one(tx, "select app.register_user($1, 'caro', 'Caro') as ws", [caro.userId]);
    await one(tx, "select app.register_user($1, 'dueno', 'Dueño') as ws", [dueno.userId]);
  });
  await admin.query("update profiles set is_operator = true where user_id = $1", [dueno.userId]);
  await admin.end();
  areaAna = await withActor(pool, ana, async (tx) => (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'recetario', 'Recetario') returning id", [anaWs])).id);
  for (const a of [ana, beto, dueno]) await withActor(pool, a, (tx) => tx.query("insert into recetario_miembros (user_id) values ($1)", [a.userId]));
  receta = await nueva(ana, "Arroz con pollo");
});
after(async () => {
  await pool.end();
  await base.stop();
});

test("quien no es miembro no ve nada ni escribe", async () => {
  assert.equal(await n(caro, "select count(*) as n from recetas"), 0);
  await falla(() => nueva(caro, "Intruso"));
  await falla(() => withActor(pool, caro, (tx) => tx.query("insert into recetario_miembros (user_id) values ($1)", [ana.userId])));
  assert.equal(await n(null as never, "select count(*) as n from recetas"), 0, "sin contexto, cero filas");
});

test("un miembro ve la receta de otro, aunque no compartan espacio", async () => {
  assert.equal(await n(beto, "select count(*) as n from recetas where id = $1", [receta]), 1);
  assert.equal(await n(beto, "select count(*) as n from memberships where workspace_id = $1", [anaWs]), 0);
});

test("un miembro no edita, archiva ni borra una receta ajena", async () => {
  await withActor(pool, beto, async (tx) => {
    assert.equal((await tx.query("update recetas set nombre = 'mía' where id = $1", [receta])).rowCount, 0);
    assert.equal((await tx.query("update recetas set archivada = true where id = $1", [receta])).rowCount, 0);
  });
  await falla(() => withActor(pool, ana, (tx) => tx.query("delete from recetas where id = $1", [receta])));
  await falla(() => withActor(pool, beto, (tx) => tx.query("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'x', 'cena')", [ana.userId])));
  await falla(() => withActor(pool, ana, (tx) => tx.query("update recetas set autor_id = $2 where id = $1", [receta, beto.userId])));
  assert.equal(await n(ana, "select count(*) as n from recetas where nombre = 'Arroz con pollo'"), 1);
});

test("los topes de la base", async () => {
  const mala = (cols: string, vals: unknown[]) => falla(() => withActor(pool, ana, (tx) => tx.query(`insert into recetas (autor_id, tipo_comida, ${cols}) values ($1, 'cena', ${vals.map((_, i) => `$${i + 2}`).join(", ")})`, [ana.userId, ...vals])));
  await mala("nombre", ["x".repeat(121)]);
  await mala("nombre, porciones", ["a", 101]);
  await mala("nombre, porciones", ["a", 0]);
  await mala("nombre, pasos", ["a", JSON.stringify(Array(41).fill("p"))]);
  await mala("nombre, pasos", ["a", JSON.stringify(["p".repeat(1001)])]);
  await mala("nombre, ingredientes", ["a", JSON.stringify(Array(61).fill({ nombre: "sal" }))]);
  await mala("nombre, etiquetas", ["a", Array(13).fill("t")]);
});

test("nadie ve los favoritos de otro, y el conteo de guardadas sube", async () => {
  await withActor(pool, beto, (tx) => tx.query("insert into recetas_favoritas (user_id, receta_id) values ($1, $2)", [beto.userId, receta]));
  assert.equal(await n(beto, "select count(*) as n from recetas_favoritas"), 1);
  assert.equal(await n(ana, "select count(*) as n from recetas_favoritas"), 0);
  assert.equal(await n(ana, "select guardadas as n from recetas where id = $1", [receta]), 1);
  await falla(() => withActor(pool, ana, (tx) => tx.query("insert into recetas_favoritas (user_id, receta_id) values ($1, $2)", [beto.userId, receta])));
});

test("reportes: uno por persona, solo los ve quien administra, y encola un aviso", async () => {
  const r = (a: Actor) => withActor(pool, a, async (tx) => (await one(tx, "select app.receta_reportar($1, 'spam', 'texto') as r", [receta])).r);
  assert.equal(await r(beto), "ok");
  assert.equal(await r(beto), "repetido");
  assert.equal(await n(beto, "select count(*) as n from recetas_reportes"), 0, "quien reporta no lo ve");
  assert.equal(await n(ana, "select count(*) as n from recetas_reportes"), 0, "ni el autor");
  assert.equal(await n(dueno, "select count(*) as n from recetas_reportes"), 1, "el administrador sí");
  await falla(() => withActor(pool, beto, (tx) => tx.query("insert into recetas_reportes (receta_id, user_id, motivo) values ($1, $2, 'otro')", [receta, beto.userId])));
  await falla(() => withActor(pool, caro, (tx) => tx.query("select app.receta_reportar($1, 'spam', null)", [receta])));
  const admin = await base.admin();
  const jobs = (await admin.query("select user_id from jobs where kind = 'aviso_reporte'")).rows;
  await admin.end();
  assert.deepEqual(jobs.map((j) => j.user_id), [dueno.userId]);
});

test("una receta archivada solo la ve su autor", async () => {
  const otra = await nueva(ana, "Sopa vieja");
  await withActor(pool, ana, (tx) => tx.query("update recetas set archivada = true where id = $1", [otra]));
  assert.equal(await n(ana, "select count(*) as n from recetas where id = $1", [otra]), 1);
  assert.equal(await n(beto, "select count(*) as n from recetas where id = $1", [otra]), 0);
  assert.equal(await withActor(pool, beto, async (tx) => (await one(tx, "select app.receta_reportar($1, 'otro', null) as r", [otra])).r), "no_existe");
  await withActor(pool, ana, (tx) => tx.query("update recetas set archivada = false where id = $1", [otra]));
  assert.equal(await n(beto, "select count(*) as n from recetas where id = $1", [otra]), 1);
});

test("el autor no expone su correo ni sus espacios", async () => {
  const a = await withActor(pool, beto, async (tx) => (await tx.query("select * from app.autor_de_receta($1)", [ana.userId])).rows);
  assert.deepEqual(a, [{ nombre: "Ana", tiene_foto: false }]);
  assert.deepEqual(await withActor(pool, caro, async (tx) => (await tx.query("select * from app.autor_de_receta($1)", [ana.userId])).rows), []);
  assert.deepEqual(await withActor(pool, beto, async (tx) => (await tx.query("select * from app.autor_de_receta($1)", [caro.userId])).rows), []);
  await falla(() => withActor(pool, beto, (tx) => tx.query("select username from profiles where user_id = $1 and is_operator", [ana.userId])));
  assert.equal(await n(beto, "select count(*) as n from workspaces where id = $1", [anaWs]), 0);
});

test("una llave necesita la concesión sobre el área de Recetario", async () => {
  const sinArea = await withActor(pool, ana, async (tx) => {
    const libre = (await one(tx, "insert into areas (workspace_id, module, name) values ($1, 'libre', 'Otra') returning id", [anaWs])).id;
    return libre as string;
  });
  const ciega = await llave(ana, sinArea, anaWs, "write");
  assert.equal(await n(ciega, "select count(*) as n from recetas"), 0);
  const lectora = await llave(ana, areaAna, anaWs, "read");
  assert.equal(await n(lectora, "select count(*) as n from recetas where id = $1", [receta]), 1);
  await falla(() => withActor(pool, lectora, (tx) => tx.query("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'x', 'cena')", [ana.userId])));
  const escritora = await llave(ana, areaAna, anaWs, "write");
  await withActor(pool, escritora, (tx) => tx.query("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Desde llave', 'cena')", [ana.userId]));
  assert.equal(await withActor(pool, escritora, async (tx) => (await tx.query("delete from recetario_miembros where user_id = $1", [ana.userId])).rowCount), 0);
  assert.equal(await n(escritora, "select count(*) as n from recetario_miembros"), 1);
});

test("la foto de la receta se guarda por huella y respeta el tope", async () => {
  const datos = Buffer.from("no-es-una-imagen-real-pero-sirve");
  const poner = (a: Actor, id: string, tope: number) => withActor(pool, a, async (tx) => (await one(tx, "select app.receta_foto_poner($1, 'image/png', 10, 10, $2, $3) as r", [id, datos, tope])).r);
  assert.equal(await poner(beto, receta, 1e6), "no_existe");
  assert.equal(await poner(ana, receta, 5), "cuota");
  assert.equal(await poner(ana, receta, 1e6), "ok");
  assert.equal(await withActor(pool, beto, async (tx) => (await tx.query("select * from app.receta_foto($1)", [receta])).rows.length), 1);
  assert.equal(await withActor(pool, caro, async (tx) => (await tx.query("select * from app.receta_foto($1)", [receta])).rows.length), 0);
});

test("la búsqueda ignora acentos y mayúsculas", async () => {
  await withActor(pool, ana, (tx) => tx.query("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Frijoles charros', 'comida')", [ana.userId]));
  assert.equal(await n(beto, "select count(*) as n from recetas where busqueda @@ websearch_to_tsquery('spanish', app.sin_acentos($1))", ["FRÍJOLES"]), 1);
});

test("moderación: solo quien administra lista los reportes y archiva, y queda constancia", async () => {
  const mala = await nueva(ana, "Receta dudosa");
  await withActor(pool, beto, (tx) => tx.query("select app.receta_reportar($1, 'ofensivo', null)", [mala]));
  for (const quien of [ana, beto, caro]) {
    await falla(() => withActor(pool, quien, (tx) => tx.query("select * from app.recetas_reportadas()")));
    await falla(() => withActor(pool, quien, (tx) => tx.query("select app.receta_archivar_por_reporte($1, 'x')", [mala])));
  }
  assert.equal(await n(ana, "select count(*) as n from recetas_moderacion"), 0);
  const lista = await withActor(pool, dueno, async (tx) => (await tx.query("select * from app.recetas_reportadas() where receta_id = $1", [mala])).rows);
  assert.deepEqual(lista.map((r) => [r.nombre, r.autor, r.motivo, r.cuantos]), [["Receta dudosa", "Ana", "ofensivo", 1]]);
  assert.equal(await withActor(pool, dueno, async (tx) => (await one(tx, "select app.receta_archivar_por_reporte($1, 'ofensiva') as r", [mala])).r), "ok");
  assert.equal(await withActor(pool, dueno, async (tx) => (await one(tx, "select app.receta_archivar_por_reporte($1, 'otra vez') as r", [mala])).r), "no_existe");
  assert.equal(await n(beto, "select count(*) as n from recetas where id = $1", [mala]), 0, "ya no la ve nadie más");
  assert.equal(await n(dueno, "select count(*) as n from recetas_moderacion where receta_id = $1", [mala]), 1);
  assert.equal(await n(ana, "select count(*) as n from recetas_moderacion"), 0, "la constancia es de administración");
  assert.equal(await withActor(pool, dueno, async (tx) => (await tx.query("select * from app.recetas_reportadas() where receta_id = $1", [mala])).rows.length), 0);
});

test("la foto por dirección: solo el autor la pide y solo https", async () => {
  const pedir = (a: Actor, id: string, url: string) => withActor(pool, a, async (tx) => (await one(tx, "select app.receta_foto_pedir($1, $2) as r", [id, url])).r);
  assert.equal(await pedir(beto, receta, "https://ejemplo.com/a.jpg"), "no_existe");
  assert.equal(await pedir(ana, receta, "http://ejemplo.com/a.jpg"), "invalida");
  assert.equal(await pedir(caro, receta, "https://ejemplo.com/a.jpg"), "sin_permiso");
  assert.equal(await pedir(ana, receta, "https://ejemplo.com/a.jpg"), "ok");
  assert.equal(await withActor(pool, ana, async (tx) => (await one(tx, "select app.receta_foto_pendiente($1) as u", [receta])).u), "https://ejemplo.com/a.jpg");
  assert.equal(await withActor(pool, beto, async (tx) => (await one(tx, "select app.receta_foto_pendiente($1) as u", [receta])).u), null);
});

test("la fuente: solo su autor la cambia y la base exige el nombre, https y los topes", async () => {
  const r = await nueva(ana, "Con fuente");
  const poner = (a: Actor, set: string, p: unknown[] = []) => withActor(pool, a, (tx) => tx.query(`update recetas set ${set} where id = $1`, [r, ...p]));
  await poner(ana, "fuente_nombre = 'Recetas de abuela', fuente_url = 'https://ejemplo.mx/arroz?x=1#a', fuente_licencia = 'CC BY 4.0'");
  assert.equal(await n(beto, "select count(*) as n from recetas where id = $1 and fuente_nombre = 'Recetas de abuela'", [r]), 1, "otro miembro la lee");
  assert.equal((await poner(beto, "fuente_nombre = 'Mía'")).rowCount, 0, "otra persona no la cambia");
  assert.equal((await poner(beto, "fuente_url = null, fuente_licencia = null")).rowCount, 0);
  await falla(() => poner(ana, "fuente_url = 'http://ejemplo.mx/a'"));
  await falla(() => poner(ana, "fuente_url = 'javascript:alert(1)'"));
  await falla(() => poner(ana, "fuente_url = 'https://ejemplo.mx/a b'"));
  await falla(() => poner(ana, "fuente_url = 'https://usuario@ejemplo.mx/a'"));
  await falla(() => poner(ana, `fuente_url = 'https://ejemplo.mx/${"a".repeat(500)}'`));
  await falla(() => poner(ana, "fuente_nombre = $2", ["x".repeat(121)]));
  await falla(() => poner(ana, "fuente_licencia = $2", ["x".repeat(61)]));
  await falla(() => poner(ana, "fuente_nombre = null"));
  await poner(ana, "fuente_nombre = null, fuente_url = null, fuente_licencia = null");
  await falla(() => poner(ana, "fuente_url = 'https://ejemplo.mx/a'"));
  assert.equal(await n(ana, "select count(*) as n from recetas where id = $1 and fuente_nombre is null and fuente_url is null", [r]), 1);
});

test("los precios de cocinar son de cada quien: nadie ve ni toca los de otro, aunque la receta sea pública", async () => {
  const poner = (a: Actor, clave: string, receta_id: string | null = null) =>
    withActor(pool, a, (tx) => tx.query("insert into recetas_precios (user_id, clave, nombre, receta_id, centavos, cantidad, base) values ($1, $2, $2, $3, 5000, 1000, 'g')", [a.userId, clave, receta_id]));
  await poner(ana, "cebolla");
  await poner(ana, "ajo", receta);
  await poner(beto, "cebolla");
  assert.equal(await n(ana, "select count(*) as n from recetas_precios"), 2);
  assert.equal(await n(beto, "select count(*) as n from recetas_precios"), 1);
  assert.equal(await n(dueno, "select count(*) as n from recetas_precios"), 0, "ni quien administra la instalación");
  assert.equal(await n(caro, "select count(*) as n from recetas_precios"), 0);
  await falla(() => poner(ana, "cebolla"));
  await falla(() => withActor(pool, beto, (tx) => tx.query("insert into recetas_precios (user_id, clave, nombre, centavos, cantidad, base) values ($1, 'x', 'x', 100, 1, 'g')", [ana.userId])));
  await falla(() => withActor(pool, beto, (tx) => tx.query("insert into recetas_precios (user_id, clave, nombre, centavos, cantidad, base) values ($1, 'cero', 'cero', 0, 1, 'g')", [beto.userId])));
  await withActor(pool, beto, async (tx) => {
    assert.equal((await tx.query("update recetas_precios set centavos = 1 where user_id = $1", [ana.userId])).rowCount, 0);
    assert.equal((await tx.query("delete from recetas_precios where user_id = $1", [ana.userId])).rowCount, 0);
  });
  assert.equal(await n(ana, "select min(centavos) as n from recetas_precios"), 5000);
  await withActor(pool, ana, (tx) => tx.query("insert into recetas_sin_contar (user_id, receta_id, clave) values ($1, $2, 'ajo')", [ana.userId, receta]));
  assert.equal(await n(beto, "select count(*) as n from recetas_sin_contar"), 0);
  assert.equal(await n(ana, "select count(*) as n from recetas_sin_contar"), 1);
  await falla(() => withActor(pool, beto, (tx) => tx.query("insert into recetas_sin_contar (user_id, receta_id, clave) values ($1, $2, 'ajo')", [ana.userId, receta])));
});
