import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// La forma exacta que deja la importación de «yo» en un área de Casa, con datos inventados: el monto de los gastos con su
// moneda fija (sin campo «moneda»), quehaceres con «cada» obligatorio y tableros de «yo» que muestran y agrupan por «pago».

const registro = createRegistry([...acciones, ...accionesCasa]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let area = "";
let tablero = "";
const correr = (id: string, entrada: unknown) => runAction(pool, registro, ana, id, entrada) as Promise<any>;
const sql = async (texto: string, params: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  const espacio = (await correr("nucleo.listar_espacios", {})).espacios[0].espacio;
  area = (await correr("nucleo.crear_area", { espacio, nombre: "Casa", modulo: "casa", motivo: "importado de yo" })).area;
  const T = { tipo: "texto" };
  const col = async (clave: string, campos: object) => (await correr("nucleo.crear_coleccion", { area, clave, nombre: clave, campos, motivo: "importado de yo" })).coleccion as string;
  const m = await col("miembros", { nombre: { ...T, requerido: true }, parte: { tipo: "numero", minimo: 0, requerido: true } });
  const g = await col("gastos", { concepto: { ...T, requerido: true }, monto: { tipo: "dinero", moneda: "MXN", minimo: 1, requerido: true }, pago: { ...T, requerido: true }, fecha: { tipo: "fecha", requerido: true }, entre: { tipo: "lista" }, con: T });
  const q = await col("quehaceres", { tarea: { ...T, requerido: true }, cada: { tipo: "entero", minimo: 1, requerido: true }, ultima: { tipo: "fecha" }, hecho_por: T, personas: { tipo: "lista" } });
  await correr("nucleo.crear_registro", { coleccion: m, datos: { nombre: "Ana", parte: 1 }, motivo: "importado de yo" });
  await correr("nucleo.crear_registro", { coleccion: g, datos: { concepto: "Luz", monto: 50000, pago: "Ana", fecha: "2026-11-02" }, unidad: "centavos", motivo: "importado de yo" });
  await correr("nucleo.crear_registro", { coleccion: q, datos: { tarea: "Barrer", cada: 3, ultima: "2026-11-01", hecho_por: "Ana", personas: ["Ana"] }, motivo: "importado de yo" });
  const bloques = [
    { id: "lista", tipo: "lista", ancho: 6, opciones: { coleccion: g, campos: ["concepto", "pago", "monto"], limite: 5 } },
    { id: "barras", tipo: "barras", ancho: 6, opciones: { coleccion: g, agrupar_por: { campo: "pago" }, operacion: "suma", campo_valor: "monto" } },
  ];
  tablero = (await correr("nucleo.crear_tablero", { area, nombre: "Gastos", definicion: { bloques }, motivo: "importado de yo" })).tablero;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

let lote = "";
let antes: any[] = [];
let tableroAntes: any;

test("se convierte: el monto pasa a decir su moneda, «cada» deja de ser obligatorio y el tablero de «yo» sigue abriendo", async () => {
  antes = await sql("select id, data, archived from records where area_id = $1 order by id", [area]);
  tableroAntes = (await sql("select definition from dashboards where id = $1", [tablero]))[0].definition;
  const r = await correr("casa.convertir_area", { area, motivo: "paso al módulo" });
  lote = r.lote;
  assert.deepEqual(r.colecciones.aflojados, [{ coleccion: "quehaceres", campos: ["cada"] }, { coleccion: "miembros", campos: ["parte", "nombre"] }]);
  assert.deepEqual(r.tableros.ajustados, [{ tablero: "Gastos", columnas_quitadas: 1, bloques_quitados: 1, oculto: false }]);
  const [gastos] = await sql("select schema from collections where area_id = $1 and key = 'gastos'", [area]);
  assert.equal(gastos.schema.campos.monto.moneda, undefined);
  assert.equal(gastos.schema.campos.monto.moneda_en, "moneda");
  const [luz] = await sql("select data from records where area_id = $1 and data->>'concepto' = 'Luz'", [area]);
  assert.deepEqual([luz.data.moneda, luz.data.pago], ["MXN", ana.userId]);
  const visto = await correr("nucleo.ver_tablero", { tablero });
  assert.deepEqual(Object.values(visto.datos).map((d: any) => d.estado), ["ok"]);
  assert.equal((await correr("casa.resumen_casa", { area, campos: ["saldos"] })).saldos.cuadra, true);
  assert.equal((await correr("casa.definir_quehacer", { area, tarea: "Trapear", cada_dias: 7, motivo: "nuevo", prueba: true })).creado, true);
});

test("deshacerla deja los registros y el tablero de «yo» como estaban", async () => {
  await correr("casa.deshacer_conversion", { area, lote, motivo: "me arrepentí" });
  const ahora = await sql("select id, data, archived from records where area_id = $1 and id = any($2::uuid[]) order by id", [area, antes.map((a) => a.id)]);
  assert.deepEqual(ahora, antes);
  assert.deepEqual((await sql("select definition from dashboards where id = $1", [tablero]))[0].definition, tableroAntes);
});
