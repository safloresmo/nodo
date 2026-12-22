import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// «Movimientos»: cada filtro, combinados, acentos, monedas, la suma contra el resumen y la página estable. Datos redondos e inventados.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let lector: Actor;
let area = "";
let cols: Record<string, string> = {};
const HOY = "2026-11-30";

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const buscar = (extra: object = {}) => correr(ana, "finanzas.movimientos", { area, hoy: HOY, ...extra });
const conceptos = (r: any) => r.movimientos.map((m: any) => m.concepto);
const crear = (coleccion: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
const mov = (cuenta: string, fecha: string, pesos: number, concepto: string, extra: object = {}) =>
  crear(cols.movimientos!, { fecha, cuenta, importe: Math.round(pesos * 100), moneda: "MXN", concepto, clase: pesos < 0 ? "gasto" : "ingreso", ...extra });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "finanzas.crear_finanzas", { espacio: ws, motivo: "preparo la prueba" });
  area = hecha.area;
  cols = hecha.colecciones;
  const nomina = (await crear(cols.cuentas!, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).recordId;
  const dolares = (await crear(cols.cuentas!, { nombre: "Dólares", clase: "corriente", moneda: "USD" })).recordId;
  await crear(cols.cuentas!, { nombre: "Ahorro", clase: "ahorro", moneda: "MXN" });
  const azul = (await crear(cols.cuentas!, { nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25 })).recordId;
  const comida = (await crear(cols.categorias!, { nombre: "Comida" })).recordId;
  const salud = (await crear(cols.categorias!, { nombre: "Salud" })).recordId;
  await mov(nomina, "2026-11-01", 5000, "Sueldo");
  await mov(nomina, "2026-11-03", -400, "Café con leche", { categoria: comida, nota: "Reunión de trabajo" });
  await mov(nomina, "2026-11-05", -1200, "Súper", { categoria: comida });
  await mov(nomina, "2026-11-05", -300, "Farmacia", { categoria: salud });
  await mov(nomina, "2026-11-10", -100, "Propina");
  await mov(nomina, "2026-11-12", 200, "Devolución", { clase: "reembolso", categoria: comida });
  await mov(nomina, "2026-11-15", 700, "Mamá", { procedencia: "apoyo familiar" });
  await correr(ana, "finanzas.registrar_traspaso", { area, de: "Nómina", a: "Ahorro", monto: "2000.00", fecha: "2026-11-20", motivo: "preparo la prueba" });
  await correr(ana, "finanzas.pagar_tarjeta", { area, de: "Nómina", tarjeta: "Azul", monto: "1000.00", fecha: "2026-11-21", motivo: "preparo la prueba" });
  await mov(azul, "2026-11-25", -500, "Compra a meses", { clase: "compra_meses", meses: 3 });
  await mov(nomina, "2026-10-28", -800, "Gasto de octubre", { categoria: comida });
  await mov(dolares, "2026-11-08", -50, "Suscripción", { moneda: "USD" });
  await mov(dolares, "2026-11-09", 100, "Pago freelance", { moneda: "USD" });
  await mov(nomina, "2026-12-15", -900, "Viaje futuro");
  const k = (await withActor(pool, ana, (tx) => tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()]))).rows[0].id;
  await withActor(pool, ana, (tx) => tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, ws]));
  lector = { userId: ana.userId, keyId: k as string };
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("sin filtros: todo, del más nuevo al más viejo, con totales por moneda", async () => {
  const r = await buscar();
  assert.equal(r.total, 16);
  assert.equal(r.movimientos[0].concepto, "Viaje futuro");
  assert.equal(r.movimientos.at(-1).concepto, "Gasto de octubre");
  const m = r.movimientos.find((x: any) => x.concepto === "Café con leche");
  assert.equal(m.importe, "-400.00");
  assert.equal(m.categoria_nombre, "Comida");
  assert.equal(m.cuenta_nombre, "Nómina");
  assert.equal(m.foto, false);
  assert.equal(m.en_operacion, false);
  assert.equal(r.movimientos.find((x: any) => x.concepto === "Traspaso de Nómina").en_operacion, true);
  // lo de fecha futura se muestra pero aún no suma
  assert.deepEqual(r.totales.MXN, { gasto: "3100.00", ingreso: "5000.00" });
  assert.deepEqual(r.totales.USD, { gasto: "50.00", ingreso: "100.00" });
});

