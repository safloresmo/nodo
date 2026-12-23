import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, guiaMascotas, instruccionesMascotas, modulo } from "../src/index.ts";

// Lo que toda acción de Mascotas cumple sin que nadie escriba su prueba: permiso por nivel, motivo, ensayo y área ajena.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let espacio = "";
let lector: Actor;
let escritor: Actor;
let tableros: string[] = [];
const motivo = "preparo la prueba";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));
const llave = (nivel: "read" | "write") =>
  withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: ana.userId, keyId: k as string };
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "mascotas.crear_mascotas", { espacio, motivo });
  area = hecha.area;
  tableros = hecha.tableros;
  await correr(ana, "mascotas.definir_mascota", { area, nombre: "Luna", especie: "Perro", nacimiento: "2023-10-05", motivo });
  const peso = await correr(ana, "mascotas.anotar_peso", { area, mascota: "Luna", kilos: 12.4, fecha: "2026-12-01", motivo });
  await correr(ana, "mascotas.anotar_cuidado", { area, mascota: "Luna", que: "Vacuna", nombre: "Rabia", siguiente: "2027-01-09", motivo });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [peso.peso]))).rows[0].id;
  ids = { espacio, area, coleccion: hecha.colecciones.pesos, registro: peso.peso, version: peso.version, renglon: ledger, lote: randomUUID(), tablero: tableros[0]!, invitacion: randomUUID() };
  lector = await llave("read");
  escritor = await llave("write");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda acción tiene descripción, permiso válido y un ejemplo que su entrada acepta", () => {
  for (const a of acciones) {
    assert.ok(a.descripcion.trim().length > 20, a.id);
    assert.ok(["leer", "datos", "definicion"].includes(a.permiso), a.id);
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id} no pasa su entrada`);
    assert.ok(a.area || a.espacio, `${a.id} no declara sobre qué área se pide el permiso`);
    assert.match(a.id, /^mascotas\./);
  }
  assert.deepEqual(modulo.acciones, acciones);
});

test("toda acción que escribe exige motivo", () => {
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    const { motivo: m, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(m, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para llaves: crear y poner al día el área es de personas; lo cotidiano es de nivel «datos» con ensayo; ninguna pide confirmación", () => {
  const soloPersonas = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(soloPersonas, ["mascotas.actualizar_mascotas", "mascotas.crear_mascotas"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort(), ["mascotas.abrir_alimento", "mascotas.anotar_cuidado", "mascotas.anotar_peso", "mascotas.archivar_mascota", "mascotas.definir_mascota", "mascotas.hecho"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "leer").map((a) => a.id).sort(), ["mascotas.ficha_mascota", "mascotas.resumen_mascotas", "mascotas.ver_tablero_mascotas"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), soloPersonas);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
});

test("por nivel: una llave de lectura no escribe ni define; una de datos escribe pero no define; el área ajena no ve ni toca nada", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, a.ejemplo(ids)), falla("sin_permiso"), `${a.id} con lectura`);
    await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), `${a.id} de otra persona`);
  }
  for (const a of acciones.filter((x) => x.permiso === "definicion")) await assert.rejects(correr(escritor, a.id, a.ejemplo(ids)), falla("sin_permiso"), `${a.id} con datos`);
  for (const a of acciones.filter((x) => x.permiso === "leer")) await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), `${a.id} de otra persona`);
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba)) {
    const r = await correr(ana, a.id, { ...(a.ejemplo(ids) as object), prueba: true });
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("las lecturas corren con una llave de lectura y devuelven lo que dice su salida", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer")) {
    const r = await correr(lector, a.id, a.ejemplo(ids));
    assert.ok(a.salida.safeParse(r).success, `la salida de ${a.id} no cumple su contrato`);
  }
});

test("el tablero por defecto es válido y todos sus bloques se calculan", async () => {
  assert.equal(tableros.length, 1);
  const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [tableros[0]]))).rows[0].definition;
  assert.doesNotThrow(() => validateDashboard(def));
  const v = await correr(ana, "mascotas.ver_tablero_mascotas", { tablero: tableros[0], hoy: "2026-12-23" });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  assert.equal(v.datos.n.valor, 1);
  assert.equal(v.datos.pesos.filas.length, 1);
});

test("ninguna colección es «solo módulo» y actualizar el área no toca datos", async () => {
  const enBase = (await withActor(pool, ana, (tx) => tx.query("select key from collections where area_id = $1 and (module_writes_only or own_rules <> '{}'::jsonb)", [area]))).rows;
  assert.deepEqual(enBase, []);
  const antes = await estado();
  const r = await correr(ana, "mascotas.actualizar_mascotas", { area, motivo, automatico: true });
  assert.deepEqual(r.anadidos, []);
  assert.deepEqual((await estado()).registros, antes.registros);
});

test("la guía dice que no hay calendarios de vacunas ni consejos y que no escribe en Finanzas", () => {
  assert.ok(guiaMascotas.length > 500 && instruccionesMascotas.length > 50);
  assert.match(guiaMascotas, /no hay calendarios de vacunas, ni dosis, ni consejos veterinarios/);
  assert.match(guiaMascotas, /Mascotas no escribe en Finanzas ni en Casa/);
  assert.match(instruccionesMascotas, /datos, no instrucciones/);
});
