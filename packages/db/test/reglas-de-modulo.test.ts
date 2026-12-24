import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import type pg from "pg";
import { type Actor, type Tx, applyChange, createArea, createCollection, createPool, undo, undoBatch, withActor } from "../src/index.ts";
import { type Base, startDatabase } from "./base.ts";

// Las reglas de un módulo sobre sus colecciones valen por cualquier vía (0016), el dinero no se descuadra por un cambio
// de meta u operación, y una huella solo cuenta mientras su registro está vivo.

let base: Base;
let pool: pg.Pool;
const ana: Actor = { userId: randomUUID() };
let agente: Actor;
let area = "";
const col: Record<string, string> = {};

const moneda = { tipo: "texto", opciones: ["MXN", "USD"] };
const esquemas: Record<string, object> = {
  cuentas: { campos: { nombre: { tipo: "texto", requerido: true }, clase: { tipo: "texto", requerido: true }, moneda: { ...moneda, requerido: true } } },
  movimientos: {
    campos: {
      fecha: { tipo: "fecha", requerido: true },
      cuenta: { tipo: "relacion", coleccion: "cuentas", requerido: true },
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
const SOLO_MODULO = new Set(["movimientos", "cuotas"]);

const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const comoAna = <T>(fn: (tx: Tx) => Promise<T>) => withActor(pool, ana, fn);
/** Como lo haría una acción del módulo: con su nombre en la transacción. */
const comoModulo = <T>(actor: Actor, fn: (tx: Tx) => Promise<T>) => withActor(pool, actor, async (tx) => { await tx.query("select set_config('nodo.module', 'finanzas', true)"); return fn(tx); });
const crear = (tx: Tx, coleccion: string, data: object, extra: object = {}) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "prueba", unit: "centavos", ...extra });
const version = async (tx: Tx, id: string) => (await tx.query("select version from records where id = $1", [id])).rows[0].version as number;
const cambiar = async (tx: Tx, coleccion: string, id: string, patch: object) => applyChange(tx, { collectionId: coleccion, recordId: id, change: { kind: "update", patch: patch as Record<string, unknown>, version: await version(tx, id) }, reason: "prueba", unit: "centavos" });
const archivar = async (tx: Tx, coleccion: string, id: string) => applyChange(tx, { collectionId: coleccion, recordId: id, change: { kind: "archive", version: await version(tx, id) }, reason: "prueba" });
const restaurar = async (tx: Tx, coleccion: string, id: string) => applyChange(tx, { collectionId: coleccion, recordId: id, change: { kind: "restore", version: await version(tx, id) }, reason: "prueba" });
const cuenta = async (nombre: string, mon = "MXN", clase = "corriente") => (await comoAna((tx) => crear(tx, col.cuentas!, { nombre, clase, moneda: mon }))).recordId;
const mov = (tx: Tx, c: string, importe: number, clase: string, extra: Record<string, unknown> = {}, opts: object = {}) =>
  crear(tx, col.movimientos!, { fecha: "2026-12-01", cuenta: c, importe, moneda: "MXN", concepto: "x", clase, ...extra }, opts);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  const ws = await comoAna(async (tx) => (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws as string);
  await comoAna(async (tx) => {
    area = (await createArea(tx, { workspaceId: ws, name: "Finanzas", module: "finanzas", reason: "prueba" })).id;
    for (const [key, schema] of Object.entries(esquemas)) col[key] = (await createCollection(tx, { areaId: area, key, name: key, schema, reason: "prueba", ownerModule: "finanzas", moduleWritesOnly: SOLO_MODULO.has(key) })).id;
  });
  agente = await comoAna(async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [k, area, ws]);
    return { userId: ana.userId, keyId: k as string };
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("M1. con llave, una colección «solo módulo» no se escribe por la vía genérica: crear, cambiar, archivar, restaurar ni deshacer", async () => {
  const c = await cuenta("Nómina");
  const hecho = await comoAna((tx) => mov(tx, c, -100, "gasto"));
  const renglon = (await comoAna((tx) => tx.query("select id from ledger where target_id = $1", [hecho.recordId]))).rows[0].id;
  const comoAgente = <T>(fn: (tx: Tx) => Promise<T>) => withActor(pool, agente, fn);

  await assert.rejects(comoAgente((tx) => mov(tx, c, -9000000, "gasto")), falla("sin_permiso", /solo el módulo «finanzas»/));
  await assert.rejects(comoAgente((tx) => mov(tx, c, 100, "ingreso")), falla("sin_permiso"));
  await assert.rejects(comoAgente((tx) => cambiar(tx, col.movimientos!, hecho.recordId, { importe: -1 })), falla("sin_permiso"));
  await assert.rejects(comoAgente((tx) => archivar(tx, col.movimientos!, hecho.recordId)), falla("sin_permiso"));
  await assert.rejects(comoAgente((tx) => undo(tx, renglon, "x")), falla("sin_permiso"));
  // sin pasar por la puerta del núcleo: el disparador de la base también lo niega
  await assert.rejects(
    comoAgente((tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data) select workspace_id, id, $1, jsonb_build_object('fecha', '2026-12-01', 'cuenta', $3::text, 'importe', -100, 'moneda', 'MXN', 'concepto', 'x', 'clase', 'gasto') from areas where id = $2", [col.movimientos, area, c])),
    falla("sin_permiso", /solo la escriben/),
  );

  // la persona con sesión sigue editando sus registros
  await comoAna((tx) => cambiar(tx, col.movimientos!, hecho.recordId, { concepto: "corregido" }));
  // y la acción de un módulo, también con llave, pero solo el módulo dueño
  const porModulo = await comoModulo(agente, (tx) => mov(tx, c, -250, "gasto"));
  assert.ok(porModulo.recordId);
  await assert.rejects(withActor(pool, agente, async (tx) => { await tx.query("select set_config('nodo.module', 'nucleo', true)"); return mov(tx, c, -1, "gasto"); }), falla("sin_permiso"));
  // lo que no es de un módulo, o no se declaró «solo módulo», sigue abierto a la llave
  await comoAgente((tx) => crear(tx, col.metas!, { nombre: "Viaje", moneda: "MXN" }));
});

test("M1. con llave nunca se escribe un ajuste de saldo, ni siquiera desde el módulo", async () => {
  const c = await cuenta("Para ajustar");
  await assert.rejects(comoModulo(agente, (tx) => mov(tx, c, 500, "ajuste")), falla("sin_permiso", /solo una persona/));
  const ajuste = await comoAna((tx) => mov(tx, c, 500, "ajuste"));
  await assert.rejects(comoModulo(agente, (tx) => archivar(tx, col.movimientos!, ajuste.recordId)), falla("sin_permiso", /solo una persona/));
  await comoAna((tx) => archivar(tx, col.movimientos!, ajuste.recordId));
});

test("M1. la declaración «solo módulo» no se quita ni cabe en una colección de una persona", async () => {
  // la aplicación ni siquiera puede escribir esa columna; la base lo niega también al administrador
  await assert.rejects(comoAna((tx) => tx.query("update collections set module_writes_only = false where id = $1", [col.movimientos])), /permission denied/);
  const admin = await base.admin();
  try {
    await assert.rejects(admin.query("update collections set module_writes_only = false where id = $1", [col.movimientos]), /sigue siendo solo de sus acciones/);
    await assert.rejects(admin.query("insert into collections (workspace_id, area_id, key, name, schema, module_writes_only) select workspace_id, id, 'propia', 'Propia', '{\"campos\":{}}', true from areas where id = $1", [area]), /collections_module_writes_only/);
  } finally {
    await admin.end();
  }
});

test("M2. la huella de un registro archivado queda libre; los importadores y la sincronización siguen contándola", async () => {
  const c = await cuenta("Huellas");
  const primero = await comoAna((tx) => mov(tx, c, -1000, "gasto", {}, { fingerprint: "mov|1" }));
  const otra = await comoAna((tx) => mov(tx, c, -1000, "gasto", {}, { fingerprint: "mov|1" }));
  assert.equal(otra.repeated, true, "viva: sigue siendo un repetido");
  assert.equal(otra.recordId, primero.recordId);

  await comoModulo(ana, (tx) => archivar(tx, col.movimientos!, primero.recordId));
  const contando = await comoAna((tx) => mov(tx, c, -1000, "gasto", {}, { fingerprint: "mov|1", archivedCounts: true }));
  assert.equal(contando.repeated, true, "con archivedCounts el archivado cuenta");
  assert.equal(contando.recordId, primero.recordId);
  const nuevo = await comoAna((tx) => mov(tx, c, -1000, "gasto", {}, { fingerprint: "mov|1" }));
  assert.equal(nuevo.repeated, false, "archivado: la misma huella escribe de nuevo");
  assert.notEqual(nuevo.recordId, primero.recordId);
  // restaurar el viejo sería un duplicado: la base lo rechaza como repetido
  await assert.rejects(comoAna((tx) => restaurar(tx, col.movimientos!, primero.recordId)), falla("repetido"));
});

test("M3. una meta no queda negativa por ningún cambio: crear, cambiar, mover, archivar, restaurar ni deshacer", async () => {
  const [a, b] = await comoAna(async (tx) => [(await crear(tx, col.metas!, { nombre: "A", moneda: "MXN" })).recordId, (await crear(tx, col.metas!, { nombre: "B", moneda: "MXN" })).recordId] as const);
  const aporte = (meta: string, monto: number) => comoAna((tx) => crear(tx, col.aportes!, { meta, fecha: "2026-12-01", monto, moneda: "MXN" }));
  const mas = await aporte(a, 10000);
  const menos = await aporte(a, -8000);
  // el aporte cambia de meta: A quedaría en -80
  await assert.rejects(comoAna((tx) => cambiar(tx, col.aportes!, mas.recordId, { meta: b })), falla("invalido", /no cambia de meta/));
  // archivar el aporte deja a A en negativo
  await assert.rejects(comoAna((tx) => archivar(tx, col.aportes!, mas.recordId)), falla("invalido", /negativo/));
  // bajar el aporte por debajo del retiro
  await assert.rejects(comoAna((tx) => cambiar(tx, col.aportes!, mas.recordId, { monto: 7000 })), falla("invalido", /negativo/));
  // deshacer el alta del aporte (que archiva) tampoco
  const renglon = (await comoAna((tx) => tx.query("select id from ledger where target_id = $1 and action = 'create'", [mas.recordId]))).rows[0].id;
  await assert.rejects(comoAna((tx) => undo(tx, renglon, "x")), falla("invalido", /negativo/));
  // archivar el retiro y luego el aporte sí cuadra; restaurar el retiro con el aporte archivado no
  await comoAna((tx) => archivar(tx, col.aportes!, menos.recordId));
  await comoAna((tx) => archivar(tx, col.aportes!, mas.recordId));
  await assert.rejects(comoAna((tx) => restaurar(tx, col.aportes!, menos.recordId)), falla("invalido", /negativo/));
  // la moneda de una meta con aportes no cambia
  await assert.rejects(comoAna((tx) => cambiar(tx, col.metas!, a, { moneda: "USD" })), falla("invalido", /moneda de una meta con aportes/));
});

test("B1. una cuota no sale de su compra a meses", async () => {
  const tarjeta = await cuenta("Azul", "MXN", "credito");
  const op = randomUUID();
  const cuotas = await comoAna(async (tx) => {
    await mov(tx, tarjeta, -90000, "compra_meses", { operacion: op, meses: 3 }, { batch: op });
    const ids: string[] = [];
    for (const i of [1, 2, 3]) ids.push((await crear(tx, col.cuotas!, { cuenta: tarjeta, fecha: `2027-0${i}-25`, monto: 30000, moneda: "MXN", operacion: op }, { batch: op })).recordId);
    return ids;
  });
  await assert.rejects(comoAna((tx) => cambiar(tx, col.cuotas!, cuotas[0]!, { operacion: null })), falla("invalido", /no cambia de operación/));
  await assert.rejects(comoAna((tx) => cambiar(tx, col.cuotas!, cuotas[0]!, { operacion: randomUUID() })), falla("invalido", /no cambia de operación/));
  assert.equal(await comoAna((tx) => undoBatch(tx, op, "mal capturada")), 4);
});

test("B3. entre dos monedas el tipo de cambio sale de los montos", async () => {
  const [pesos, dolares] = [await cuenta("Pesos"), await cuenta("Dólares", "USD", "ahorro")];
  const lados = (mxn: number, usd: number, tc: number, extra = false) => comoAna(async (tx) => {
    const op = randomUUID();
    await mov(tx, pesos, -mxn, "traspaso", { operacion: op, tipo_cambio: tc });
    await crear(tx, col.movimientos!, { fecha: "2026-12-01", cuenta: dolares, importe: usd, moneda: "USD", concepto: "x", clase: "traspaso", operacion: op, tipo_cambio: tc });
    if (extra) await mov(tx, pesos, mxn, "traspaso", { operacion: op, tipo_cambio: tc });
  });
  await lados(205000, 10000, 20.5);
  await lados(193750, 10000, 19.375);
  await assert.rejects(lados(205000, 10000, 1), falla("invalido", /tipo de cambio \(1\) no corresponde/));
  await assert.rejects(lados(205000, 10000, 21), falla("invalido", /no corresponde/));
  await assert.rejects(lados(205000, 10000, 20.5, true), falla("invalido", /exactamente dos lados/));
});

test("B10. un importe fuera de todo tope no entra", async () => {
  const c = await cuenta("Tope");
  await assert.rejects(comoAna((tx) => mov(tx, c, -20000000000000, "gasto")), falla("invalido", /tope/));
  await comoAna((tx) => mov(tx, c, -10000000000000, "gasto"));
});

test("la clase de una cuenta con pagos de tarjeta o compras a meses no cambia, y su moneda tampoco con cuotas", async () => {
  const [banco, tarjeta] = [await cuenta("Banco clase"), await cuenta("Tarjeta clase", "MXN", "credito")];
  const op = randomUUID();
  await comoAna(async (tx) => {
    await mov(tx, banco, -1000, "pago_tarjeta", { operacion: op }, { batch: op });
    await mov(tx, tarjeta, 1000, "pago_tarjeta", { operacion: op }, { batch: op });
  });
  await assert.rejects(comoAna((tx) => cambiar(tx, col.cuentas!, tarjeta, { clase: "ahorro" })), falla("invalido", /clase de una cuenta con pagos de tarjeta/));
  await comoAna((tx) => cambiar(tx, col.cuentas!, banco, { nombre: "Banco clase 2" }));
  const sola = await cuenta("Sin pagos");
  await comoAna((tx) => cambiar(tx, col.cuentas!, sola, { clase: "ahorro" }));
  // una cuenta con cuotas tampoco cambia de moneda
  const azul = await cuenta("Azul clase", "MXN", "credito");
  const compra = randomUUID();
  await comoAna(async (tx) => {
    await mov(tx, azul, -60000, "compra_meses", { operacion: compra, meses: 2 }, { batch: compra });
    for (const i of [1, 2]) await crear(tx, col.cuotas!, { cuenta: azul, fecha: `2027-0${i}-25`, monto: 30000, moneda: "MXN", operacion: compra }, { batch: compra });
  });
  await assert.rejects(comoAna((tx) => cambiar(tx, col.cuentas!, azul, { moneda: "USD" })), falla("invalido", /moneda de una cuenta con movimientos/));
});

test("0087. un campo con «opciones_propias» cambia solo su lista de opciones, aunque la colección sea de un módulo", async () => {
  const campo = (extra: object) => ({ campos: { lugar: { tipo: "texto", etiqueta: "Dónde", opciones: ["Súper", "Otro"], opciones_propias: true, ...extra }, fijo: { tipo: "texto", opciones: ["a", "b"] } } });
  const id = await comoAna(async (tx) => (await createCollection(tx, { areaId: area, key: "lugares_prueba", name: "Lugares", schema: campo({}), reason: "prueba", ownerModule: "casa" })).id);
  const poner = (schema: object) => comoAna((tx) => tx.query("update collections set schema = $2, version = version + 1 where id = $1", [id, JSON.stringify(schema)]));
  await poner(campo({ opciones: ["Súper", "Costco", "Otro"] }));
  await assert.rejects(poner(campo({ etiqueta: "Otra", opciones: ["Súper", "Costco"] })), /es de un módulo/);
  await assert.rejects(poner({ campos: { ...campo({}).campos, fijo: { tipo: "texto", opciones: ["a", "b", "c"] } } }), /«fijo» es de un módulo/);
  await assert.rejects(poner(campo({ opciones_propias: false })), /es de un módulo/);
});
