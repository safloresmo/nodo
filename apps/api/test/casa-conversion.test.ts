import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Un área de Casa de la plantilla genérica, compartida de verdad (invitación aceptada) y con datos inventados, se convierte
// al módulo: ensayo, conversión, repetir, deshacer y volver a convertir; y la matriz de lo que cada cuenta puede hacer.

const registro = createRegistry([...acciones, ...accionesCasa]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
let personal = "";
let area = "";
let cols: Record<string, string> = {};

const HOY = "2026-12-15";
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
/** Todo lo vivo del área tal como está: para comparar antes y después. */
const instantanea = async () => ({
  registros: await sql("select id, data, version, archived, created_by from records where area_id = $1 order by id", [area]),
  colecciones: await sql("select key, owner_module, module_writes_only, archived from collections where area_id = $1 order by key", [area]),
  tableros: await sql("select name, visible from dashboards where area_id = $1 order by name", [area]),
});
const libro = async () => Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[ana, "ana", "Ana"], [beto, "beto", "Beto"], [carla, "carla", "Carla"], [dani, "dani", "Dani"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
  });
  personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.tipo === "personal").espacio;
  // la plantilla genérica de Casa, con sus ejemplos
  const hecha = await correr(ana, "nucleo.crear_area_desde_plantilla", { espacio: personal, plantilla: "casa", nombre: "Casa", ejemplos: true, motivo: "mi casa" });
  area = hecha.area;
  cols = hecha.colecciones;
  // se comparte con Beto (datos) y con Carla (leer) por invitación; Dani no recibe nada
  for (const [quien, usuario, nivel] of [[beto, "beto", "datos"], [carla, "carla", "leer"]] as const) {
    const inv = await correr(ana, "nucleo.invitar_a_area", { usuario, area, nivel, motivo: "casa compartida" });
    await correr(quien, "nucleo.responder_invitacion", { invitacion: inv.invitacion, respuesta: "aceptar" });
  }
  // Beto añade y Ana apunta lo suyo: la autoría tiene que sobrevivir a la conversión
  await correr(beto, "nucleo.crear_registro", { coleccion: cols.super, datos: { cosa: "Pan", cantidad: "1 kilo", comprado: false }, motivo: "falta pan" });
  await correr(ana, "nucleo.crear_registro", { coleccion: cols.quehaceres, datos: { tarea: "Lavar el baño", responsable: "beto", frecuencia: "Semanal", proxima: HOY, hecho: false }, motivo: "quehacer de Beto" });
  await correr(ana, "nucleo.crear_registro", { coleccion: cols.quehaceres, datos: { tarea: "Cambiar sábanas", responsable: "Persona que nadie conoce", frecuencia: "Quincenal", proxima: HOY, hecho: false }, motivo: "quehacer sin dueño" });
  await correr(ana, "nucleo.crear_registro", { coleccion: cols.quehaceres, datos: { tarea: "Pagar la luz (ya hecho)", responsable: "Yo", frecuencia: "Mensual", proxima: HOY, hecho: true }, motivo: "ya hecho" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("antes de convertir, el área no es del módulo: el resumen lo dice y el tablero de la plantilla sigue funcionando", async () => {
  await assert.rejects(correr(ana, "casa.resumen_casa", { area }), falla("invalido"));
  const [primero] = (await correr(ana, "nucleo.listar_tableros", { area })).tableros;
  const v = await correr(ana, "casa.ver_tablero_casa", { tablero: primero.tablero, hoy: HOY });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], "se pinta con sus colecciones");
});

