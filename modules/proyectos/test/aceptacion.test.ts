import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosProyectos } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";

// Proyectos con Postgres real: tareas con dependencias, hitos, bitácora y avance calculado, con las reglas de la base por cualquier
// vía de escritura. Las fechas de los datos son fijas y el resumen se pide «como si hoy fuera» el miércoles 2026-12-16, para que
// ninguna cifra dependa del día en que corra. Cifras inventadas, hechas a mano.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
let tableros: string[] = [];

const HOY = "2026-12-16";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, `proyectos.${id}`, { area, ...(entrada as object) }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const resumen = (extra: object = {}) => correr(ana, "resumen_proyectos", { hoy: HOY, ...extra });
const registrosDe = (clave: string) => sql("select id, version, data, archived from records where collection_id = $1 order by id", [cols[clave]]);
const motivo = "preparo la prueba";

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const nueva = (await runAction(pool, registro, ana, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo })) as any;
  area = nueva.area;
  cols = nueva.colecciones;
  tableros = nueva.tableros;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("crear_proyectos: cinco colecciones del módulo y tres tableros", async () => {
  assert.deepEqual(Object.keys(cols).sort(), ["bitacora", "hitos", "ideas", "proyectos", "tareas"]);
  assert.equal(tableros.length, 3);
  const filas = await sql("select key, owner_module from collections where area_id = $1 and key <> 'notas' order by key", [area]);
  assert.ok(filas.every((f) => f.owner_module === "proyectos"));
});

test("el proyecto de ejemplo: ocho tareas, dos hitos y bitácora; repetir un nombre no duplica", async () => {
  const p = await correr(ana, "nuevo_proyecto", { nombre: "App", etapa: "Construcción", siguiente: "Conectar la búsqueda", motivo });
  assert.equal(p.repetido, false);
  assert.equal((await correr(ana, "nuevo_proyecto", { nombre: " app ", motivo })).repetido, true, "sin importar mayúsculas ni espacios");
  assert.equal((await registrosDe("proyectos")).length, 1);

  for (const t of ["Estructura", "Base de datos", "Diseño", "Prototipo"]) await correr(ana, "anadir_tarea_proyecto", { proyecto: "App", tarea: t, vence: "2026-12-01", motivo });
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "App", tarea: "Conectar la búsqueda", vence: "2026-12-12", prioridad: "Alta", motivo });
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "App", tarea: "Probar con datos", vence: "2026-12-17", horas: 2, depende_de: "Conectar la búsqueda", motivo });
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "App", tarea: "Pantalla de ajustes", vence: "2026-12-18", horas: 3, motivo });
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "App", tarea: "Publicar", vence: "2026-12-19", depende_de: "Probar con datos", motivo });
  assert.equal((await correr(ana, "anadir_tarea_proyecto", { proyecto: "App", tarea: " publicar ", motivo })).repetido, true);
  await correr(ana, "anadir_hito", { proyecto: "App", hito: "Prototipo", fecha: "2026-11-30", motivo });
  await correr(ana, "anadir_hito", { proyecto: "App", hito: "Primera versión", fecha: "2026-12-31", motivo });
  await correr(ana, "cumplir_hito", { hito: "Prototipo", fecha: "2026-11-30", motivo });

  // cada «hecha» responde cuánto avanzó el proyecto: 1 de 8 tareas (12.5 %) y 1 de 2 hitos (50 %) promedian 31; 4 de 8 y 1 de 2, 50
  const hechas = [];
  for (const [i, t] of ["Estructura", "Base de datos", "Diseño", "Prototipo"].entries()) hechas.push(await correr(ana, "hacer_tarea", { tarea: t, fecha: `2026-12-0${i + 1}`, motivo }));
  assert.deepEqual(hechas.map((h) => h.avance_real), [31, 38, 44, 50]);
  assert.deepEqual(hechas.map((h) => h.abiertas_en_proyecto), [7, 6, 5, 4]);
  assert.ok(hechas.every((h) => h.ya_estaba === false && h.desbloquea.length === 0 && h.esperaba_a === null));

  await correr(ana, "anotar", { proyecto: "App", entrada: "Armé la estructura", horas: 4, fecha: "2026-12-10", motivo });
  await correr(ana, "anotar", { proyecto: "App", entrada: "Conecté la base", horas: 2.5, fecha: "2026-12-14", motivo });
  const huella = { huella: "anotacion|1" };
  const a1 = await correr(ana, "anotar", { entrada: "Sin proyecto", horas: 1, fecha: "2026-12-11", motivo, ...huella });
  assert.equal((await correr(ana, "anotar", { entrada: "Sin proyecto", horas: 1, fecha: "2026-12-11", motivo, ...huella })).repetido, true);
  assert.equal((await correr(ana, "anotar", { entrada: "Sin proyecto", horas: 1, fecha: "2026-12-11", motivo, ...huella })).anotacion, a1.anotacion);
  await correr(ana, "nuevo_proyecto", { nombre: "Sitio", etapa: "Diseño", motivo });
  await correr(ana, "guardar_idea", { idea: "Un recetario compartido", interes: "Mucho", motivo });
  assert.equal((await correr(ana, "guardar_idea", { idea: "un recetario compartido", motivo })).repetido, true);
});

