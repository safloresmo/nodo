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
const ana: Actor = { userId: randomUUID() }; // dueña
const beto: Actor = { userId: randomUUID() }; // solo ve el área de la casa
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const HOY = "2026-12-13";

let gastos: { coleccion: string; version: number };
let peso: { coleccion: string };
let tablero: { tablero: string; version: number };
let areaCasa: string;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [actor, nombre] of [[ana, "ana"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [actor.userId, nombre]);
  });
  const espacio = await withActor(pool, ana, async (tx) => {
    const ws: string = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    return ws;
  });
  areaCasa = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" })).area;
  const areaSalud = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Salud", motivo: "prueba" })).area;
  await withActor(pool, ana, (tx) => tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [areaCasa, espacio, beto.userId]));

  gastos = await correr(ana, "nucleo.crear_coleccion", {
    area: areaCasa,
    clave: "gastos",
    nombre: "Gastos",
    campos: { cosa: { tipo: "texto", etiqueta: "Cosa" }, monto: { tipo: "dinero", moneda: "MXN" }, fecha: { tipo: "fecha" }, nota: { tipo: "texto" } },
    motivo: "prueba",
  });
  peso = await correr(ana, "nucleo.crear_coleccion", { area: areaSalud, clave: "peso", nombre: "Peso", campos: { fecha: { tipo: "fecha" }, kilos: { tipo: "numero" } }, motivo: "prueba" });

  const alta = (coleccion: string, datos: object) => correr(ana, "nucleo.crear_registro", { coleccion, datos, unidad: "centavos", motivo: "prueba" });
  await alta(gastos.coleccion, { cosa: "pan", monto: 5000, fecha: "2026-12-01", nota: "a" });
  await alta(gastos.coleccion, { cosa: "luz", monto: 30000, fecha: "2026-12-13", nota: "b" });
  await alta(peso.coleccion, { fecha: "2026-12-07", kilos: 80 });
  await alta(peso.coleccion, { fecha: "2026-12-10", kilos: 79 });

  const bloques = [
    { id: "total", tipo: "cifra", opciones: { coleccion: gastos.coleccion, operacion: "suma", campo: "monto" } },
    { id: "hoy", tipo: "lista", opciones: { coleccion: gastos.coleccion, campos: ["cosa", "nota"], filtro: [{ campo: "fecha", op: "igual", valor: "hoy" }] } },
    { id: "kilos", tipo: "linea", opciones: { coleccion: peso.coleccion, campo_fecha: "fecha", campo_valor: "kilos", operacion: "ultimo", agrupar: "semana" } },
    { id: "kilos-ultimo", tipo: "cifra", opciones: { coleccion: peso.coleccion, operacion: "ultimo", campo: "kilos" } },
  ];
  tablero = await correr(ana, "nucleo.crear_tablero", { area: areaCasa, nombre: "Inicio", definicion: { bloques }, motivo: "prueba" });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

const ver = (actor: Actor) => correr(actor, "nucleo.ver_tablero", { tablero: tablero.tablero, hoy: HOY });

test("ver_tablero trae el cálculo de cada bloque, con la fecha de hoy fija", async () => {
  const { datos, definicion } = await ver(ana);
  assert.equal(definicion.bloques.length, 4);
  assert.deepEqual(datos.total, { estado: "ok", tipo: "cifra", valor: 35000, formato: "dinero", moneda: "MXN" });
  assert.equal(datos.hoy.estado, "ok");
  assert.equal(datos.hoy.total, 1);
  assert.deepEqual(datos.hoy.filas.map((f: any) => f.valores), [{ cosa: "luz", nota: "b" }]);
  assert.deepEqual(datos.kilos.puntos, [{ fecha: "2026-12-07", valor: 79 }]);
  assert.equal(datos["kilos-ultimo"].valor, 79);
  const otroDia = await correr(ana, "nucleo.ver_tablero", { tablero: tablero.tablero, hoy: "2026-12-01" });
  assert.equal(otroDia.datos.hoy.total, 1);
  assert.deepEqual(otroDia.datos.hoy.filas.map((f: any) => f.valores.cosa), ["pan"]);
});

test("sin «hoy» usa la fecha real y rechaza una fecha que no existe", async () => {
  const r = await correr(ana, "nucleo.ver_tablero", { tablero: tablero.tablero });
  assert.equal(r.datos.total.estado, "ok");
  await assert.rejects(correr(ana, "nucleo.ver_tablero", { tablero: tablero.tablero, hoy: "2026-02-30" }));
});

