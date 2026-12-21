import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import type { ExportacionYo } from "../src/migracion.ts";
import { yo } from "./fixtures/yo.ts";

// 7. La migración con la exportación inventada: cuadra, una segunda corrida crea 0 y el lote lo archiva todo.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let area = "";
let lote = "";
const correr = (id: string, entrada: unknown, actor = ana) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const importar = (extra: object = {}, exportacion: ExportacionYo = yo) => correr("finanzas.importar_de_yo", { area, exportacion, motivo: "importado de «yo»", ...extra });
const consulta = async (sql: string) => (await withActor(pool, ana, (tx) => tx.query(sql, [area]))).rows;
const vivos = async () => Number((await consulta("select count(*) as n from records where area_id = $1 and not archived"))[0].n);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  area = (await correr("finanzas.crear_finanzas", { espacio: ws, motivo: "área para importar" })).area;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el ensayo corre todo, verifica y no deja nada", async () => {
  const r = await importar({ prueba: true });
  assert.equal(r.prueba, true);
  assert.equal(r.ok, true, JSON.stringify(r.verificacion.filter((v: any) => !v.ok)));
  assert.equal(r.verificacion.length, 6);
  assert.equal(await vivos(), 0);
  assert.equal(Number((await consulta("select count(*) as n from imported_ledger where area_id = $1"))[0].n), 0);
});

test("la importación real cuadra al centavo y el reporte lista las aperturas y las categorías creadas", async () => {
  const r = await importar();
  lote = r.lote;
  assert.equal(r.ok, true, JSON.stringify(r.verificacion));
  assert.equal(r.repetidos, 0);
  assert.equal(r.libro_importado, 5);
  assert.deepEqual(r.categorias_creadas, ["Transporte", "Rendimientos", "Reventa", "Compras", "Casa"]);
  assert.equal(r.aperturas.length, 6);
  const saldos = (await correr("finanzas.resumen", { area, campos: ["cuentas"], hoy: "2026-12-13" })).cuentas.map((c: any) => [c.nombre, c.moneda, c.saldo]);
  assert.deepEqual(saldos, [
    ["Efectivo", "MXN", "500.00"],
    ["Dólares", "USD", "100.00"],
    ["Nómina", "MXN", "10000.00"],
    ["Ahorro", "MXN", "2000.00"],
    ["Azul", "MXN", "-3000.00"],
    ["Nueva", "MXN", "0.00"],
    ["Verde", "MXN", "-500.00"],
    ["Préstamo auto", "MXN", "-12000.00"],
  ]);
  const rs = await correr("finanzas.resumen", { area, hoy: "2026-12-13" });
  assert.equal(rs.por_moneda.MXN.deuda, "15500.00");
  assert.deepEqual((await correr("finanzas.validar", { area })).errores, []);
  // lo archivado en «yo» llega archivado; la colección sin lógica, con su esquema
  assert.deepEqual((await consulta("select data->>'nombre' as n from records where area_id = $1 and archived and data->>'clase' in ('retiro', 'prestamo') order by 1")).map((x) => x.n), ["Retiro viejo", "Viejo préstamo"]);
  assert.deepEqual((await consulta("select c.name, count(*) filter (where not r.archived) as v, count(*) filter (where r.archived) as a from collections c join records r on r.collection_id = c.id where c.area_id = $1 and c.key = 'cobros' group by 1"))[0], { name: "Cobros", v: "1", a: "1" });
  // el historial de «yo» queda ligado a sus registros; el de una colección o un pago ya pagado no tiene registro en Nodo
  const hist = await consulta("select source_id, actor_label, target_type, record_id is not null as ligado from imported_ledger where area_id = $1 order by source_id");
  assert.deepEqual(hist.map((h) => [h.source_id, h.actor_label, h.target_type, h.ligado]), [["1", "yo · yo", "coleccion", false], ["2", "yo · yo", "registro", true], ["3", "yo · atajo", "registro", true], ["4", "yo · yo", "registro", true], ["5", "yo · yo", "registro", false]]);
});

test("una segunda corrida sobre la misma área no crea nada; con una exportación más nueva marca lo que cambió", async () => {
  const antes = await vivos();
  const r = await importar();
  assert.equal(r.creados, 0);
  assert.ok(r.repetidos > 40);
  assert.deepEqual(r.cambiados, []);
  assert.equal(r.libro_importado, 0);
  assert.equal(r.ok, true);
  assert.equal(await vivos(), antes);

  const movimientos = yo.colecciones.movimientos!.map((m) => (m.id === "m4" ? { ...m, datos: { ...m.datos, concepto: "Tacos al pastor" } } : m));
  const nueva = { ...yo, colecciones: { ...yo.colecciones, movimientos, notas: [...yo.colecciones.notas!, { id: "n3", datos: { texto: "Nueva", clase: "observacion" }, archivado: false }] } };
  const otra = await importar({ prueba: true }, nueva);
  assert.equal(otra.creados, 1);
  assert.deepEqual(otra.cambiados, ["m4"]);
});

test("lo que se corrige después de importar no se pisa: repetir la importación solo lo marca como cambiado y no duplica", async () => {
  // en un área aparte: una corrección posterior impide deshacer la carga entera hasta que se deshaga ella primero
  const espacio = (await consulta("select workspace_id from areas where id = $1"))[0].workspace_id;
  const otra = (await correr("finanzas.crear_finanzas", { espacio, nombre: "Para corregir", motivo: "área para corregir" })).area;
  const aqui = (sql: string) => withActor(pool, ana, (tx) => tx.query(sql, [otra])).then((r) => r.rows);
  const reimportar = () => correr("finanzas.importar_de_yo", { area: otra, exportacion: yo, motivo: "importado de «yo»" });
  await reimportar();
  const vivosAqui = async () => Number((await aqui("select count(*) as n from records where area_id = $1 and not archived"))[0].n);
  const antes = await vivosAqui();
  const m4 = (await aqui("select id, version from records where area_id = $1 and fingerprint = 'yo|m4'"))[0];
  await correr("finanzas.corregir_movimiento", { area: otra, movimiento: m4.id, version: m4.version, concepto: "Tacos del mercado", procedencia: "ganado", motivo: "aclaro el nombre" });
  assert.deepEqual((await aqui("select data->>'concepto' as concepto, fingerprint from records where area_id = $1 and fingerprint = 'yo|m4'"))[0], { concepto: "Tacos del mercado", fingerprint: "yo|m4" });

  const r = await reimportar();
  assert.equal(r.creados, 0);
  assert.deepEqual(r.cambiados, ["m4"]);
  assert.equal(await vivosAqui(), antes);
  assert.equal((await aqui("select data->>'concepto' as concepto from records where area_id = $1 and fingerprint = 'yo|m4'"))[0].concepto, "Tacos del mercado");
  assert.deepEqual((await correr("finanzas.validar", { area: otra })).errores, []);
});

test("deshacer la carga con su lote deja el área sin registros vivos", async () => {
  const n = await withActor(pool, ana, (tx) => undoBatch(tx, lote, "importación equivocada"));
  assert.ok(n > 40);
  assert.equal(await vivos(), 0);
  // los archivados de «yo» siguen archivados y no estorban
  assert.equal(Number((await consulta("select count(*) as n from records where area_id = $1 and archived and data->>'concepto' = 'Cargo duplicado'"))[0].n), 1);
});
