import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Un área de Casa como la deja la importación de «yo» (personas por nombre de texto, el reparto de cada gasto sin guardar),
// con datos inventados: al convertirla, los saldos son los de «yo» y todo se deshace.

const registro = createRegistry([...acciones, ...accionesCasa]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let area = "";
const HOY = "2026-12-15";
const ayer = new Date(Date.parse(`${HOY}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const col = async (clave: string, nombre: string, campos: object) => (await correr(ana, "nucleo.crear_coleccion", { area, clave, nombre, campos, motivo: "importado de yo" })).coleccion as string;
const reg = (coleccion: string, datos: object) => correr(ana, "nucleo.crear_registro", { coleccion, datos, unidad: "centavos", motivo: "importado de yo" });
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]);
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  area = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Casa", modulo: "casa", motivo: "importado de yo" })).area;
  const inv = await correr(ana, "nucleo.invitar_a_area", { usuario: "beto", area, nivel: "datos", motivo: "casa" });
  await correr(beto, "nucleo.responder_invitacion", { invitacion: inv.invitacion, respuesta: "aceptar" });
  const T = { tipo: "texto" };
  const m = await col("miembros", "Miembros", { nombre: { ...T, requerido: true }, mostrar: T });
  const g = await col("gastos", "Gastos", { concepto: { ...T, requerido: true }, monto: { tipo: "dinero", moneda_en: "moneda" }, moneda: T, pago: T, fecha: { tipo: "fecha" }, entre: { tipo: "lista" }, partes: { tipo: "lista" }, tipo: T, a: T });
  const q = await col("quehaceres", "Quehaceres", { tarea: { ...T, requerido: true }, cada: { tipo: "entero" }, ultima: { tipo: "fecha" }, hecho_por: T, personas: { tipo: "lista" }, pausada: { tipo: "booleano" } });
  await reg(m, { nombre: "ana", mostrar: "Ana" });
  await reg(m, { nombre: "beto", mostrar: "Beto" });
  await reg(g, { concepto: "Renta", monto: 90000, moneda: "MXN", pago: "ana", fecha: ayer });
  await reg(g, { concepto: "Gas", monto: 30000, moneda: "MXN", pago: "beto", fecha: ayer, partes: ["ana:2", "beto:1"] });
  await reg(g, { concepto: "Pago", monto: 10000, moneda: "MXN", pago: "beto", a: "ana", tipo: "pago", fecha: ayer });
  await reg(g, { concepto: "Agua", monto: 1000, moneda: "MXN", pago: "vecina", fecha: ayer });
  await reg(q, { tarea: "Lavar trastes", cada: 2, ultima: ayer, hecho_por: "ana", personas: ["ana", "beto"] });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

let lote = "";
let antes: any[] = [];

test("un nombre de «yo» que no es de nadie del área detiene la conversión sin cambiar nada, y dice cuál", async () => {
  antes = await sql("select id, data, archived, version from records where area_id = $1 order by id", [area]);
  const e = await correr(ana, "casa.convertir_area", { area, motivo: "paso al módulo" }).catch((x) => x);
  assert.ok(falla("invalido")(e));
  assert.deepEqual(e.detail.nombres_sin_persona, ["vecina"]);
  assert.deepEqual(await sql("select id, data, archived, version from records where area_id = $1 order by id", [area]), antes);
});

test("con el mapa de nombres, los saldos son los de «yo»: Beto le debe 145.00 a Ana, y todo cuadra", async () => {
  const r = await correr(ana, "casa.convertir_area", { area, personas: { vecina: "Beto" }, motivo: "paso al módulo" });
  lote = r.lote;
  // Renta 900 entre dos (4 partes con Gas) y Agua 10.00; el pago de Beto pasa a ser una liquidación y su gasto se archiva
  assert.deepEqual([r.desde_yo.gastos, r.desde_yo.partes, r.desde_yo.liquidaciones, r.desde_yo.quehaceres], [3, 6, 1, 1]);
  assert.deepEqual(r.desde_yo.omitidos, []);
  const res = await correr(ana, "casa.resumen_casa", { area, campos: ["saldos", "quehaceres"] });
  assert.equal(res.saldos.cuadra, true);
  // Renta: ana +450.00 de más; Gas: beto +200.00 de más; Pago: beto paga 100.00; Agua (vecina = Beto): +5.00 para beto
  assert.deepEqual(res.saldos.por_moneda.MXN.personas.map((p: any) => [p.nombre, p.saldo]), [["Ana", "145.00"], ["Beto", "-145.00"]]);
  assert.deepEqual(res.saldos.mios[0].lineas, ["Beto te debe $145.00"]);
  // el quehacer: lo hizo ana ayer, cada 2 días: toca pasado mañana... a beto
  const q = res.quehaceres.find((x: any) => x.tarea === "Lavar trastes");
  assert.deepEqual([q.nombre, q.cada_dias], ["Beto", 2]);
  // lo que no cambia: el historial y la autoría
  const despues = await sql("select id, created_by from records where area_id = $1", [area]);
  for (const a of antes) assert.equal(despues.find((x) => x.id === a.id)!.created_by, ana.userId);
});

test("deshacer la conversión de «yo» deja cada registro como llegó, y se puede volver a convertir", async () => {
  await correr(ana, "casa.deshacer_conversion", { area, lote, motivo: "me arrepentí" });
  const ahora = await sql("select id, data, archived from records where area_id = $1 and id = any($2::uuid[]) order by id", [area, antes.map((a) => a.id)]);
  assert.deepEqual(ahora.map((x) => [x.id, x.data, x.archived]), antes.map((x) => [x.id, x.data, x.archived]));
  const otra = await correr(ana, "casa.convertir_area", { area, personas: { vecina: "Beto" }, motivo: "ahora sí" });
  assert.deepEqual([otra.desde_yo.gastos, otra.desde_yo.liquidaciones], [3, 1]);
  assert.equal((await correr(ana, "casa.resumen_casa", { area, campos: ["saldos"] })).saldos.mios[0].frase, "Beto te debe $145.00");
});