test("quien solo ve una de las áreas recibe sus bloques y «sin_acceso» en los demás", async () => {
  const { datos } = await ver(beto);
  assert.equal(datos.total.estado, "ok");
  assert.equal(datos.total.valor, 35000);
  assert.equal(datos.hoy.estado, "ok");
  assert.deepEqual(datos.kilos, { estado: "sin_acceso" });
  assert.deepEqual(datos["kilos-ultimo"], { estado: "sin_acceso" });
});

test("un registro archivado deja de contar", async () => {
  const { registros } = await correr(ana, "nucleo.leer_registros", { coleccion: gastos.coleccion });
  const pan = registros.find((r: any) => r.datos.cosa === "pan");
  await correr(ana, "nucleo.archivar_registro", { coleccion: gastos.coleccion, registro: pan.registro, version: pan.version, motivo: "ya no cuenta" });
  assert.equal((await ver(ana)).datos.total.valor, 30000);
});

test("ocultar un campo usado deja ese bloque en error y los demás siguen bien", async () => {
  const d = await correr(ana, "nucleo.describir_coleccion", { coleccion: gastos.coleccion });
  await correr(ana, "nucleo.cambiar_coleccion", { coleccion: gastos.coleccion, campos: { ...d.campos, nota: { ...d.campos.nota, oculto: true } }, version: d.version, motivo: "ya no uso notas" });
  const { datos } = await ver(ana);
  assert.equal(datos.hoy.estado, "error");
  assert.match(datos.hoy.mensaje, /«nota»/);
  assert.equal(datos.total.estado, "ok");
  assert.equal(datos.kilos.estado, "ok");
});

test("un tablero que nombra más de 12 colecciones no se crea ni se calcula, ni siquiera uno ya guardado", async () => {
  const cols: string[] = [];
  for (let i = 0; i < 13; i++) cols.push((await correr(ana, "nucleo.crear_coleccion", { area: areaCasa, clave: `tope${i}`, nombre: `Tope ${i}`, campos: { cosa: { tipo: "texto" } }, motivo: "prueba" })).coleccion);
  const bloques = (n: number) => cols.slice(0, n).map((c, i) => ({ id: `b${i}`, tipo: "cifra", ancho: 3, opciones: { titulo: `C${i}`, coleccion: c, operacion: "cuenta" } }));
  await assert.rejects(correr(ana, "nucleo.crear_tablero", { area: areaCasa, nombre: "Demasiado", definicion: { bloques: bloques(13) }, motivo: "prueba" }), /lee 13 colecciones y el tope es 12/);
  const ok = await correr(ana, "nucleo.crear_tablero", { area: areaCasa, nombre: "Justo", definicion: { bloques: bloques(12) }, motivo: "prueba" });
  assert.equal(Object.keys((await correr(ana, "nucleo.ver_tablero", { tablero: ok.tablero })).datos).length, 12);
  // uno guardado antes del tope (aquí, escrito directo en la base) tampoco se calcula: tampoco por un widget o un agente, que pasan por esta misma acción
  const admin = await base.admin();
  try {
    await admin.query("update dashboards set definition = $2::jsonb where id = $1", [ok.tablero, JSON.stringify({ bloques: bloques(13) })]);
  } finally {
    await admin.end();
  }
  await assert.rejects(correr(ana, "nucleo.ver_tablero", { tablero: ok.tablero }), /lee 13 colecciones y el tope es 12/);
});

test("una acción no devuelve más de 4 millones de caracteres: leer cien registros enormes pide menos o «campos»", async () => {
  const campos = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, { tipo: "texto" }]));
  const ancha = await correr(ana, "nucleo.crear_coleccion", { area: areaCasa, clave: "anchas", nombre: "Anchas", campos, motivo: "prueba" });
  const grande = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`t${i}`, "x".repeat(2000)]));
  for (let i = 0; i < 100; i++) await correr(ana, "nucleo.crear_registro", { coleccion: ancha.coleccion, datos: grande, motivo: "prueba" });
  await assert.rejects(correr(ana, "nucleo.leer_registros", { coleccion: ancha.coleccion }), /la respuesta pesa .* millones de caracteres y el tope es 4/);
  assert.equal((await correr(ana, "nucleo.leer_registros", { coleccion: ancha.coleccion, campos: ["t0"] })).registros.length, 100);
});