test("el ensayo dice qué haría y no cambia nada: ni registros, ni libro, ni colecciones", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "casa.convertir_area", { area, motivo: "ensayo", prueba: true });
  assert.equal(r.prueba, true);
  assert.deepEqual([r.ya_convertida, r.colecciones.creadas.sort(), r.colecciones.adoptadas.sort()], [false, ["ausencias", "gastos", "hechos", "liquidaciones", "partes"], ["despensa", "quehaceres", "super", "vencimientos"]]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("solo quien administra convierte: ni una invitada con datos, ni una con leer, ni una cuenta ajena", async () => {
  for (const quien of [beto, carla]) await assert.rejects(correr(quien, "casa.convertir_area", { area, motivo: "no" }), falla("sin_permiso"));
  await assert.rejects(correr(dani, "casa.convertir_area", { area, motivo: "no" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
});

let lote = "";
let antesDeConvertir: Awaited<ReturnType<typeof instantanea>>;

test("convertir: conserva registros y autoría, pone «a quién le toca» donde el nombre es de alguien del área y deja las colecciones como del módulo", async () => {
  antesDeConvertir = await instantanea();
  const libroAntes = await libro();
  const r = await correr(ana, "casa.convertir_area", { area, motivo: "paso al módulo" });
  lote = r.lote;
  assert.ok(lote);
  // los quehaceres: «beto» es Beto y «Yo» es quien lo escribió (la basura de la plantilla y la luz); «Pareja» y la persona que
  // nadie conoce quedan sin asignar y se dice; la frecuencia se vuelve «cada cuántos días» salvo en el que ya estaba hecho
  assert.equal(r.quehaceres.con_responsable, 3);
  assert.deepEqual(r.quehaceres.sin_responsable.map((x: any) => x.tarea).sort(), ["Cambiar sábanas", "Lavar la ropa (ejemplo)"]);
  assert.equal(r.quehaceres.con_frecuencia, 4, "Diario, Semanal, Semanal y Quincenal; el hecho no");
  assert.deepEqual(r.tableros.reemplazados.sort(), ["Hoy en casa", "Vencimientos y despensa"], "los de la plantilla que nadie editó se reemplazan");
  assert.deepEqual(r.tableros.creados.sort(), ["Constancia", "Dinero de la casa"]);

  const despues = await instantanea();
  // los registros de antes siguen ahí con su autor; se añadió lo de la conversión y nada se archivó
  const viejos = new Map(despues.registros.map((x) => [x.id, x]));
  for (const antes of antesDeConvertir.registros) {
    const ahora = viejos.get(antes.id)!;
    assert.equal(ahora.created_by, antes.created_by, "la autoría se conserva");
    assert.equal(ahora.archived, antes.archived);
    // lo que ya tenía no se pierde
    for (const [k, v] of Object.entries(antes.data)) if (v !== null) assert.deepEqual(ahora.data[k], v, `campo ${k}`);
  }
  assert.equal(despues.registros.length, antesDeConvertir.registros.length, "no se crean ni se borran registros");
  assert.ok((await libro()) > libroAntes, "la conversión deja su libro");
  assert.ok(despues.colecciones.filter((c) => c.key !== "notas").every((c) => c.owner_module === "casa" && !c.archived));
  assert.deepEqual(despues.colecciones.filter((c) => c.module_writes_only).map((c) => c.key), ["ausencias", "gastos", "hechos", "liquidaciones", "partes"]);

  // Beto es Beto en «Lavar el baño»; la basura de «Yo» es de Ana, que la escribió
  const res = await correr(ana, "casa.resumen_casa", { area, hoy: HOY });
  const baño = res.quehaceres.find((q: any) => q.tarea === "Lavar el baño");
  assert.deepEqual([baño.nombre, baño.cada_dias], ["Beto", 7]);
  // Beto y Ana ven los mismos datos; Carla también, sin poder escribir; Dani no ve nada
  assert.deepEqual((await correr(beto, "casa.resumen_casa", { area, hoy: HOY, campos: ["quehaceres"] })).quehaceres.map((q: any) => q.tarea), res.quehaceres.map((q: any) => q.tarea));
  assert.ok(await correr(carla, "casa.resumen_casa", { area, hoy: HOY }));
  await assert.rejects(correr(dani, "casa.resumen_casa", { area }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  assert.deepEqual((await correr(dani, "nucleo.listar_areas", {})).areas.map((a: any) => a.area).filter((a: string) => a === area), []);
});

test("los tableros de Casa se calculan para cada persona del área, sin bloques en error", async () => {
  const { tableros } = await correr(ana, "nucleo.listar_tableros", { area });
  assert.deepEqual(tableros.map((t: any) => t.nombre).sort(), ["Constancia", "Dinero de la casa", "Hoy en casa", "Vencimientos y despensa"]);
  for (const quien of [ana, beto, carla]) {
    for (const t of tableros) {
      const v = await correr(quien, "casa.ver_tablero_casa", { tablero: t.tablero, hoy: HOY });
      assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], `${t.nombre}`);
    }
  }
});

test("repetir la conversión no cambia nada", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "casa.convertir_area", { area, motivo: "otra vez" });
  assert.deepEqual([r.ya_convertida, r.lote], [true, null]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("«deshacer_conversion» solo acepta el lote de una conversión: el de cualquier otra carga se rechaza y no suelta las colecciones", async () => {
  const carga = await correr(ana, "nucleo.crear_registros", { coleccion: cols.super, registros: [{ datos: { cosa: "Arroz", comprado: false } }], motivo: "una carga cualquiera", unidad: "centavos" });
  const antes = await instantanea();
  await assert.rejects(correr(ana, "casa.deshacer_conversion", { area, lote: carga.lote, motivo: "no es una conversión" }), (e) => falla("invalido")(e) && /no es el de una conversión/.test((e as Error).message));
  assert.deepEqual(await instantanea(), antes, "ni se soltaron las colecciones ni se archivó lo de la carga");
  // un lote que no existe en esta área, tampoco
  await assert.rejects(correr(ana, "casa.deshacer_conversion", { area, lote: randomUUID(), motivo: "no existe" }), falla("no_existe"));
});

test("deshacer la conversión: las colecciones vuelven a ser del área, lo que se creó se archiva y lo de antes queda como estaba", async () => {
  await assert.rejects(correr(beto, "casa.deshacer_conversion", { area, lote, motivo: "no" }), falla("sin_permiso"));
  const r = await correr(ana, "casa.deshacer_conversion", { area, lote, motivo: "me arrepentí" });
  assert.ok(r.deshechos > 10);
  const d = await instantanea();
  assert.ok(d.colecciones.every((c) => c.owner_module === null && !c.module_writes_only), "ya no son del módulo");
  assert.deepEqual(d.colecciones.filter((c) => c.archived).map((c) => c.key), ["ausencias", "gastos", "hechos", "liquidaciones", "partes"]);
  // cada registro vuelve a como estaba: mismos datos y mismo autor
  const ahora = new Map(d.registros.map((x) => [x.id, x]));
  for (const antes of antesDeConvertir.registros) {
    assert.deepEqual(ahora.get(antes.id)!.data, antes.data);
    assert.equal(ahora.get(antes.id)!.created_by, antes.created_by);
  }
  assert.deepEqual(d.tableros.filter((t) => t.visible).map((t) => t.name), antesDeConvertir.tableros.map((t) => t.name), "los tableros de la plantilla vuelven y los de Casa se ocultan");
  // el área ya no responde como de Casa
  await assert.rejects(correr(ana, "casa.resumen_casa", { area }), falla("invalido"));
  // y lo deshecho no se deshace dos veces
  await assert.rejects(correr(ana, "casa.deshacer_conversion", { area, lote, motivo: "otra vez" }));
});

test("volver a convertir tras deshacer funciona: restaura lo archivado, vuelve a asignar y deja el área como la primera vez", async () => {
  const r = await correr(ana, "casa.convertir_area", { area, motivo: "ahora sí" });
  assert.equal(r.ya_convertida, false);
  assert.deepEqual([r.colecciones.creadas, r.colecciones.restauradas.sort()], [[], ["ausencias", "gastos", "hechos", "liquidaciones", "partes"]]);
  assert.deepEqual([r.quehaceres.con_responsable, r.quehaceres.con_frecuencia], [3, 4]);
  assert.deepEqual([r.tableros.reemplazados.sort(), r.tableros.restaurados.sort()], [["Hoy en casa", "Vencimientos y despensa"], ["Constancia", "Dinero de la casa"]]);
  const res = await correr(ana, "casa.resumen_casa", { area, hoy: HOY });
  assert.equal(res.quehaceres.find((q: any) => q.tarea === "Lavar el baño").nombre, "Beto");
  assert.ok((await instantanea()).colecciones.filter((c) => c.key !== "notas").every((c) => c.owner_module === "casa" && !c.archived));
});

test("la matriz de la invitada: con datos hace lo cotidiano y no define; con leer, solo mira; la ajena, nada", async () => {
  const cotidiano: [string, object][] = [
    ["anadir_al_super", { cosa: "Café", motivo: "falta" }],
    ["marcar_comprado", { producto: "Pan", motivo: "ya" }],
    ["hacer_quehacer", { quehacer: "Lavar el baño", motivo: "hecho" }],
    ["registrar_gasto", { concepto: "Gas", monto: "300.00", motivo: "gas" }],
    ["registrar_vencimiento", { concepto: "Seguro", fecha: HOY, motivo: "seguro" }],
  ];
  for (const [id, entrada] of cotidiano) {
    // Beto (datos) puede; Carla (leer) no; Dani ni lo ve
    assert.ok(await correr(beto, `casa.${id}`, { area, ...entrada }), id);
    await assert.rejects(correr(carla, `casa.${id}`, { area, ...entrada }), falla("sin_permiso"), id);
    await assert.rejects(correr(dani, `casa.${id}`, { area, ...entrada }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), id);
  }
  // decidir cada cuánto toca y entre quiénes rota es de quien define
  await assert.rejects(correr(beto, "casa.definir_quehacer", { area, tarea: "Regar", cada_dias: 2, motivo: "plantas" }), falla("sin_permiso"));
  assert.ok(await correr(ana, "casa.definir_quehacer", { area, tarea: "Regar", cada_dias: 2, rotacion: ["Ana", "Beto"], motivo: "plantas" }));
  // el gasto de Beto se repartió entre quienes anotan (Ana y Beto), no con Carla, que solo lee
  const r = await correr(ana, "casa.resumen_casa", { area, hoy: HOY, campos: ["saldos"] });
  assert.deepEqual(r.saldos.mios[0].lineas, ["Le debes $150.00 a Beto"]);
  assert.deepEqual((await correr(carla, "casa.resumen_casa", { area, hoy: HOY, campos: ["saldos"] })).saldos.mios, [{ moneda: "MXN", saldo: "0.00", frase: "Estás a mano", lineas: [] }]);
  assert.equal(r.saldos.cuadra, true);
  // lo que Beto hizo queda a su nombre en el libro
  const quien = await sql("select distinct actor_user_id from ledger where area_id = $1 and reason in ('gas', 'falta')", [area]);
  assert.deepEqual(quien.map((x) => x.actor_user_id).sort(), [beto.userId]);
});
