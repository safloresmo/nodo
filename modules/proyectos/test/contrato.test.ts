import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { sumarDias } from "../src/calculos.ts";
import { acciones, guiaProyectos, instruccionesProyectos, modulo } from "../src/index.ts";

// Lo que toda acción de Proyectos cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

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
const ejemplos: Record<string, object> = {};
const HOY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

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
  const hecha = await correr(ana, "proyectos.crear_proyectos", { espacio, motivo: "preparo la prueba" });
  area = hecha.area;
  tableros = hecha.tableros;
  const proyecto = await correr(ana, "proyectos.nuevo_proyecto", { area, nombre: "App", etapa: "Construcción", motivo: "preparo la prueba" });
  const tarea = await correr(ana, "proyectos.anadir_tarea_proyecto", { area, proyecto: "App", tarea: "Conectar la búsqueda", vence: HOY, motivo: "preparo la prueba" });
  await correr(ana, "proyectos.anadir_hito", { area, proyecto: "App", hito: "Primera versión", fecha: sumarDias(HOY, 10), motivo: "preparo la prueba" });
  await correr(ana, "proyectos.anotar", { area, proyecto: "App", entrada: "Armé la estructura", horas: 2, motivo: "preparo la prueba" });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [tarea.tarea]))).rows[0].id;
  ids = { espacio, area, coleccion: hecha.colecciones.tareas, registro: tarea.tarea, version: tarea.version, renglon: ledger, lote: randomUUID(), tablero: tableros[0]!, invitacion: randomUUID() };
  void proyecto;
  // lo que cada ejemplo con ensayo necesita de verdad
  Object.assign(ejemplos, {
    "proyectos.nuevo_proyecto": { area, nombre: "Proyecto de ensayo", motivo: "ensayo" },
    "proyectos.cambiar_proyecto": { area, proyecto: "App", descripcion: "Ensayo", motivo: "ensayo" },
    "proyectos.ficha_proyecto": { area, proyecto: "App" },
    "proyectos.mover_etapa": { area, proyecto: "App", etapa: "Pruebas", motivo: "ensayo" },
    "proyectos.archivar_proyecto": { area, proyecto: "App", motivo: "ensayo" },
    "proyectos.anadir_tarea_proyecto": { area, proyecto: "App", tarea: "Otra tarea", depende_de: "Conectar la búsqueda", motivo: "ensayo" },
    "proyectos.cambiar_tarea": { area, tarea: "Conectar la búsqueda", prioridad: "Alta", motivo: "ensayo" },
    "proyectos.hacer_tarea": { area, tarea: "Conectar la búsqueda", motivo: "ensayo" },
    "proyectos.anadir_hito": { area, proyecto: "App", hito: "Otro hito", fecha: sumarDias(HOY, 20), motivo: "ensayo" },
    "proyectos.cumplir_hito": { area, hito: "Primera versión", motivo: "ensayo" },
    "proyectos.anotar": { area, entrada: "Algo más", proyecto: "App", horas: 1, motivo: "ensayo" },
    "proyectos.guardar_idea": { area, idea: "Una idea de ensayo", motivo: "ensayo" },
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
    assert.match(a.id, /^proyectos\./);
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

test("las marcas para agentes: lo que administra no se ofrece; lo cotidiano es de nivel «datos» con ensayo; ninguna pide confirmación", () => {
  const sinAgentes = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(sinAgentes, ["proyectos.actualizar_proyectos", "proyectos.convertir_proyectos", "proyectos.crear_proyectos", "proyectos.deshacer_conversion_proyectos"]);
  const cotidiano = acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort();
  assert.deepEqual(cotidiano, ["proyectos.anadir_hito", "proyectos.anadir_tarea_proyecto", "proyectos.anotar", "proyectos.archivar_proyecto", "proyectos.cambiar_proyecto", "proyectos.cambiar_tarea", "proyectos.cumplir_hito", "proyectos.guardar_idea", "proyectos.hacer_tarea", "proyectos.mover_etapa", "proyectos.nuevo_proyecto"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), sinAgentes);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  // nada de esto mueve dinero
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
    // y una persona ajena a la que no se le dio el área tampoco entra
    await assert.rejects(correr(ajena, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && x.id !== "proyectos.deshacer_conversion_proyectos")) {
    const entrada = { ...((ejemplos[a.id] ?? a.ejemplo(ids)) as object), prueba: true };
    const r = await correr(ana, a.id, entrada);
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("los tableros por defecto son válidos y todos sus bloques se calculan", async () => {
  assert.equal(tableros.length, 3);
  for (const t of tableros) {
    const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [t]))).rows[0].definition;
    assert.doesNotThrow(() => validateDashboard(def));
    const v = await correr(ana, "proyectos.ver_tablero_proyectos", { tablero: t, hoy: HOY });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  // la frase de la hoja principal sale de lo que sigue: la tarea de hoy
  const hoy = await correr(ana, "proyectos.ver_tablero_proyectos", { tablero: tableros[0], hoy: HOY });
  assert.equal(hoy.datos.proximas.filas[0].valores.que, "Conectar la búsqueda");
});

test("una colección o un campo del módulo no se archiva ni se cambia, aunque el que escribe sea el dueño", async () => {
  const col = (await withActor(pool, ana, (tx) => tx.query("select id from collections where area_id = $1 and key = 'hitos'", [area]))).rows[0].id;
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [col])), /no se archiva/);
});

test("la guía del módulo existe, dice qué se hace con un toque y que nada pide confirmación", () => {
  assert.ok(guiaProyectos.length > 500 && instruccionesProyectos.length > 50);
  assert.match(guiaProyectos, /hacer_tarea/);
  assert.match(guiaProyectos, /deshacer_carga/);
  assert.match(guiaProyectos, /ninguna mueve dinero/);
});