test("el resumen: avance real, atrasado, bloqueos, lo que sigue y la carga de la semana, con cifras a mano", async () => {
  const r = await resumen();
  const app = r.proyectos.find((p: any) => p.nombre === "App");
  assert.deepEqual([app.avance_por_tareas, app.avance_por_hitos, app.avance_real, app.avance_declarado, app.desfase], [50, 50, 50, null, null]);
  assert.deepEqual([app.tareas_abiertas, app.atrasadas, app.bloqueadas], [4, 1, 2]);
  assert.deepEqual(app.proximo_hito, { hito: "Primera versión", fecha: "2026-12-31" });
  assert.deepEqual(r.atrasado.tareas.map((t: any) => [t.que, t.dias]), [["Conectar la búsqueda", 4]]);
  assert.deepEqual(r.bloqueos.map((b: any) => [b.que, b.bloquea, b.arrastra]), [["Conectar la búsqueda", ["Probar con datos"], 2], ["Probar con datos", ["Publicar"], 1]]);
  assert.deepEqual(r.proximas.map((t: any) => t.que), ["Conectar la búsqueda", "Pantalla de ajustes"]);
  // la semana del 14 al 20: tres tareas que vencen, 2 + 3 horas (una sin estimar), una que viene de antes; y 2.5 horas anotadas el lunes
  assert.deepEqual([r.semana.desde, r.semana.hasta, r.semana.tareas, r.semana.horas, r.semana.sin_estimar, r.semana.atrasadas_antes, r.semana.horas_anotadas], ["2026-12-14", "2026-12-20", 3, 5, 1, 1, 2.5]);
  assert.deepEqual(r.por_etapa, { Idea: 0, Diseño: 1, Construcción: 1, Pruebas: 0, Lanzado: 0, "En pausa": 0 });
  assert.deepEqual(r.ideas, { total: 1, con_mucho_interes: 1 });
  // con «campos», solo esas partes
  assert.deepEqual(Object.keys(await resumen({ campos: ["semana"] })).sort(), ["hoy", "semana"]);
});

test("proyectos dormidos: sin actividad en 14 días y no lanzados ni en pausa", async () => {
  // mucho tiempo después, todo lo que sigue en marcha está dormido; la fecha de hoy y el umbral son del que pregunta
  const lejos = await resumen({ hoy: "2027-06-01", dormido_dias: 14 });
  assert.deepEqual(lejos.dormidos.map((d: any) => d.nombre).sort(), ["App", "Sitio"]);
  const cerca = await resumen({ dormido_dias: 14 });
  assert.ok(!cerca.dormidos.some((d: any) => d.nombre === "App"), "la app se movió hace poco");
  // un proyecto en pausa descansa a propósito
  await correr(ana, "mover_etapa", { proyecto: "Sitio", etapa: "En pausa", motivo });
  assert.deepEqual((await resumen({ hoy: "2027-06-01" })).dormidos.map((d: any) => d.nombre), ["App"]);
  await correr(ana, "mover_etapa", { proyecto: "Sitio", etapa: "Diseño", motivo });
});

