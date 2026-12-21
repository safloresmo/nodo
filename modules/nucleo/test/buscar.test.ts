import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let coleccion = "";

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const buscar = async (actor: Actor, texto: string, limite?: number) => (await correr(actor, "nucleo.buscar", { texto, limite })).resultados as { titulo: string; detalle: string; area_nombre: string }[];
const alta = (actor: Actor, col: string, datos: object) => correr(actor, "nucleo.crear_registro", { coleccion: col, datos, motivo: "prueba", unidad: "pesos" });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [actor, nombre] of [[ana, "ana"], [caro, "caro"]] as const) await tx.query("select app.register_user($1, $2, $2)", [actor.userId, nombre]);
  });
  const esquema = JSON.stringify({ campos: { concepto: { tipo: "texto", requerido: true }, monto: { tipo: "dinero", moneda: "MXN" } } });
  const crear = (actor: Actor, nombre: string) =>
    withActor(pool, actor, async (tx) => {
      const ws = (await tx.query("select app.create_workspace($1) as ws", [nombre])).rows[0].ws;
      const area = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', $2) returning id", [ws, nombre])).rows[0].id;
      return (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'movimientos', 'Movimientos', $3) returning id", [ws, area, esquema])).rows[0].id as string;
    });
  coleccion = await crear(ana, "Finanzas de Ana");
  const ajena = await crear(caro, "Secreto de Caro");
  await alta(ana, coleccion, { concepto: "Café con leche", monto: 45 });
  await alta(ana, coleccion, { concepto: "Descuento 50%", monto: 10 });
  await alta(ana, coleccion, { concepto: "Renta", monto: 9000 });
  await alta(caro, ajena, { concepto: "Café secreto", monto: 1 });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("encuentra por parte de palabra, sin acentos y sin mayúsculas, con su resumen", async () => {
  for (const texto of ["caf", "CAFE", "cafÉ con"]) {
    const r = await buscar(ana, texto);
    assert.equal(r.length, 1, texto);
    assert.equal(r[0]!.titulo, "Café con leche");
    assert.equal(r[0]!.detalle, "$45.00 MXN");
    assert.equal(r[0]!.area_nombre, "Finanzas de Ana");
  }
});

test("no devuelve registros de un área que quien busca no puede leer", async () => {
  assert.deepEqual((await buscar(ana, "secreto")).length, 0);
  assert.equal((await buscar(caro, "secreto")).length, 1);
  assert.equal((await buscar(caro, "renta")).length, 0);
});

test("no devuelve archivados", async () => {
  const r = await alta(ana, coleccion, { concepto: "Pizza vieja", monto: 5 });
  assert.equal((await buscar(ana, "pizza")).length, 1);
  await correr(ana, "nucleo.archivar_registro", { coleccion, registro: r.registro, version: r.version, motivo: "prueba" });
  assert.equal((await buscar(ana, "pizza")).length, 0);
});

test("% y _ en el texto no son comodines", async () => {
  assert.equal((await buscar(ana, "50%")).length, 1);
  assert.equal((await buscar(ana, "%%")).length, 0);
  assert.equal((await buscar(ana, "r_nta")).length, 0);
});

test("solo busca en los valores, no en los nombres de campo", async () => {
  assert.equal((await buscar(ana, "concepto")).length, 0);
});

test("respeta el límite", async () => {
  for (let i = 0; i < 4; i++) await alta(ana, coleccion, { concepto: `Taco ${i}`, monto: 1 });
  assert.equal((await buscar(ana, "taco", 3)).length, 3);
  assert.equal((await buscar(ana, "taco")).length, 4);
});

test("sin título usa el primer texto con valor y el detalle no trae ids", async () => {
  const esquema = JSON.stringify({ campos: { nombre: { tipo: "texto" }, concepto: { tipo: "texto" }, otro: { tipo: "relacion", coleccion: "movimientos" } } });
  const col = await withActor(pool, ana, async (tx) => {
    const { ws, area } = (await tx.query("select workspace_id as ws, id as area from areas where name = 'Finanzas de Ana'")).rows[0];
    return (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cargos', 'Cargos', $3) returning id", [ws, area, esquema])).rows[0].id as string;
  });
  const base = await alta(ana, coleccion, { concepto: "Base" });
  await alta(ana, col, { nombre: "", concepto: "Suscripción musical", otro: base.registro });
  const r = await buscar(ana, "suscripcion");
  assert.equal(r.length, 1);
  assert.equal(r[0]!.titulo, "Suscripción musical");
  assert.doesNotMatch(r[0]!.detalle, /[0-9a-f]{8}-[0-9a-f]{4}/);
});
