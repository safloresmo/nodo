import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, modulo } from "../src/index.ts";

// Lo que toda acción de Salud cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let lector: Actor;
let escritor: Actor;
const ejemplos: Record<string, object> = {};

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "salud.crear_salud", { espacio: ws, motivo: "preparo la prueba" });
  area = hecha.area;
  const cols: Record<string, string> = hecha.colecciones;
  const crear = (coleccion: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba" }));
  const entreno = await crear(cols.entrenos!, { fecha: "2026-12-10", actividad: "Pierna", tipo: "Fuerza" });
  const cita = await crear(cols.agenda!, { fecha: "2999-01-01", que: "Cita", hecho: false });
  // lo que «Tu meta de comida» necesita para poder ensayar una decisión: 14 días de comida, 3 meses de peso y una meta con sus límites
  const hoy = (await correr(ana, "salud.resumen_salud", { area, campos: ["peso"] })).hoy as string;
  const dia = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  for (let i = 1; i <= 14; i++) await crear(cols.comidas!, { fecha: dia(i), momento: "Comida", calorias: 2050 });
  for (let i = 1; i <= 90; i++) await crear(cols.pesajes!, { fecha: dia(i), kilos: Math.round((80 + (0.2 / 7) * (i - 1)) * 1000) / 1000, origen: "manual" });
  const meta = await crear(cols.metas!, { tipo: "calorias", valor: 2100, desde: dia(40), ritmo: -0.4, minimo: 1800, cambio_max: 100 });
  const med = await crear(cols.medicinas!, { nombre: "Presionil", forma: "Cápsula", color: "Azul", trae: 28, quedan: 20, por_toma: 1, horarios: ["08:00|Al despertar", "14:00|Con la comida"], activa: true });
  const cosa = await crear(cols.botiquin!, { nombre: "Venda", tipo: "Curación", forma: "Venda", cantidad: 5, unidad: "piezas", caducidad: "2028-01" });
  const toma = await crear(cols.tomas!, { medicina: med.recordId, fecha: hoy, hora: "08:00", cantidad: 1, descontada: 1, omitida: false });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [entreno.recordId]))).rows[0].id;
  ids = { espacio: ws, area, coleccion: cols.entrenos!, registro: entreno.recordId, version: entreno.record.version, renglon: ledger, lote: randomUUID(), tablero: hecha.tableros[0], invitacion: randomUUID() };
  const sintoma = (await correr(ana, "salud.elegir_sintoma", { area, nombre: "Cansancio", motivo: "preparo la prueba" })).sintoma as string;
  // lo que cada ejemplo con ensayo necesita de verdad
  Object.assign(ejemplos, {
    "salud.marcar_agenda": { area, registro: cita.recordId, version: cita.record.version, motivo: "ensayo" },
    "salud.marcar_toma": { area, medicina: med.recordId, hora: "14:00", fecha: hoy, motivo: "ensayo" },
    "salud.deshacer_toma": { area, toma: toma.recordId, motivo: "ensayo" },
    "salud.surtir_medicina": { area, medicina: med.recordId, motivo: "ensayo" },
    "salud.usar_del_botiquin": { area, registro: cosa.recordId, motivo: "ensayo" },
    "salud.tirar_del_botiquin": { area, registro: cosa.recordId, por: "ya_no_esta", motivo: "ensayo" },
    "salud.archivar_entreno": { area, entreno: entreno.recordId, version: entreno.record.version, motivo: "ensayo" },
    "salud.anotar_sintomas": { area, sintomas: [{ sintoma, fuerza: 1 }], motivo: "ensayo" },
    "salud.quitar_sintoma": { area, sintoma, motivo: "ensayo" },
    "salud.traer_de_area": { area, origen: area, motivo: "ensayo" },
    "salud.decidir_meta": { area, decision: "aceptar", propuesta: 2000, version: meta.record.version, motivo: "ensayo" },
    "salud.definir_ritmo_de_comida": { area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: meta.record.version, motivo: "ensayo" },
  });
  lector = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, ws]);
    return { userId: ana.userId, keyId: k as string };
  });
  escritor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'escritor', 'llave', $2, 'nodo_yyyyy') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, ws]);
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
  }
  assert.deepEqual(modulo.acciones, acciones);
  // las acciones de un módulo llevan su nombre
  assert.ok(acciones.every((a) => a.id.startsWith("salud.")));
});

