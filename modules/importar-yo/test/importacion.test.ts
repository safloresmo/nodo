import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { correrImportacion } from "../src/ejecutar.ts";
import { deshacerImportacion } from "../src/importar.ts";
import { leerExportacion } from "../src/lector.ts";
import { crearYoInventado } from "./fixtures/yo-inventado.ts";

// La importación con la exportación inventada, contra Postgres: cuadra, la prueba no deja nada, repetirla no duplica
// y deshacerla archiva lo vivo y las áreas. Necesita la base: se corre con `npm test`, no se corre en una tanda silenciosa.

let base: Base;
let pool: Pool;
let espacio = "";
const ana: Actor = { userId: randomUUID() };
const exportacion = leerExportacion(crearYoInventado(), { hoy: "2026-12-13" });
const importar = (extra: object = {}) => correrImportacion(pool, ana, { espacio, exportacion, motivo: "importado de «yo»", ...extra });
const q = async (sql: string) => (await withActor(pool, ana, (tx) => tx.query(sql, [espacio]))).rows;
const cuenta = async (sql: string) => Number((await q(sql))[0].n);
let lotes: string[] = [];

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la prueba corre todo, verifica y no deja nada", async () => {
  const r = await importar({ prueba: true });
  assert.equal(r.guardado, false);
  assert.equal(r.resultado.ok, true, JSON.stringify(r.resultado.verificacion.filter((v) => !v.ok)));
  assert.equal(r.resultado.verificacion.length, 7);
  assert.equal(await cuenta("select count(*) as n from areas where workspace_id = $1"), 0);
  assert.equal(await cuenta("select count(*) as n from imported_ledger where workspace_id = $1"), 0);
});

test("la importación real cuadra: áreas con su módulo, conteos, tableros y libro", async () => {
  const { resultado: r, guardado } = await importar();
  assert.equal(guardado, true);
  assert.equal(r.ok, true, JSON.stringify(r.verificacion.filter((v) => !v.ok)));
  lotes = r.lotes.map((l) => `${l.lote}@${l.area}`);
  assert.equal(r.lotes.length, 4);
  assert.deepEqual((await q("select module from areas where workspace_id = $1 order by created_at, id")).map((x) => x.module), ["salud", "casa", "proyectos", "libre"]);
  const salud = r.cuentas.find((c) => c.area === "salud" && c.clave === "pesajes")!;
  assert.deepEqual([salud.real.vivos, salud.real.archivados], [3, 1]);
  assert.equal(await cuenta("select count(*) as n from dashboards where workspace_id = $1"), 2);
  assert.equal(r.libro_importado, 5);
  // el libro ligado: el renglón del registro que existe apunta al registro de Nodo, el huérfano no
  assert.equal(await cuenta("select count(*) as n from imported_ledger where workspace_id = $1 and source_id like 'yo|libro|%' and record_id is not null"), 1);
  // los archivados vienen archivados y sin lote; los vivos, con el lote del área
  assert.equal(await cuenta("select count(*) as n from records where workspace_id = $1 and archived and batch is not null"), 0);
  assert.equal(await cuenta("select count(*) as n from records where workspace_id = $1 and fingerprint like 'yo|registros|%'"), 18);
});

test("los registros se escriben en el orden en que nacieron en «yo»: «el último» y «los más nuevos» no son ambiguos", async () => {
  // todos comparten la hora de creación (una sola transacción), pero los ids (versión 7) crecen con el orden de escritura
  const orden = (await q("select (data ->> 'peso')::numeric as peso from records r join collections c on c.id = r.collection_id where r.workspace_id = $1 and c.key = 'pesajes' order by r.id")).map((x) => Number(x.peso));
  const origen = exportacion.areas.find((a) => a.id === "salud")!.colecciones.find((c) => c.nombre.toLowerCase().includes("pes"))!.registros.map((r) => Number(r.datos.peso));
  assert.deepEqual(orden, origen);
});

test("repetirla no crea, no cambia ni duplica nada", async () => {
  const antes = await cuenta("select count(*) as n from records where workspace_id = $1");
  const r = (await importar()).resultado;
  assert.equal(r.ok, true);
  assert.equal(r.creados, 0);
  assert.equal(r.tableros_creados, 0);
  assert.equal(r.libro_importado, 0);
  assert.deepEqual(r.cambiados, []);
  assert.equal(await cuenta("select count(*) as n from records where workspace_id = $1"), antes);
  assert.equal(await cuenta("select count(*) as n from areas where workspace_id = $1"), 4);
});

test("un dato que cambió en «yo» después de importarlo se avisa y no se toca", async () => {
  const cambiada = leerExportacion(crearYoInventado(), { hoy: "2026-12-13" });
  cambiada.areas[0]!.colecciones[0]!.registros[0]!.datos.peso = 99.9;
  const r = (await correrImportacion(pool, ana, { espacio, exportacion: cambiada, motivo: "importado de «yo»" })).resultado;
  assert.deepEqual(r.cambiados, [{ area: "salud", clave: "pesajes", n: 1 }]);
  assert.equal(r.ok, false);
});

test("deshacerla archiva lo vivo y las áreas; lo que venía archivado se queda con su huella", async () => {
  const hecho = await withActor(pool, ana, (tx) => deshacerImportacion(tx, lotes, "deshacer la importación"));
  assert.equal(hecho.areas, 4);
  assert.equal(await cuenta("select count(*) as n from records where workspace_id = $1 and not archived and collection_id in (select id from collections where key <> 'notas')"), 0);
  assert.equal(await cuenta("select count(*) as n from areas where workspace_id = $1 and not archived"), 0);
  assert.equal(await cuenta("select count(*) as n from imported_ledger where workspace_id = $1"), 4 + 5);
  const otra = await importar();
  assert.equal(otra.guardado, true);
  assert.equal(await cuenta("select count(*) as n from areas where workspace_id = $1 and not archived"), 4);
});

test("deshacer con el lote de una repetición no archiva las áreas que siguen con sus registros", async () => {
  const repetida = (await importar()).resultado;
  const hecho = await withActor(pool, ana, (tx) => deshacerImportacion(tx, repetida.lotes.map((l) => `${l.lote}@${l.area}`), "deshacer la repetición"));
  assert.equal(hecho.registros, 0);
  assert.ok(hecho.conservadas > 0);
  assert.equal(await cuenta("select count(*) as n from areas where workspace_id = $1 and not archived"), hecho.conservadas);
});
