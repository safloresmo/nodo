import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, modulo } from "../src/index.ts";
import { sumarDias } from "../src/calculos.ts";

// Lo que toda acción de Casa cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let espacio = "";
let lector: Actor;
let tablero = "";
const cols: Record<string, string> = {};
const ejemplos: Record<string, object> = {};
const HOY = "2026-12-15";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const crear = (coleccion: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "casa.crear_casa", { espacio, motivo: "preparo la prueba" });
  area = hecha.area;
  tablero = hecha.tableros[0];
  Object.assign(cols, hecha.colecciones);
  const admin = await base.admin();
  await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, beto.userId]);
  await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  await admin.end();
  const leche = await correr(ana, "casa.anadir_al_super", { area, cosa: "Leche", motivo: "preparo la prueba" });
  await correr(ana, "casa.ajustar_despensa", { area, producto: "Arroz", cantidad: 1, minimo: 1, motivo: "preparo la prueba" });
  const q = await correr(ana, "casa.definir_quehacer", { area, tarea: "Sacar la basura", cada_dias: 1, rotacion: ["Ana", "Beto"], proxima: HOY, motivo: "preparo la prueba" });
  const v = await correr(ana, "casa.registrar_vencimiento", { area, concepto: "Servicio del boiler", fecha: sumarDias(HOY, 5), motivo: "preparo la prueba" });
  const gasto = await correr(ana, "casa.registrar_gasto", { area, concepto: "Luz", monto: "100.00", motivo: "preparo la prueba" });
  const plato = await correr(ana, "casa.poner_en_menu", { area, fecha: HOY, nombre: "Crema de calabaza", motivo: "preparo la prueba" });
  const cosa = await correr(ana, "casa.anadir_cosa", { area, nombre: "Licuadora", cuarto: "Cocina", motivo: "preparo la prueba" });
  const papel = await correr(ana, "casa.anadir_papel", { area, cosa: cosa.cosa, tipo: "Manual", motivo: "preparo la prueba" });
  await correr(ana, "casa.anadir_planta", { area, nombre: "Pothos", tipo: "colgante", cuarto: "Sala", motivo: "preparo la prueba" });
  const salida = await correr(ana, "casa.voy_a_salir", { area, hasta: sumarDias(HOY, 20), riega: "Beto", motivo: "preparo la prueba" });
  const mov = (await crear(cols.super!, { cosa: "Pan", comprado: false })).recordId;
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [mov]))).rows[0].id;
  ids = { espacio, area, coleccion: cols.super!, registro: leche.registro, version: leche.version, renglon: ledger, lote: gasto.lote, tablero, invitacion: randomUUID() };
  // lo que cada ejemplo con ensayo necesita de verdad
  Object.assign(ejemplos, {
    "casa.anadir_al_super": { area, cosa: "Arroz integral", motivo: "ensayo" },
    "casa.marcar_comprado": { area, producto: "Leche", motivo: "ensayo" },
    "casa.definir_quehacer": { area, quehacer: q.quehacer, cada_dias: 3, motivo: "ensayo" },
    "casa.hacer_quehacer": { area, quehacer: "Sacar la basura", motivo: "ensayo" },
    "casa.pasar_turno": { area, quehacer: "Sacar la basura", a: "Beto", motivo: "ensayo" },
    "casa.cumplir_vencimiento": { area, vencimiento: v.vencimiento, motivo: "ensayo" },
    "casa.ajustar_despensa": { area, producto: "Arroz", cantidad: 3, motivo: "ensayo" },
    "casa.liquidar": { area, de: "Beto", a: "Ana", monto: "10.00", motivo: "ensayo" },
    "casa.quitar_del_menu": { area, registro: plato.registro, version: plato.version, motivo: "ensayo" },
    "casa.deshacer_conversion": { area, lote: gasto.lote, motivo: "ensayo" },
    "casa.cambiar_cosa": { area, cosa: cosa.cosa, version: cosa.version, cuarto: "Sala", motivo: "ensayo" },
    "casa.sacar_cosa": { area, cosa: cosa.cosa, version: cosa.version, como: "dada", motivo: "ensayo" },
    "casa.anadir_papel": { area, cosa: cosa.cosa, tipo: "Recibo", motivo: "ensayo" },
    "casa.quitar_cosa": { area, cosa: cosa.cosa, version: cosa.version, motivo: "ensayo" },
    "casa.quitar_papel": { area, papel: papel.papel, version: papel.version, motivo: "ensayo" },
    "casa.anotar_arreglo": { area, cosa: cosa.cosa, que: "Limpiar", motivo: "ensayo" },
    "casa.ligar_garantia": { area, cosa: cosa.cosa, version: cosa.version, vencimiento: null, motivo: "ensayo" },
    "casa.voy_a_salir": { area, hasta: sumarDias(new Date().toISOString().slice(0, 10), 5), riega: "Beto", motivo: "ensayo" },
    "casa.quitar_salida": { area, salida: salida.salida, version: salida.version, motivo: "ensayo" },
    "casa.quitar_planta": { area, planta: "Pothos", version: 1, motivo: "ensayo" },
    "casa.ligar_quehacer": { area, cosa: cosa.cosa, quehacer: q.quehacer, motivo: "ensayo" },
  });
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
    assert.match(a.id, /^casa\./);
  }
  assert.deepEqual(modulo.acciones, acciones);
});