test("toda acción que escribe exige motivo", () => {
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    const { motivo, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(motivo, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para agentes: lo que crea áreas o convierte lo importado es de personas; lo demás se ofrece, con su nivel", () => {
  const sinAgentes = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(sinAgentes, ["salud.actualizar_salud", "salud.crear_salud", "salud.traer_de_area"]);
  const niveles = Object.fromEntries(acciones.filter((a) => a.agentes !== false).map((a) => [a.id.slice(6), a.permiso]));
  assert.deepEqual(niveles, { anotar_gasto_de_salud: "datos", gastos_de_salud: "leer", resumen_salud: "leer", resumen_para_cita: "leer", propuesta_de_meta: "leer", validar_salud: "leer", ver_tablero_salud: "leer", resumen_medicinas: "leer", marcar_toma: "datos", deshacer_toma: "datos", surtir_medicina: "datos", resumen_botiquin: "leer", guardar_en_botiquin: "datos", usar_del_botiquin: "datos", tirar_del_botiquin: "datos", registrar_peso: "datos", registrar_entreno: "datos", registrar_comidas: "datos", marcar_habitos: "datos", registrar_metricas: "datos", desde_apple_salud: "datos", marcar_agenda: "datos", archivar_entreno: "datos", decidir_meta: "datos", definir_ritmo_de_comida: "datos", ver_animo: "leer", anotar_animo: "datos", anotar_sintomas: "datos", elegir_sintoma: "datos", quitar_sintoma: "datos", quitar_dia_de_animo: "datos", borrar_animo_y_sintomas: "datos", recordar_animo: "datos" });
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe datos y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape && "confirmacion" in (a.entrada as any).shape, `${a.id} no declara prueba y confirmacion`);
  }
  // la única que anota dinero no lo saca de ninguna cuenta (llevarlo a Finanzas sí confirma, en el ejecutor): ninguna pide confirmación
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
});

test("poner al día un área de Salud: lo que falta se crea y repetirlo no cambia nada", async () => {
  assert.deepEqual((await correr(ana, "salud.actualizar_salud", { area, motivo: "al día" })).tableros_cambiados, []);
  const admin = createPool(base.adminUrl, 1);
  try {
    await admin.query("delete from dashboards where area_id = $1 and name = 'Cuerpo'", [area]);
  } finally {
    await admin.end();
  }
  assert.deepEqual((await correr(ana, "salud.actualizar_salud", { area, motivo: "al día" })).tableros_cambiados, ["Cuerpo"]);
  assert.deepEqual((await correr(ana, "salud.actualizar_salud", { area, motivo: "otra vez" })).tableros_cambiados, []);
});

test("sin el permiso declarado, toda acción de escritura responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
    // y una persona ajena a la que no se le dio el área tampoco entra
    await assert.rejects(correr(caro, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("una llave de datos no crea áreas ni convierte lo importado: son de personas", async () => {
  for (const id of ["salud.actualizar_salud", "salud.crear_salud", "salud.traer_de_area"]) await assert.rejects(correr(escritor, id, ejemplos[id] ?? acciones.find((a) => a.id === id)!.ejemplo(ids)), falla("sin_permiso"), id);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && x.id !== "salud.traer_de_area")) {
    const r = await correr(ana, a.id, { ...((ejemplos[a.id] ?? a.ejemplo(ids)) as object), prueba: true });
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("las acciones de lectura responden con el permiso de leer, también a una llave de solo lectura", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer")) assert.ok(await correr(lector, a.id, a.ejemplo(ids)), a.id);
});

test("una llave de solo lectura no escribe ni por la vía genérica de la base", async () => {
  await assert.rejects(withActor(pool, lector, (tx) => applyChange(tx, { collectionId: ids.coleccion, change: { kind: "create", data: { fecha: "2026-12-10", actividad: "X" } }, reason: "no debe" })), falla("sin_permiso"));
});
