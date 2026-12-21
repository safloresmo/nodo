import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import type pg from "pg";
import { type Actor, type Tx, applyChange, createPool, undo, undoBatch, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let ws: string;
let area: string;
let col: string;

const esquema = {
  campos: {
    concepto: { tipo: "texto", requerido: true },
    monto: { tipo: "dinero", requerido: true, moneda: "MXN" },
    fecha: { tipo: "fecha" },
  },
};
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const filas = async (tx: Tx, tabla: string) => Number((await tx.query(`select count(*) as n from ${tabla}`)).rows[0].n);
const comoAna = <T>(fn: (tx: Tx) => Promise<T>) => withActor(pool, ana, fn);
const alta = (tx: Tx, concepto: string, extra: object = {}) =>
  applyChange(tx, { collectionId: col, change: { kind: "create", data: { concepto, monto: "120.50" } }, reason: "alta de prueba", unit: "pesos", ...extra });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    ws = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  await comoAna(async (tx) => {
    ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws])).rows[0].id;
    col = (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'movimientos', 'Movimientos', $3) returning id", [ws, area, JSON.stringify(esquema)])).rows[0].id;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, beto.userId]);
  });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("crear guarda el registro en centavos y un renglón del libro con quién y por qué", async () => {
  const hecho = await comoAna((tx) => alta(tx, "Tacos"));
  assert.deepEqual(hecho.record, { data: { concepto: "Tacos", monto: 12050, fecha: null }, version: 1, archived: false });
  await comoAna(async (tx) => {
    const renglon = (await tx.query("select actor_user_id, action, reason, before, after from ledger where id = $1", [hecho.ledgerId])).rows[0];
    assert.equal(renglon.actor_user_id, ana.userId);
    assert.equal(renglon.action, "create");
    assert.equal(renglon.reason, "alta de prueba");
    assert.equal(renglon.before, null);
    assert.deepEqual(renglon.after, hecho.record);
  });
});

test("una escritura rechazada no deja ni registro ni renglón", async () => {
  const antes = await comoAna(async (tx) => [await filas(tx, "records"), await filas(tx, "ledger")]);
  await assert.rejects(comoAna((tx) => applyChange(tx, { collectionId: col, change: { kind: "create", data: { concepto: "x", monto: 1 } }, reason: "  ", unit: "centavos" })), falla("invalido"));
  await assert.rejects(comoAna((tx) => applyChange(tx, { collectionId: col, change: { kind: "create", data: { concepto: "x", monto: 1.5 } }, reason: "medio centavo", unit: "centavos" })), falla("invalido"));
  await assert.rejects(comoAna((tx) => applyChange(tx, { collectionId: col, change: { kind: "create", data: { concepto: "x", monto: 100 } }, reason: "sin unidad" })), falla("invalido"));
  // una carga de dos donde falla la segunda: la primera tampoco queda
  await assert.rejects(
    comoAna(async (tx) => {
      await alta(tx, "sí vale");
      await applyChange(tx, { collectionId: col, change: { kind: "create", data: { monto: 5 } }, reason: "falta el concepto", unit: "centavos" });
    }),
    falla("invalido"),
  );
  assert.deepEqual(await comoAna(async (tx) => [await filas(tx, "records"), await filas(tx, "ledger")]), antes);
});

test("la misma huella dos veces deja un solo registro y avisa que ya existía", async () => {
  const uno = await comoAna((tx) => alta(tx, "Luz", { fingerprint: "mov|2026-12-10|89000|luz" }));
  const dos = await comoAna((tx) => alta(tx, "Luz", { fingerprint: "mov|2026-12-10|89000|luz" }));
  assert.equal(uno.repeated, false);
  assert.equal(dos.repeated, true);
  assert.equal(dos.recordId, uno.recordId);
  assert.equal(dos.ledgerId, null);
});

test("cambiar exige la versión leída: la vieja es conflicto y no cambia nada", async () => {
  const { recordId } = await comoAna((tx) => alta(tx, "Súper"));
  const cambio = await comoAna((tx) => applyChange(tx, { collectionId: col, recordId, change: { kind: "update", patch: { monto: 99 }, version: 1 }, reason: "era menos", unit: "pesos" }));
  assert.equal(cambio.record.version, 2);
  assert.deepEqual(cambio.record.data, { concepto: "Súper", monto: 9900, fecha: null });
  await assert.rejects(comoAna((tx) => applyChange(tx, { collectionId: col, recordId, change: { kind: "update", patch: { concepto: "Otro" }, version: 1 }, reason: "llego tarde" })), falla("conflicto"));
  await comoAna(async (tx) => assert.equal((await tx.query("select data->>'concepto' as c from records where id = $1", [recordId])).rows[0].c, "Súper"));
});