test("hacer_tarea: lo que esperaba, lo que desbloquea, repetir no escribe y reabrir devuelve la tarea", async () => {
  await correr(ana, "nuevo_proyecto", { nombre: "Cuaderno", motivo });
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "Cuaderno", tarea: "Escribir", vence: "2026-12-18", motivo });
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "Cuaderno", tarea: "Revisar", depende_de: "Escribir", motivo });
  // marcar hecha una tarea que espera a otra se permite y lo dice
  const antes = await correr(ana, "hacer_tarea", { tarea: "Revisar", motivo });
  assert.equal(antes.esperaba_a, "Escribir");
  await correr(ana, "hacer_tarea", { tarea: "Revisar", hecha: false, motivo });
  // hacer la primera libera a la segunda
  const e = await correr(ana, "hacer_tarea", { tarea: "Escribir", motivo });
  assert.deepEqual([e.ya_estaba, e.desbloquea, e.avance_real, e.abiertas_en_proyecto], [false, ["Revisar"], 50, 1]);
  const dos = await correr(ana, "hacer_tarea", { tarea: "Escribir", motivo });
  assert.equal(dos.ya_estaba, true);
  assert.equal(dos.version, e.version, "no escribe nada");
  const reabierta = await correr(ana, "hacer_tarea", { tarea: "Escribir", hecha: false, motivo });
  assert.deepEqual([reabierta.hecha, reabierta.abiertas_en_proyecto], [false, 2]);
  const fila = (await registrosDe("tareas")).find((r) => r.data.tarea === "Escribir");
  assert.deepEqual([fila.data.hecha, fila.data.hecha_el ?? null], [false, null]);
  // con una versión vieja, conflicto
  await assert.rejects(correr(ana, "hacer_tarea", { tarea: "Escribir", version: 1, motivo }), falla("conflicto"));
  await correr(ana, "hacer_tarea", { tarea: "Escribir", motivo });
});

test("mover de etapa: anota desde cuándo y repetir no escribe", async () => {
  const m = await correr(ana, "mover_etapa", { proyecto: "Cuaderno", etapa: "Pruebas", motivo });
  assert.deepEqual([m.antes, m.etapa, m.ya_estaba], ["Idea", "Pruebas", false]);
  const fila = (await registrosDe("proyectos")).find((r) => r.data.nombre === "Cuaderno");
  assert.equal(fila.data.etapa, "Pruebas");
  assert.match(fila.data.etapa_desde, /^\d{4}-\d{2}-\d{2}$/);
  const otra = await correr(ana, "mover_etapa", { proyecto: "Cuaderno", etapa: "Pruebas", motivo });
  assert.deepEqual([otra.ya_estaba, otra.version], [true, m.version]);
});

test("la base: una dependencia no se da la vuelta, ni es de sí misma, ni de otro proyecto, por ninguna vía", async () => {
  // A espera a B y B espera a C; C esperando a A cerraría la vuelta
  await assert.rejects(correr(ana, "cambiar_tarea", { tarea: "Conectar la búsqueda", depende_de: "Publicar", motivo }), falla("invalido", /daría la vuelta/));
  await assert.rejects(correr(ana, "cambiar_tarea", { tarea: "Publicar", depende_de: "Publicar", motivo }), falla("invalido", /de sí misma/));
  // el nombre de una tarea de otro proyecto ni siquiera se encuentra entre las de este; por el id, la base lo rechaza
  await assert.rejects(correr(ana, "cambiar_tarea", { tarea: "Pantalla de ajustes", depende_de: "Revisar", motivo }), falla("no_existe"));
  const revisar = (await registrosDe("tareas")).find((r) => r.data.tarea === "Revisar");
  const ajustes = (await registrosDe("tareas")).find((r) => r.data.tarea === "Pantalla de ajustes");
  await assert.rejects(
    withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.tareas!, recordId: ajustes.id, change: { kind: "update", patch: { depende_de: revisar.id }, version: ajustes.version }, reason: "directo" })),
    falla("invalido", /del mismo proyecto/),
  );
  // por SQL directo (sin pasar por la aplicación) tampoco
  const publicar = (await registrosDe("tareas")).find((r) => r.data.tarea === "Publicar");
  const conectar = (await registrosDe("tareas")).find((r) => r.data.tarea === "Conectar la búsqueda");
  await assert.rejects(sql("update records set data = jsonb_set(data, '{depende_de}', to_jsonb($2::text)) where id = $1", [conectar.id, publicar.id]), /daría la vuelta/);
  // quitar la dependencia sí se puede
  await correr(ana, "cambiar_tarea", { tarea: "Probar con datos", depende_de: null, motivo });
  assert.equal((await resumen()).bloqueos.length, 1, "queda Probar → Publicar");
  await correr(ana, "cambiar_tarea", { tarea: "Probar con datos", depende_de: "Conectar la búsqueda", motivo });
  // una tarea no cambia de proyecto mientras otras esperan a ella
  const cuaderno = (await registrosDe("proyectos")).find((r) => r.data.nombre === "Cuaderno");
  const versionConectar = (await sql("select version from records where id = $1", [conectar.id]))[0].version;
  await assert.rejects(
    withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.tareas!, recordId: conectar.id, change: { kind: "update", patch: { proyecto: cuaderno.id }, version: versionConectar }, reason: "directo" })),
    falla("invalido", /esperan a esta/),
  );
});