test("toda acción que escribe exige motivo", () => {
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    const { motivo, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(motivo, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para agentes: lo que administra no se ofrece; lo cotidiano es de nivel «datos»; lo de dinero pide confirmación", () => {
  const sinAgentes = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(sinAgentes, ["casa.actualizar_casa", "casa.buscar_foto", "casa.convertir_area", "casa.crear_casa", "casa.deshacer_conversion", "casa.deshacer_resolucion_miembro"]);
  // lo cotidiano que una invitada con «datos» hace
  const cotidiano = acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort();
  assert.deepEqual(cotidiano, ["casa.ajustar_despensa", "casa.anadir_al_super", "casa.anadir_cosa", "casa.anadir_papel", "casa.anotar_arreglo", "casa.anotar_pago", "casa.buscar_foto", "casa.cambiar_cosa", "casa.cambiar_renglon", "casa.cumplir_vencimiento", "casa.hacer_quehacer", "casa.ligar_garantia", "casa.ligar_quehacer", "casa.liquidar", "casa.marcar_comprado", "casa.pasar_a_super", "casa.pasar_turno", "casa.poner_en_menu", "casa.quitar_cosa", "casa.quitar_del_menu", "casa.quitar_papel", "casa.registrar_ausencia", "casa.registrar_gasto", "casa.registrar_vencimiento", "casa.sacar_cosa", "casa.traer_deseado", "casa.vaciar_comprados", "casa.abonar_planta", "casa.anadir_planta", "casa.anotar_foto_de_planta", "casa.anotar_lectura", "casa.cambiar_planta", "casa.quitar_planta", "casa.quitar_salida", "casa.regar_planta", "casa.trasplantar_planta", "casa.voy_a_salir"].sort());
  // lo que solo hace quien define el área
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), ["casa.actualizar_casa", "casa.convertir_area", "casa.crear_casa", "casa.definir_cuartos", "casa.definir_quehacer", "casa.deshacer_conversion", "casa.deshacer_resolucion_miembro", "casa.resolver_anotacion_miembro"]);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} mueve datos y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  // lo que mueve dinero entre personas pide confirmación desde $5,000
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id).sort(), ["casa.liquidar", "casa.registrar_gasto"]);
  for (const id of ["casa.liquidar", "casa.registrar_gasto"]) assert.ok("confirmacion" in (acciones.find((a) => a.id === id)!.entrada as any).shape, id);
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
    // y una persona ajena a la que no se le dio el área tampoco entra
    await assert.rejects(correr(ajena, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  // quien solo tiene datos no define ni convierte
  for (const id of ["casa.definir_quehacer", "casa.convertir_area", "casa.deshacer_conversion"]) {
    await assert.rejects(correr(beto, id, ejemplos[id] ?? acciones.find((a) => a.id === id)!.ejemplo(ids)), falla("sin_permiso"), id);
  }
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && !["casa.deshacer_conversion", "casa.resolver_anotacion_miembro", "casa.deshacer_resolucion_miembro", "casa.traer_deseado"].includes(x.id))) {
    const entrada = { ...((ejemplos[a.id] ?? a.ejemplo(ids)) as object), prueba: true };
    const r = await correr(ana, a.id, entrada);
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("el tablero por defecto es válido y todos sus bloques se calculan", async () => {
  const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [tablero]))).rows[0].definition;
  assert.doesNotThrow(() => validateDashboard(def));
  const v = await correr(ana, "casa.ver_tablero_casa", { tablero, hoy: HOY });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  // los quehaceres de todos siguen aquí (el panel solo muestra los tuyos de hoy); el súper, lo que toca y la despensa ya están en el panel
  assert.ok(v.datos.quehaceres.filas.some((f: any) => f.valores.tarea === "Sacar la basura"));
  for (const repetido of ["toca", "super", "vence", "te-toca", "falta"]) assert.equal(v.datos[repetido], undefined, repetido);
});

test("una colección o un campo del módulo no se archiva ni se cambia, aunque el que escribe sea el dueño", async () => {
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [cols.gastos])), /no se archiva/);
});

test("la guía del módulo existe y se publica con el servidor", async () => {
  const { guiaCasa, instruccionesCasa } = await import("../src/index.ts");
  assert.ok(guiaCasa.length > 500 && instruccionesCasa.length > 50);
  // dice qué hace una invitada con datos y qué solo quien define
  assert.match(guiaCasa, /definir_quehacer/);
  assert.match(guiaCasa, /quien define el área/);
});