test("quien solo puede leer recibe sin_permiso, no un error de la base", async () => {
  const { recordId } = await comoAna((tx) => alta(tx, "Renta"));
  const comoBeto = <T>(fn: (tx: Tx) => Promise<T>) => withActor(pool, beto, fn);
  await assert.rejects(comoBeto((tx) => alta(tx, "intruso")), falla("sin_permiso"));
  await assert.rejects(comoBeto((tx) => applyChange(tx, { collectionId: col, recordId, change: { kind: "archive", version: 1 }, reason: "lo quito" })), falla("sin_permiso"));
  const renglon = await comoAna(async (tx) => (await tx.query("select id from ledger where target_id = $1", [recordId])).rows[0].id);
  await assert.rejects(comoBeto((tx) => undo(tx, renglon, "lo deshago")), falla("sin_permiso"));
});

test("una colección ajena o inexistente es no_existe", async () => {
  const caro: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]));
  await assert.rejects(withActor(pool, caro, (tx) => alta(tx, "ajena")), falla("no_existe"));
  await assert.rejects(comoAna((tx) => applyChange(tx, { collectionId: randomUUID(), change: { kind: "create", data: {} }, reason: "nada" })), falla("no_existe"));
});

test("deshacer un cambio restaura los datos y queda escrito; deshacer el deshacer también", async () => {
  const { recordId } = await comoAna((tx) => alta(tx, "Cine"));
  const cambio = await comoAna((tx) => applyChange(tx, { collectionId: col, recordId, change: { kind: "update", patch: { concepto: "Teatro" }, version: 1 }, reason: "me confundí" }));
  const vuelta = await comoAna((tx) => undo(tx, cambio.ledgerId!, "sí era cine"));
  assert.deepEqual(vuelta.record, { data: { concepto: "Cine", monto: 12050, fecha: null }, version: 3, archived: false });
  const otraVez = await comoAna((tx) => undo(tx, vuelta.ledgerId!, "no, teatro"));
  assert.equal(otraVez.record.data.concepto, "Teatro");
  await comoAna(async (tx) => {
    const libro = (await tx.query("select action, undoes from ledger where target_id = $1 order by id", [recordId])).rows;
    assert.deepEqual(libro.map((r) => r.action), ["create", "update", "undo", "undo"]);
    assert.equal(libro[2].undoes, cambio.ledgerId);
  });
});

test("deshacer un alta la archiva; deshacer un archivado la restaura", async () => {
  const creado = await comoAna((tx) => alta(tx, "Error de dedo"));
  const quitado = await comoAna((tx) => undo(tx, creado.ledgerId!, "no era"));
  assert.equal(quitado.record.archived, true);
  await comoAna(async (tx) => assert.equal(await filas(tx, `records where id = '${creado.recordId}'`), 1, "archivado, no borrado"));
  const devuelto = await comoAna((tx) => undo(tx, quitado.ledgerId!, "sí era"));
  assert.equal(devuelto.record.archived, false);
});

test("deshacer un renglón que otro cambio ya pisó es conflicto y no toca el registro", async () => {
  const { recordId } = await comoAna((tx) => alta(tx, "Uno"));
  const primero = await comoAna((tx) => applyChange(tx, { collectionId: col, recordId, change: { kind: "update", patch: { concepto: "Dos" }, version: 1 }, reason: "uno" }));
  await comoAna((tx) => applyChange(tx, { collectionId: col, recordId, change: { kind: "update", patch: { concepto: "Tres" }, version: 2 }, reason: "dos" }));
  await assert.rejects(comoAna((tx) => undo(tx, primero.ledgerId!, "deshago el primero")), falla("conflicto"));
  await comoAna(async (tx) => assert.equal((await tx.query("select data->>'concepto' as c from records where id = $1", [recordId])).rows[0].c, "Tres"));
});

test("deshacer una carga es todo o nada", async () => {
  const lote = randomUUID();
  const cargados = await comoAna(async (tx) => [await alta(tx, "c1", { batch: lote }), await alta(tx, "c2", { batch: lote }), await alta(tx, "c3", { batch: lote })]);
  // alguien toca el segundo después de la carga
  await comoAna((tx) => applyChange(tx, { collectionId: col, recordId: cargados[1]!.recordId, change: { kind: "update", patch: { concepto: "c2 corregido" }, version: 1 }, reason: "ajuste" }));
  await assert.rejects(comoAna((tx) => undoBatch(tx, lote, "carga equivocada")), falla("conflicto"));
  await comoAna(async (tx) => assert.equal(await filas(tx, `records where batch = '${lote}' and archived`), 0, "ninguno se archivó"));

  const limpio = randomUUID();
  await comoAna(async (tx) => {
    await alta(tx, "d1", { batch: limpio });
    await alta(tx, "d2", { batch: limpio });
  });
  assert.equal(await comoAna((tx) => undoBatch(tx, limpio, "carga equivocada")), 2);
  await comoAna(async (tx) => assert.equal(await filas(tx, `records where batch = '${limpio}' and archived`), 2));
  await assert.rejects(comoAna((tx) => undoBatch(tx, randomUUID(), "no existe")), falla("no_existe"));
});