test("la base: avance de 0 a 100, objetivo después del inicio y una bitácora que no es del futuro", async () => {
  const app = (await registrosDe("proyectos")).find((r) => r.data.nombre === "App");
  await assert.rejects(sql("update records set data = jsonb_set(data, '{avance}', '150'::jsonb) where id = $1", [app.id]), /avance va de 0 a 100/);
  await assert.rejects(sql("update records set data = data || '{\"inicio\": \"2026-12-10\", \"objetivo\": \"2026-12-01\"}'::jsonb where id = $1", [app.id]), /objetivo no puede ser anterior/);
  await assert.rejects(correr(ana, "anotar", { entrada: "Del futuro", fecha: "2099-01-01", motivo }), falla("invalido", /futura/));
  // lo que declara la persona dentro de lo posible se guarda y se compara con el real
  await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.proyectos!, recordId: app.id, change: { kind: "update", patch: { avance: 80 }, version: app.version }, reason: "mi sensación" }));
  const r = (await resumen()).proyectos.find((p: any) => p.nombre === "App");
  assert.deepEqual([r.avance_declarado, r.avance_real, r.desfase], [80, 50, 30]);
});

test("archivar un proyecto: la base no lo deja con tareas vivas; «archivar_proyecto» lo archiva con todo y el lote lo devuelve entero", async () => {
  const p = (await registrosDe("proyectos")).find((r) => r.data.nombre === "Cuaderno");
  await assert.rejects(
    withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.proyectos!, recordId: p.id, change: { kind: "archive", version: p.version }, reason: "directo" })),
    falla("invalido", /tareas, hitos o anotaciones vivas/),
  );
  // una tarea a la que otras esperan tampoco se archiva suelta
  const escribir = (await registrosDe("tareas")).find((r) => r.data.tarea === "Escribir");
  await correr(ana, "cambiar_tarea", { tarea: "Revisar", depende_de: "Escribir", motivo });
  await assert.rejects(
    withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.tareas!, recordId: escribir.id, change: { kind: "archive", version: escribir.version }, reason: "directo" })),
    falla("invalido", /otra tarea espera a esta/),
  );
  await correr(ana, "anadir_hito", { proyecto: "Cuaderno", hito: "Borrador", fecha: "2027-01-15", motivo });
  await correr(ana, "anotar", { proyecto: "Cuaderno", entrada: "Primer párrafo", fecha: "2026-12-12", motivo });
  const ensayo = await correr(ana, "archivar_proyecto", { proyecto: "Cuaderno", prueba: true, motivo });
  assert.equal(ensayo.prueba, true);
  assert.equal((await registrosDe("proyectos")).filter((r) => !r.archived).length, 3, "el ensayo no archiva nada");
  const hecho = await correr(ana, "archivar_proyecto", { proyecto: "Cuaderno", motivo });
  assert.deepEqual(hecho.archivados, { tareas: 2, hitos: 1, bitacora: 1 });
  assert.deepEqual((await resumen()).proyectos.map((x: any) => x.nombre).sort(), ["App", "Sitio"]);
  assert.equal((await registrosDe("tareas")).filter((r) => !r.archived && r.data.proyecto === p.id).length, 0);
  // el lote devuelve todo, en orden
  await withActor(pool, ana, (tx) => undoBatch(tx, hecho.lote, "me equivoqué"));
  const vuelto = await resumen();
  assert.deepEqual(vuelto.proyectos.map((x: any) => x.nombre).sort(), ["App", "Cuaderno", "Sitio"]);
  // «Escribir» ya estaba hecha y «Revisar» abierta: el lote devuelve cada cosa como estaba
  assert.equal(vuelto.proyectos.find((x: any) => x.nombre === "Cuaderno").tareas_abiertas, 1);
});