test("la suma de un mes completo coincide con el gasto y el ingreso del mes del resumen", async () => {
  const resumen = await correr(ana, "finanzas.resumen", { area, campos: ["por_moneda"], hoy: HOY });
  const r = await buscar({ desde: "2026-11-01", hasta: "2026-11-30" });
  for (const moneda of ["MXN", "USD"]) {
    assert.equal(r.totales[moneda].gasto, resumen.por_moneda[moneda].gasto_mes, `gasto ${moneda}`);
    assert.equal(r.totales[moneda].ingreso, resumen.por_moneda[moneda].ingreso_mes, `ingreso ${moneda}`);
  }
  // traspasos y pagos no suman, el reembolso resta del gasto y el apoyo familiar no es ingreso
  assert.equal(r.totales.MXN.gasto, "2300.00");
  assert.equal(r.totales.MXN.ingreso, "5000.00");
});

test("cada filtro por separado", async () => {
  assert.deepEqual(conceptos(await buscar({ cuenta: "dolares" })).sort(), ["Pago freelance", "Suscripción"]);
  assert.equal((await buscar({ cuenta: "Nómina", categoria: "comida" })).total, 4);
  assert.deepEqual(conceptos(await buscar({ categoria: "Salud" })), ["Farmacia"]);
  assert.deepEqual(conceptos(await buscar({ categoria: "sin categoría", cuenta: "Nómina", desde: "2026-11-08", hasta: "2026-11-14" })), ["Propina"]);
  assert.deepEqual(conceptos(await buscar({ clase: "traspasos" })).sort(), ["Pago de tarjeta a Azul", "Pago de tarjeta de Nómina", "Traspaso a Ahorro", "Traspaso de Nómina"]);
  assert.equal((await buscar({ clase: "ingreso" })).total, 3);
  assert.equal((await buscar({ clase: "gasto", cuenta: "Nómina" })).total, 7);
  assert.deepEqual(conceptos(await buscar({ desde: "2026-11-25", hasta: "2026-11-25" })), ["Compra a meses"]);
  assert.deepEqual(conceptos(await buscar({ minimo: 1200, maximo: 2000 })).sort(), ["Súper", "Traspaso a Ahorro", "Traspaso de Nómina"]);
  assert.deepEqual(conceptos(await buscar({ minimo: "$5,000.00" })), ["Sueldo"]);
});

test("el texto busca en concepto, nota, categoría y cuenta, sin acentos ni mayúsculas, con todas las palabras", async () => {
  assert.deepEqual(conceptos(await buscar({ texto: "CAFE" })), ["Café con leche"]);
  assert.deepEqual(conceptos(await buscar({ texto: "reunion trabajo" })), ["Café con leche"]);
  assert.equal((await buscar({ texto: "comida" })).total, 4);
  assert.equal((await buscar({ texto: "dolares" })).total, 2);
  assert.equal((await buscar({ texto: "super farmacia" })).total, 0);
  assert.equal((await buscar({ texto: "%" })).total, 0);
});

test("filtros combinados y un resultado vacío con total y sumas en cero", async () => {
  const r = await buscar({ texto: "comida", clase: "gasto", desde: "2026-11-01", hasta: "2026-11-30", minimo: 300 });
  assert.deepEqual(conceptos(r).sort(), ["Café con leche", "Súper"]);
  assert.deepEqual(r.totales.MXN, { gasto: "1600.00", ingreso: "0.00" });
  const vacio = await buscar({ texto: "inexistente" });
  assert.equal(vacio.total, 0);
  assert.deepEqual(vacio.totales, {});
});

test("límites y entradas inválidas", async () => {
  assert.equal((await buscar()).movimientos.length, 16);
  await assert.rejects(buscar({ limite: 201 }));
  await assert.rejects(buscar({ minimo: "mucho" }), (e) => e instanceof DomainError && e.code === "invalido");
  await assert.rejects(buscar({ cuenta: "Fantasma" }), (e) => e instanceof DomainError && e.code === "no_existe");
  await assert.rejects(buscar({ desde: "ayer" }));
});

test("una llave de lectura lee; quien no tiene el área no ve nada", async () => {
  const r = await correr(lector, "finanzas.movimientos", { area, hoy: HOY, texto: "sueldo" });
  assert.equal(r.total, 1);
  await assert.rejects(correr(caro, "finanzas.movimientos", { area, hoy: HOY }), (e) => e instanceof DomainError && (e.code === "sin_permiso" || e.code === "no_existe"));
});

test("la página no repite ni salta, y sigue estable si se anota algo entre una y otra", async () => {
  const todo = conceptos(await buscar({ limite: 200 }));
  const vistos: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await buscar({ limite: 4, ...(cursor ? { cursor } : {}) });
    vistos.push(...conceptos(r));
    if (i === 0) await mov((await withActor(pool, ana, (tx) => tx.query("select id from records where data->>'nombre' = 'Nómina'"))).rows[0].id, "2026-12-30", -10, "Nuevo");
    cursor = r.siguiente ?? undefined;
    if (!cursor) break;
  }
  const sin = vistos.filter((c) => c !== "Nuevo");
  assert.deepEqual(sin, todo);
  assert.equal(new Set(sin).size, sin.length);
});
