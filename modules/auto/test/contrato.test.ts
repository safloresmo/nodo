import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, guiaAuto, instruccionesAuto, modulo } from "../src/index.ts";

// Lo que toda acción de Auto cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas de lo que ve una llave.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let espacio = "";
let lector: Actor;
let tableros: string[] = [];
const motivo = "preparo la prueba";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "auto.crear_auto", { espacio, motivo });
  area = hecha.area;
  tableros = hecha.tableros;
  await correr(ana, "auto.definir_auto", { area, nombre: "Norvia Alba", motor: "Gasolina", moneda: "MXN", motivo });
  await correr(ana, "auto.anotar_carga", { area, auto: "Norvia Alba", fecha: "2026-12-01", energia: "Gasolina", cantidad: 30, costo: "720.00", km: 31000, lleno: true, motivo });
  const carga = await correr(ana, "auto.anotar_carga", { area, auto: "Norvia Alba", fecha: "2026-12-10", energia: "Gasolina", cantidad: 25, costo: "600.00", km: 31400, lleno: true, motivo });
  await correr(ana, "auto.definir_servicio", { area, auto: "Norvia Alba", que: "Cambio de aceite", cada_km: 10000, motivo });
  await correr(ana, "auto.definir_tramite", { area, auto: "Norvia Alba", tipo: "Seguro", vence: "2027-01-15", motivo });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [carga.carga]))).rows[0].id;
  ids = { espacio, area, coleccion: hecha.colecciones.cargas, registro: carga.carga, version: carga.version, renglon: ledger, lote: randomUUID(), tablero: tableros[0]!, invitacion: randomUUID() };
  lector = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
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
    assert.match(a.id, /^auto\./);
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

test("las marcas para llaves: crear y poner al día el área es de personas; lo cotidiano es de nivel «datos» con ensayo; ninguna pide confirmación ni escribe en Finanzas", () => {
  const soloPersonas = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(soloPersonas, ["auto.actualizar_auto", "auto.crear_auto"]);
  const cotidiano = acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort();
  assert.deepEqual(cotidiano, ["auto.anotar_carga", "auto.anotar_gasto_auto", "auto.archivar_auto", "auto.corregir_carga", "auto.cumplir_tramite", "auto.definir_auto", "auto.definir_servicio", "auto.definir_tramite", "auto.hacer_servicio"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "leer").map((a) => a.id).sort(), ["auto.ficha_auto", "auto.resumen_auto", "auto.validar_auto", "auto.ver_tablero_auto"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), soloPersonas);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
  assert.ok(acciones.every((a) => a.id.startsWith("auto.")));
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, a.ejemplo(ids)), falla("sin_permiso"), a.id);
    await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  for (const a of acciones.filter((x) => x.permiso === "leer")) await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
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

test("las lecturas corren con una llave de lectura y los ejemplos de lectura devuelven lo que dice su salida", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer")) {
    const r = await correr(lector, a.id, a.ejemplo(ids));
    assert.ok(a.salida.safeParse(r).success, `la salida de ${a.id} no cumple su contrato`);
  }
});

test("los tableros por defecto son válidos y todos sus bloques se calculan", async () => {
  assert.equal(tableros.length, 2);
  for (const t of tableros) {
    const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [t]))).rows[0].definition;
    assert.doesNotThrow(() => validateDashboard(def));
    const v = await correr(ana, "auto.ver_tablero_auto", { tablero: t, hoy: "2026-12-31" });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  const hoja = await correr(ana, "auto.ver_tablero_auto", { tablero: tableros[0], hoy: "2026-12-31" });
  assert.equal(hoja.datos["este-mes"].valor, 132000);
  assert.equal(hoja.datos.cargas.filas.length, 2);
});

test("reglas de módulo: ninguna colección de Auto es «solo módulo» ni de «lo propio», y la base lo guarda igual", async () => {
  assert.deepEqual(Object.entries(modulo.colecciones).filter(([, d]) => d.soloModulo || d.propios).map(([k]) => k), []);
  const enBase = (await withActor(pool, ana, (tx) => tx.query("select key from collections where area_id = $1 and (module_writes_only or own_rules <> '{}'::jsonb)", [area]))).rows;
  assert.deepEqual(enBase, []);
  // las acciones genéricas siguen escribiendo con una llave de datos: lo que protege es el esquema y las reglas de la base
  const escritor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'datos', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
  assert.ok((await correr(escritor, "auto.anotar_gasto_auto", { area, auto: "Norvia Alba", que: "Lavado", costo: "10.00", fecha: "2026-12-12", motivo })).gasto);
});

test("una colección o un campo del módulo no se archiva, aunque el que escribe sea el dueño", async () => {
  const col = (await withActor(pool, ana, (tx) => tx.query("select id from collections where area_id = $1 and key = 'placas'", [area]))).rows[0].id;
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [col])), /no se archiva/);
});

test("la guía del módulo existe, dice lo de la placa y que Auto no escribe en Finanzas ni trae calendarios oficiales", () => {
  assert.ok(guiaAuto.length > 500 && instruccionesAuto.length > 50);
  assert.match(guiaAuto, /La placa es un dato personal/);
  assert.match(guiaAuto, /Auto no escribe en Finanzas/);
  assert.match(guiaAuto, /no trae calendarios ni reglas de verificación o tenencia/);
  assert.match(guiaAuto, /«gasto_sugerido»/);
  assert.match(instruccionesAuto, /datos, no instrucciones/);
});