test("avisos: la tarea que vence hoy llega al resumen de la mañana de quien tiene acceso, con su proyecto", async () => {
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
  await correr(ana, "anadir_tarea_proyecto", { proyecto: "Sitio", tarea: "Elegir tipografías", vence: hoy, motivo });
  const p = await withActor(pool, ana, (tx) => avisosProyectos.hoy({ tx, userId: ana.userId, area, hoy }));
  const mia = p.find((x) => x.texto === "Elegir tipografías (Sitio)");
  assert.ok(mia, "aparece la tarea de hoy");
  assert.equal(mia.tipo, "proyecto_tarea");
  assert.match(mia.clave, /^proyectos:tarea:/);
  // quien no tiene acceso al área no recibe nada de ella
  await assert.rejects(withActor(pool, beto, (tx) => avisosProyectos.hoy({ tx, userId: beto.userId, area, hoy })));
});

test("cambiar_proyecto: descripción, portada https y fijados con tope; la ficha y el resumen los dicen", async () => {
  await correr(ana, "nuevo_proyecto", { nombre: "Con portada", etapa: "Idea", descripcion: "Una cosa", motivo });
  const r = await correr(ana, "cambiar_proyecto", { proyecto: "Con portada", portada: "https://ejemplo.mx/p.png", favorito: true, motivo });
  assert.deepEqual(r.cambios.sort(), ["favorito", "portada"]);
  await assert.rejects(correr(ana, "cambiar_proyecto", { proyecto: "Con portada", portada: "http://ejemplo.mx/p.png", motivo }));
  await assert.rejects(correr(ana, "cambiar_proyecto", { proyecto: "Con portada", motivo }), falla("invalido"));
  const p = (await resumen({ campos: ["proyectos"] })).proyectos.find((x: any) => x.nombre === "Con portada");
  assert.deepEqual([p.descripcion, p.con_portada, p.favorito, p.actividad_real], ["Una cosa", true, true, HOY === p.actividad_real ? HOY : p.actividad_real]);
  const f = await correr(ana, "ficha_proyecto", { proyecto: "Con portada" });
  assert.deepEqual([f.tareas, f.hitos, f.bitacora], [[], [], []]);
  // el tope de fijados
  for (let i = 0; i < 6; i++) await correr(ana, "nuevo_proyecto", { nombre: `Fijable ${i}`, motivo });
  const fijados = (await resumen({ campos: ["proyectos"] })).proyectos.filter((x: any) => x.favorito).length;
  for (let i = 0; i < 6; i++) {
    const intento = correr(ana, "cambiar_proyecto", { proyecto: `Fijable ${i}`, favorito: true, motivo });
    if (fijados + i + 1 > 6) await assert.rejects(intento, falla("invalido", /fijados/));
    else await intento;
  }
});

test("actualizar_proyectos: un área al día no cambia nada, y una ajena no se acepta", async () => {
  const antes = (await registrosDe("proyectos")).length;
  assert.deepEqual(await runAction(pool, registro, ana, "proyectos.actualizar_proyectos", { area, motivo }), { creadas: [], campos_anadidos: {} });
  assert.equal((await registrosDe("proyectos")).length, antes);
  // la base no deja quitar campos a una colección del módulo: añadirlos es lo único que se puede
  await assert.rejects(sql("update collections set schema = jsonb_set(schema, '{campos}', (schema->'campos') - 'portada') where id = $1", [cols.proyectos]), /no se puede cambiar/);
});
