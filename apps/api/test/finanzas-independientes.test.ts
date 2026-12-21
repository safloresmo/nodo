import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, findWidgetByToken, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Dos áreas de Finanzas de la misma cuenta (lo personal y una empresa, en espacios distintos) no comparten nada:
// ni saldos, ni categorías, ni resumen, ni tablero, ni widgets, ni llaves.

const registro = createRegistry([...acciones, ...accionesFinanzas]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const rechaza = (codigos: string[]) => (e: unknown) => e instanceof DomainError && codigos.includes(e.code);

interface Area {
  area: string;
  tablero: string;
  cols: Record<string, string>;
  cuenta: string;
  categoria: string;
  cargo: string;
}
let personal: Area;
let empresa: Area;
let llavePersonal: Actor;

async function armar(espacio: string, cuenta: string, saldo: string, categoria: string, gasto: string, cargo: string, marca?: string): Promise<Area> {
  const hecha = await correr(ana, "finanzas.crear_finanzas", { espacio, motivo: "preparo la prueba" });
  const cols: Record<string, string> = hecha.colecciones;
  const c = await correr(ana, "nucleo.crear_registro", { coleccion: cols.cuentas, datos: { nombre: cuenta, clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await correr(ana, "finanzas.saldo_inicial", { area: hecha.area, cuenta, saldo, motivo: "arranque" });
  const k = await correr(ana, "nucleo.crear_registro", { coleccion: cols.categorias, datos: { nombre: categoria }, motivo: "categoría" });
  await correr(ana, "nucleo.crear_registro", { coleccion: cols.movimientos, unidad: "pesos", datos: { fecha: "2026-12-13", cuenta: c.registro, importe: `-${gasto}`, moneda: "MXN", concepto: `Gasto de ${categoria}`, clase: "gasto", categoria: k.registro }, motivo: "gasto" });
  const r = await correr(ana, "nucleo.crear_registro", { coleccion: cols.recurrentes, unidad: "pesos", datos: { nombre: cargo, monto: "199.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-15", cuenta: c.registro, ...(marca ? { marca } : {}) }, motivo: "cargo" });
  return { area: hecha.area, tablero: hecha.tablero, cols, cuenta: c.registro, categoria: k.registro, cargo: r.registro };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const personalWs = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  const empresaWs = await withActor(pool, ana, async (tx) => (await tx.query("select app.create_workspace('Mi empresa') as ws")).rows[0].ws as string);
  personal = await armar(personalWs, "Nómina", "10000.00", "Comida", "100.00", "Netflix", "netflix");
  empresa = await armar(empresaWs, "Caja chica", "500000.00", "Proveedores", "2500.00", "Renta de oficina");
  llavePersonal = { userId: ana.userId, keyId: (await correr(ana, "nucleo.crear_llave", { nombre: "atajo personal", areas: [{ area: personal.area, nivel: "datos" }] })).llave };
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

const texto = (x: unknown) => JSON.stringify(x);
const disponible = (r: any) => Number(r.por_moneda.MXN.disponible);

test("saldos y resumen: cada área suma lo suyo", async () => {
  const p = await correr(ana, "finanzas.resumen", { area: personal.area });
  const e = await correr(ana, "finanzas.resumen", { area: empresa.area });
  assert.deepEqual(p.cuentas.map((c: any) => c.nombre), ["Nómina"]);
  assert.deepEqual(e.cuentas.map((c: any) => c.nombre), ["Caja chica"]);
  assert.equal(disponible(p), 9900);
  assert.equal(disponible(e), 497500);
  assert.equal(Number(p.por_moneda.MXN.gasto_mes), 100);
  assert.equal(Number(e.por_moneda.MXN.gasto_mes), 2500);
  assert.doesNotMatch(texto(p), /Caja chica|Proveedores|Renta de oficina|2500/);
  assert.doesNotMatch(texto(e), /Nómina|Comida|Netflix/);
});

test("categorías y lo que vence: cada área ve las suyas", async () => {
  const p = await correr(ana, "finanzas.resumen", { area: personal.area, campos: ["categorias", "categorias_disponibles", "vence"] });
  const e = await correr(ana, "finanzas.resumen", { area: empresa.area, campos: ["categorias", "categorias_disponibles", "vence"] });
  assert.deepEqual(p.categorias_disponibles.map((c: any) => c.nombre), ["Comida"]);
  assert.deepEqual(e.categorias_disponibles.map((c: any) => c.nombre), ["Proveedores"]);
  assert.deepEqual(p.vence.map((v: any) => v.concepto), ["Netflix"]);
  assert.deepEqual(e.vence.map((v: any) => v.concepto), ["Renta de oficina"]);
  // el logotipo de una área no se contagia a la otra: el de una marca elegida está confirmado; sin marca ni nombre conocido, no hay
  assert.deepEqual([p.vence[0].logo, p.vence[0].logo_confirmado], ["netflix", true]);
  assert.deepEqual([e.vence[0].logo, e.vence[0].logo_confirmado], [null, false]);
});

test("una área no puede apuntar a cuentas ni categorías de la otra", async () => {
  const gasto = (cuenta: string, categoria: string) => correr(ana, "nucleo.crear_registro", { coleccion: personal.cols.movimientos, unidad: "pesos", datos: { fecha: "2026-12-13", cuenta, importe: "-1.00", moneda: "MXN", concepto: "cruzado", clase: "gasto", categoria }, motivo: "cruzado" });
  await assert.rejects(gasto(empresa.cuenta, personal.categoria), rechaza(["invalido", "no_existe", "sin_permiso"]));
  await assert.rejects(gasto(personal.cuenta, empresa.categoria), rechaza(["invalido", "no_existe", "sin_permiso"]));
  await assert.rejects(correr(ana, "finanzas.registrar_traspaso", { area: personal.area, de: "Nómina", a: "Caja chica", monto: "1.00", motivo: "cruzado" }), rechaza(["invalido", "no_existe"]));
  await assert.rejects(correr(ana, "finanzas.saldo_inicial", { area: personal.area, cuenta: "Caja chica", saldo: "1.00", motivo: "cruzado" }), rechaza(["invalido", "no_existe"]));
  // nada se coló
  assert.equal(disponible(await correr(ana, "finanzas.resumen", { area: personal.area })), 9900);
  assert.equal(disponible(await correr(ana, "finanzas.resumen", { area: empresa.area })), 497500);
});

test("un cambio en una no mueve a la otra, ni su libro", async () => {
  const antes = await withActor(pool, ana, async (tx) => (await tx.query("select count(*)::int as n from ledger where area_id = $1", [empresa.area])).rows[0].n);
  await correr(ana, "nucleo.cambiar_registro", { coleccion: personal.cols.recurrentes, registro: personal.cargo, version: 1, campos: { marca: "ninguna" }, motivo: "sin logotipo" });
  const p = await correr(ana, "finanzas.resumen", { area: personal.area, campos: ["vence"] });
  assert.deepEqual([p.vence[0].logo, p.vence[0].logo_confirmado], [null, false], "«ninguna» apaga el logotipo propuesto y confirmado");
  const despues = await withActor(pool, ana, async (tx) => (await tx.query("select count(*)::int as n from ledger where area_id = $1", [empresa.area])).rows[0].n);
  assert.equal(despues, antes);
});

test("el tablero de cada área solo trae sus datos", async () => {
  const p = await correr(ana, "finanzas.ver_tablero_finanzas", { tablero: personal.tablero });
  const e = await correr(ana, "finanzas.ver_tablero_finanzas", { tablero: empresa.tablero });
  assert.notEqual(p.tablero, e.tablero);
  assert.doesNotMatch(texto(p.datos), /Caja chica|Proveedores|Renta de oficina/);
  assert.doesNotMatch(texto(e.datos), /Nómina|Comida|Netflix/);
});

test("las llaves: la de lo personal no lee ni escribe en la empresa, y lista solo la suya", async () => {
  await assert.rejects(correr(llavePersonal, "finanzas.resumen", { area: empresa.area }), rechaza(["sin_permiso", "no_existe"]));
  await assert.rejects(correr(llavePersonal, "finanzas.ver_tablero_finanzas", { tablero: empresa.tablero }), rechaza(["sin_permiso", "no_existe"]));
  await assert.rejects(correr(llavePersonal, "nucleo.crear_registro", { coleccion: empresa.cols.categorias, datos: { nombre: "Colada" }, motivo: "no debe" }), rechaza(["sin_permiso", "no_existe"]));
  const propias = await correr(llavePersonal, "nucleo.listar_areas", {});
  assert.match(texto(propias), new RegExp(personal.area));
  assert.doesNotMatch(texto(propias), new RegExp(empresa.area));
  assert.equal(disponible(await correr(llavePersonal, "finanzas.resumen", { area: personal.area })), 9900);
});

test("los widgets: el de una área se lee con su enlace y no abre la otra; una llave de una no crea los de la otra", async () => {
  const bloque = Object.keys((await correr(ana, "finanzas.ver_tablero_finanzas", { tablero: personal.tablero })).datos)[0]!;
  const w = await correr(ana, "nucleo.crear_widget", { tablero: personal.tablero, bloque, nombre: "mi saldo" });
  const enlace = await findWidgetByToken(pool, w.token);
  assert.equal(enlace?.dashboardId, personal.tablero);
  await assert.rejects(correr(llavePersonal, "nucleo.crear_widget", { tablero: empresa.tablero, bloque, nombre: "ajeno" }), rechaza(["sin_permiso", "no_existe"]));
  const deLaEmpresa = await withActor(pool, ana, async (tx) => (await tx.query("select count(*)::int as n from widgets where dashboard_id = $1", [empresa.tablero])).rows[0].n);
  assert.equal(deLaEmpresa, 0);
});
