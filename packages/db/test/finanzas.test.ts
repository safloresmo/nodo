import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import type pg from "pg";
import { type Actor, type Tx, applyChange, createArea, createCollection, createPool, undoBatch, updateCollection, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Las invariantes del dinero se prueban por la puerta genérica (applyChange), sin pasar por ningún módulo:
// la base las impone aunque quien escriba no sepa nada de Finanzas.

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let ws = "";
let area = "";
let otra = "";
const col: Record<string, string> = {};
const colOtra: Record<string, string> = {};

const moneda = { tipo: "texto", opciones: ["MXN", "USD"] };
const esquemas: Record<string, object> = {
  cuentas: { campos: { nombre: { tipo: "texto", requerido: true }, clase: { tipo: "texto", requerido: true }, moneda: { ...moneda, requerido: true } } },
  categorias: { campos: { nombre: { tipo: "texto", requerido: true } } },
  movimientos: {
    campos: {
      fecha: { tipo: "fecha", requerido: true },
      cuenta: { tipo: "relacion", coleccion: "cuentas", requerido: true },
      categoria: { tipo: "relacion", coleccion: "categorias" },
      importe: { tipo: "dinero", requerido: true, moneda_en: "moneda" },
      moneda: { ...moneda, requerido: true },
      concepto: { tipo: "texto", requerido: true },
      clase: { tipo: "texto", requerido: true },
      operacion: { tipo: "texto" },
      meses: { tipo: "entero" },
      tipo_cambio: { tipo: "numero" },
    },
  },
  cuotas: { campos: { cuenta: { tipo: "relacion", coleccion: "cuentas", requerido: true }, fecha: { tipo: "fecha", requerido: true }, monto: { tipo: "dinero", requerido: true, moneda_en: "moneda" }, moneda: { ...moneda, requerido: true }, operacion: { tipo: "texto" } } },
  metas: { campos: { nombre: { tipo: "texto", requerido: true }, moneda: { ...moneda, requerido: true } } },
  aportes: { campos: { meta: { tipo: "relacion", coleccion: "metas", requerido: true }, fecha: { tipo: "fecha", requerido: true }, monto: { tipo: "dinero", requerido: true, moneda_en: "moneda" }, moneda: { ...moneda, requerido: true } } },
};

const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
/** Espera un rechazo sin perder la transacción: lo que falla se deshace con un punto de guardado. */
async function niega(tx: Tx, fn: () => Promise<unknown>, esperado: (e: unknown) => boolean) {
  await tx.query("savepoint niega");
  await assert.rejects(fn, esperado);
  await tx.query("rollback to savepoint niega");
}
const comoAna = <T>(fn: (tx: Tx) => Promise<T>) => withActor(pool, ana, fn);

const crear = (tx: Tx, coleccion: string, data: object, extra: object = {}) =>
  applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "prueba", unit: "centavos", ...extra });
const cuenta = async (tx: Tx, nombre: string, clase = "corriente", mon = "MXN", donde = col) => (await crear(tx, donde.cuentas!, { nombre, clase, moneda: mon })).recordId;
const mov = (tx: Tx, c: string, importe: number, clase: string, extra: Record<string, unknown> = {}, opts: object = {}) =>
  crear(tx, col.movimientos!, { fecha: "2026-12-01", cuenta: c, importe, moneda: "MXN", concepto: "x", clase, ...extra }, opts);
const saldo = async (tx: Tx, c: string) => Number((await tx.query("select coalesce(sum((data->>'importe')::bigint), 0) as s from records where collection_id = $1 and not archived and data->>'cuenta' = $2", [col.movimientos, c])).rows[0].s);
const archivar = async (tx: Tx, id: string, coleccion = col.movimientos!) => {
  const v = (await tx.query("select version from records where id = $1", [id])).rows[0].version;
  return applyChange(tx, { collectionId: coleccion, recordId: id, change: { kind: "archive", version: v }, reason: "prueba" });
};
const cambiar = async (tx: Tx, id: string, patch: object, coleccion = col.movimientos!) => {
  const v = (await tx.query("select version from records where id = $1", [id])).rows[0].version;
  return applyChange(tx, { collectionId: coleccion, recordId: id, change: { kind: "update", patch: patch as Record<string, unknown>, version: v }, reason: "prueba", unit: "centavos" });
};

/** Un traspaso de dos lados con su lote, como lo escribiría el módulo. */
async function traspaso(tx: Tx, de: string, a: string, centavos: number, op = randomUUID()) {
  const l1 = await mov(tx, de, -centavos, "traspaso", { operacion: op }, { batch: op });
  const l2 = await mov(tx, a, centavos, "traspaso", { operacion: op }, { batch: op });
  return { op, lados: [l1.recordId, l2.recordId] as const };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  await comoAna(async (tx) => {
    ws = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    area = (await createArea(tx, { workspaceId: ws, name: "Finanzas", module: "finanzas", reason: "prueba" })).id;
    otra = (await createArea(tx, { workspaceId: ws, name: "Otra", module: "finanzas", reason: "prueba" })).id;
    for (const [areaId, donde] of [[area, col], [otra, colOtra]] as const) {
      for (const [key, schema] of Object.entries(esquemas)) donde[key] = (await createCollection(tx, { areaId, key, name: key, schema, reason: "prueba", ownerModule: "finanzas" })).id;
    }
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, ws, beto.userId]);
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("relacion: el registro apuntado existe, es de esa colección y de la misma área, y está vivo", async () => {
  await comoAna(async (tx) => {
    const c = await cuenta(tx, "Nómina");
    const delOtroLado = await cuenta(tx, "Ajena", "corriente", "MXN", colOtra);
    const cat = (await crear(tx, col.categorias!, { nombre: "Comida" })).recordId;
    await niega(tx, () => mov(tx, delOtroLado, -100, "gasto"), falla("invalido", /otra área/));
    await niega(tx, () => mov(tx, randomUUID(), -100, "gasto"), falla("invalido", /no existe/));
    await niega(tx, () => mov(tx, cat, -100, "gasto"), falla("invalido", /debe apuntar a un registro de «cuentas», no de «categorias»/));
    await mov(tx, c, -100, "gasto", { categoria: cat });
    // una categoría archivada no se puede usar en un alta nueva
    await archivar(tx, cat, col.categorias!);
    await niega(tx, () => mov(tx, c, -100, "gasto", { categoria: cat }), falla("invalido", /archivado/));
  });
});

test("1. importe entero distinto de cero y en la moneda de su cuenta", async () => {
  await comoAna(async (tx) => {
    const c = await cuenta(tx, "Pesos");
    await niega(tx, () => mov(tx, c, 0, "gasto"), falla("invalido", /distinto de cero/));
    await niega(tx, () => crear(tx, col.movimientos!, { fecha: "2026-12-01", cuenta: c, importe: -100, moneda: "USD", concepto: "x", clase: "gasto" }), falla("invalido", /moneda del registro debe ser la de su cuenta \(MXN\)/));
  });
});

test("2. clase y cuenta encajan: pago solo a tarjeta o préstamo, compra a meses solo en tarjeta", async () => {
  await comoAna(async (tx) => {
    const banco = await cuenta(tx, "Banco");
    const tarjeta = await cuenta(tx, "Azul", "credito");
    const op = randomUUID();
    await niega(tx, () => mov(tx, banco, 100, "pago_tarjeta", { operacion: op }), falla("invalido", /solo se abona a una tarjeta/));
    await niega(tx, () => mov(tx, banco, -1000, "compra_meses", { operacion: op, meses: 3 }), falla("invalido", /solo va en una tarjeta/));
    await mov(tx, banco, -100, "pago_tarjeta", { operacion: op });
    await mov(tx, tarjeta, 100, "pago_tarjeta", { operacion: op });
  });
});

test("3. la moneda de una cuenta con movimientos no cambia; una cuenta con saldo no se archiva", async () => {
  await comoAna(async (tx) => {
    const c = await cuenta(tx, "Con saldo");
    const vacia = await cuenta(tx, "Vacía");
    await cambiar(tx, vacia, { moneda: "USD" }, col.cuentas);
    await mov(tx, c, 5000, "saldo_inicial");
    await niega(tx, () => cambiar(tx, c, { moneda: "USD" }, col.cuentas), falla("invalido", /moneda de una cuenta con movimientos/));
    await niega(tx, () => archivar(tx, c, col.cuentas), falla("invalido", /saldo distinto de cero/));
    await mov(tx, c, -5000, "gasto");
    await archivar(tx, c, col.cuentas);
    // en una cuenta archivada ya no se escribe
    await niega(tx, () => mov(tx, c, 100, "ingreso"), falla("invalido", /archivado/));
  });
});

test("3b. archivar una cuenta y un alta a la vez: nadie se queda con un saldo en una cuenta archivada", async () => {
  const c = await comoAna((tx) => cuenta(tx, "Carrera"));
  await comoAna((tx) => mov(tx, c, 100, "saldo_inicial"));
  await comoAna((tx) => mov(tx, c, -100, "gasto"));
  const alta = withActor(pool, ana, async (tx) => {
    await mov(tx, c, 700, "ingreso");
    await new Promise((r) => setTimeout(r, 300));
  });
  await new Promise((r) => setTimeout(r, 100));
  const archivo = withActor(pool, ana, (tx) => archivar(tx, c, col.cuentas));
  const [a, b] = await Promise.allSettled([alta, archivo]);
  assert.equal(a.status, "fulfilled");
  // el archivado esperó al alta, vio el saldo y se negó
  assert.equal(b.status, "rejected");
  assert.match((b as PromiseRejectedResult).reason.message, /saldo distinto de cero/);
});

test("4. un traspaso o un pago llevan su operación, y una operación no cambia", async () => {
  await comoAna(async (tx) => {
    const a = await cuenta(tx, "A4");
    await niega(tx, () => mov(tx, a, -100, "traspaso"), falla("invalido", /lleva el id de su operación/));
    const { lados } = await traspaso(tx, a, await cuenta(tx, "B4"), 500);
    await niega(tx, () => cambiar(tx, lados[0], { operacion: randomUUID() }), falla("invalido", /no cambia de operación/));
    await niega(tx, () => cambiar(tx, lados[0], { clase: "gasto" }), falla("invalido", /no cambia de clase/));
  });
});

test("6. los lados de una operación suman cero, viven o se archivan juntos y se confirman juntos", async () => {
  const [a, b] = await comoAna(async (tx) => [await cuenta(tx, "A6"), await cuenta(tx, "B6")] as const);
  // un lado solo no confirma
  await assert.rejects(comoAna(async (tx) => { const op = randomUUID(); await mov(tx, a, -500, "traspaso", { operacion: op }); }), falla("invalido", /al menos dos movimientos/));
  // lados que no suman cero
  await assert.rejects(comoAna(async (tx) => { const op = randomUUID(); await mov(tx, a, -500, "traspaso", { operacion: op }); await mov(tx, b, 400, "traspaso", { operacion: op }); }), falla("invalido", /deben sumar cero y suman -100 centavos/));
  // bien hecho, y archivar un solo lado por la puerta genérica se rechaza sin mover nada
  const hecho = await comoAna((tx) => traspaso(tx, a, b, 1500));
  const antes = await comoAna(async (tx) => [await saldo(tx, a), await saldo(tx, b)]);
  assert.deepEqual(antes, [-1500, 1500]);
  await assert.rejects(comoAna((tx) => archivar(tx, hecho.lados[0])), falla("invalido", /deshacer_operacion/));
  // cambiar un solo lado a otro monto también
  await assert.rejects(comoAna((tx) => cambiar(tx, hecho.lados[0], { importe: -140000 })), falla("invalido", /sumar cero/));
  assert.deepEqual(await comoAna(async (tx) => [await saldo(tx, a), await saldo(tx, b)]), antes);
  // el lote deshace los dos lados juntos
  assert.equal(await comoAna((tx) => undoBatch(tx, hecho.op, "mal capturado")), 2);
  assert.deepEqual(await comoAna(async (tx) => [await saldo(tx, a), await saldo(tx, b)]), [0, 0]);
  // y un lado archivado se puede restaurar solo si el otro vuelve en la misma transacción
  await assert.rejects(comoAna(async (tx) => {
    const v = (await tx.query("select version from records where id = $1", [hecho.lados[0]])).rows[0].version;
    await applyChange(tx, { collectionId: col.movimientos!, recordId: hecho.lados[0], change: { kind: "restore", version: v }, reason: "prueba" });
  }), falla("invalido", /deshacer_operacion/));
});

test("6b. entre dos monedas: signos opuestos y el mismo tipo de cambio", async () => {
  const [pesos, dolares] = await comoAna(async (tx) => [await cuenta(tx, "Pesos6"), await cuenta(tx, "Dólares6", "ahorro", "USD")] as const);
  const lados = (tc: [number | null, number | null], signos: [number, number]) => comoAna(async (tx) => {
    const op = randomUUID();
    await mov(tx, pesos, signos[0] * -205000, "traspaso", { operacion: op, tipo_cambio: tc[0] });
    await crear(tx, col.movimientos!, { fecha: "2026-12-01", cuenta: dolares, importe: signos[1] * 10000, moneda: "USD", concepto: "x", clase: "traspaso", operacion: op, tipo_cambio: tc[1] });
  });
  await lados([20.5, 20.5], [1, 1]);
  await assert.rejects(lados([20.5, 20.6], [1, 1]), falla("invalido", /mismo tipo de cambio/));
  await assert.rejects(lados([null, null], [1, 1]), falla("invalido", /mismo tipo de cambio/));
  await assert.rejects(lados([20.5, 20.5], [1, -1]), falla("invalido", /signos opuestos/));
});

test("7. las cuotas de una compra a meses suman su total y viven con ella", async () => {
  const tarjeta = await comoAna((tx) => cuenta(tx, "Azul7", "credito"));
  const compra = (cuotas: number[], meses = 3, op = randomUUID()) => comoAna(async (tx) => {
    await mov(tx, tarjeta, -100000, "compra_meses", { operacion: op, meses }, { batch: op });
    for (const [i, monto] of cuotas.entries()) await crear(tx, col.cuotas!, { cuenta: tarjeta, fecha: `2027-0${i + 1}-25`, monto, moneda: "MXN", operacion: op }, { batch: op });
    return op;
  });
  await assert.rejects(compra([33334, 33333]), falla("invalido", /cuotas deben sumar el total|compra es a 3 meses/));
  await assert.rejects(compra([33334, 33333, 33332]), falla("invalido", /deben sumar el total de la compra \(99999 contra 100000/));
  const op = await compra([33334, 33333, 33333]);
  await assert.rejects(comoAna(async (tx) => {
    const id = (await tx.query("select id from records where collection_id = $1 and data->>'operacion' = $2 limit 1", [col.cuotas, op])).rows[0].id;
    await archivar(tx, id, col.cuotas!);
  }), falla("invalido", /deshacer_operacion/));
  assert.equal(await comoAna((tx) => undoBatch(tx, op, "mal capturada")), 4);
  assert.equal(await comoAna((tx) => saldo(tx, tarjeta)), 0);
});

test("8. lo aportado a una meta no queda negativo, ni con dos retiros a la vez", async () => {
  const meta = await comoAna(async (tx) => (await crear(tx, col.metas!, { nombre: "Viaje", moneda: "MXN" })).recordId);
  const aporte = (monto: number) => withActor(pool, ana, (tx) => crear(tx, col.aportes!, { meta, fecha: "2026-12-01", monto, moneda: "MXN" }));
  await assert.rejects(aporte(-100), falla("invalido", /negativo/));
  await aporte(50000);
  await assert.rejects(aporte(-50001), falla("invalido", /negativo/));
  // dos retiros de 300 sobre 500: solo uno confirma
  const resultados = await Promise.allSettled([withActor(pool, ana, async (tx) => { await crear(tx, col.aportes!, { meta, fecha: "2026-12-02", monto: -30000, moneda: "MXN" }); await new Promise((r) => setTimeout(r, 200)); }), withActor(pool, ana, async (tx) => { await crear(tx, col.aportes!, { meta, fecha: "2026-12-02", monto: -30000, moneda: "MXN" }); await new Promise((r) => setTimeout(r, 200)); })]);
  assert.deepEqual(resultados.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  const total = (await comoAna((tx) => tx.query("select sum((data->>'monto')::bigint) as s from records where collection_id = $1 and not archived and data->>'meta' = $2", [col.aportes, meta]))).rows[0].s;
  assert.equal(Number(total), 20000);
});

test("dos transacciones a la vez sobre la misma cuenta confirman las dos", async () => {
  const c = await comoAna(async (tx) => { const id = await cuenta(tx, "Casa"); await mov(tx, id, 300000, "saldo_inicial"); return id; });
  let cruzadas = 0;
  const escribir = (actor: Actor, importe: number) => withActor(pool, actor, async (tx) => {
    await mov(tx, c, importe, "gasto");
    cruzadas++;
    // las dos esperan a que la otra ya haya escrito antes de confirmar
    while (cruzadas < 2) await new Promise((r) => setTimeout(r, 20));
  });
  const [x, y] = await Promise.allSettled([escribir(ana, -45000), escribir(beto, -30000)]);
  assert.equal(x.status, "fulfilled");
  assert.equal(y.status, "fulfilled");
  assert.equal(await comoAna((tx) => saldo(tx, c)), 225000);
  const autores = (await comoAna((tx) => tx.query("select actor_user_id from ledger where target_type = 'record' and after->'data'->>'cuenta' = $1 and action = 'create' order by id", [c]))).rows.map((r) => r.actor_user_id);
  assert.deepEqual(new Set(autores), new Set([ana.userId, beto.userId]));
});

test("una colección de un módulo no se archiva, no cambia de clave y conserva sus campos", async () => {
  await comoAna(async (tx) => {
    const v = (await tx.query("select version from collections where id = $1", [col.cuentas])).rows[0].version;
    await niega(tx, () => updateCollection(tx, { collectionId: col.cuentas!, version: v, reason: "x", schema: { campos: { nombre: { tipo: "texto" }, clase: { tipo: "texto" }, moneda: { tipo: "texto" } } } }), falla("invalido", /es de un módulo/));
    await niega(tx, () => tx.query("update collections set archived = true where id = $1", [col.cuentas]), (e) => /no se archiva/.test((e as Error).message));
    const actual = (await tx.query("select schema from collections where id = $1", [col.cuentas])).rows[0].schema;
    const mas = { campos: { ...actual.campos, nota: { tipo: "texto" } }, orden: [...Object.keys(actual.campos), "nota"] };
    await updateCollection(tx, { collectionId: col.cuentas!, version: v, reason: "añadir un campo", schema: mas });
  });
});

test("imported_ledger: lo ve quien lee el área, lo escribe solo quien administra y sin llave; nadie lo edita", async () => {
  const fila = (a: string): [string, string[]] => ["insert into imported_ledger (workspace_id, area_id, source, source_id, at, actor_label, target_type, action, reason) values ($1, $2, 'yo', $3, now(), 'yo · llave', 'record', 'create', 'importado')", [ws, a, randomUUID()]];
  await comoAna((tx) => tx.query(...fila(area)));
  // quien solo es miembro con «datos» no escribe
  await assert.rejects(withActor(pool, beto, (tx) => tx.query(...fila(area))), /row-level security/);
  // pero sí lee
  assert.equal((await withActor(pool, beto, (tx) => tx.query("select 1 from imported_ledger"))).rowCount, 1);
  // un ajeno no ve nada
  assert.equal((await withActor(pool, caro, (tx) => tx.query("select 1 from imported_ledger"))).rowCount, 0);
  // ni siquiera el dueño con una llave
  const k = await comoAna(async (tx) => {
    const key = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'k', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [key, area, ws]);
    return key as string;
  });
  await assert.rejects(withActor(pool, { ...ana, keyId: k }, (tx) => tx.query(...fila(area))), /row-level security/);
  await assert.rejects(comoAna((tx) => tx.query("update imported_ledger set reason = 'x'")), /permission denied/);
  await assert.rejects(comoAna((tx) => tx.query("delete from imported_ledger")), /permission denied/);
});

test("aislamiento: otra cuenta no ve ni altera el dinero ajeno", async () => {
  const c = await comoAna(async (tx) => { const id = await cuenta(tx, "Privada"); await mov(tx, id, 99900, "saldo_inicial"); return id; });
  assert.equal((await withActor(pool, caro, (tx) => tx.query("select 1 from records where collection_id = $1", [col.movimientos]))).rowCount, 0);
  await assert.rejects(withActor(pool, caro, (tx) => mov(tx, c, -1, "gasto")), falla("no_existe"));
  const id = (await comoAna((tx) => tx.query("select id, version from records where collection_id = $1 and data->>'cuenta' = $2", [col.movimientos, c]))).rows[0];
  await assert.rejects(withActor(pool, caro, (tx) => applyChange(tx, { collectionId: col.movimientos!, recordId: id.id, change: { kind: "archive", version: id.version }, reason: "x" })), falla("no_existe"));
  assert.equal(await comoAna((tx) => saldo(tx, c)), 99900);
});

test("deshacer un cambio de un lote conserva el orden: del más nuevo al más viejo", async () => {
  await comoAna(async (tx) => {
    const c = await cuenta(tx, "Lote");
    const lote = randomUUID();
    const gasto = await mov(tx, c, -100, "gasto", {}, { batch: lote });
    const otro = await mov(tx, c, 500, "ingreso");
    await cambiar(tx, otro.recordId, { concepto: "editado" }).then(async () => {
      const v = (await tx.query("select version from records where id = $1", [otro.recordId])).rows[0].version;
      await applyChange(tx, { collectionId: col.movimientos!, recordId: otro.recordId, change: { kind: "update", patch: { concepto: "y" }, version: v }, reason: "r", unit: "centavos", batch: lote });
    });
    assert.equal(await undoBatch(tx, lote, "deshago el lote"), 2);
    assert.equal((await tx.query("select data->>'concepto' as c from records where id = $1", [otro.recordId])).rows[0].c, "editado");
    assert.equal((await tx.query("select archived from records where id = $1", [gasto.recordId])).rows[0].archived, true);
    await assert.rejects(undoBatch(tx, lote, "otra vez"), falla("conflicto"));
  });
});
