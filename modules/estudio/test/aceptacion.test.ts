import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createArea, createCollection, createDashboard, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type ActionDef, createRegistry, runAction } from "@nodo/plugin-sdk";
import { accionesEstudio } from "../src/acciones.ts";
import { DE_PLANTILLA, colecciones } from "../src/esquema.ts";
import { pendientesDe } from "../src/avisos.ts";
import { leer } from "../src/leer.ts";
import { tablerosEstudio } from "../src/tableros.ts";

// Lo que Estudio hace de punta a punta con la base de verdad: libros, lecturas, frases, lecciones, entregas, la conversión del área de la
// plantilla (sin perder nada, y deshecha) y el paso de lo comprado en «Por comprar» al librero.

const porComprar = [{ id: "deseados.comprado" }] as unknown as ActionDef[];
const acciones = accionesEstudio(porComprar);
const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
const motivo = "preparo la prueba";
const HOY = "2026-12-23";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object, a = area) => runAction(pool, registro, actor, `estudio.${id}`, { area: a, ...entrada }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  area = ((await runAction(pool, registro, ana, "estudio.crear_estudio", { espacio, motivo })) as any).area;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("un área nueva trae sus ocho colecciones del módulo y sus tres tableros, todos válidos", async () => {
  const cols = await sql("select key, owner_module from collections where area_id = $1 and key <> 'notas' order by key", [area]);
  assert.deepEqual(cols.map((c) => c.key), Object.keys(colecciones).sort());
  assert.ok(cols.every((c) => c.owner_module === "estudio"));
  const tableros = await sql("select name, definition from dashboards where area_id = $1 order by name", [area]);
  assert.deepEqual(tableros.map((t) => t.name), ["Estudio y apuntes", "Lecturas", "Semestre"]);
  for (const t of tableros) assert.doesNotThrow(() => validateDashboard(t.definition));
  const r = await correr(ana, "resumen_estudio", {});
  assert.deepEqual([r.libros, r.materias, r.entregas], [[], [], []]);
});

test("un libro se crea una vez; leer páginas lleva la cuenta, el ritmo y el final; archivar se deshace entero", async () => {
  const l = await correr(ana, "definir_libro", { titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, color: "Terracota", motivo });
  assert.equal(l.creado, true);
  assert.equal((await correr(ana, "definir_libro", { titulo: " pedro páramo ", autor: "juan rulfo", paginas: 144, motivo })).repetido, true);
  await assert.rejects(correr(ana, "definir_libro", { titulo: "Sin páginas", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "definir_libro", { libro: "Pedro Páramo", leidas: 500, motivo }), falla("invalido"));

  await assert.rejects(correr(ana, "leer_paginas", { paginas: 20, motivo }), falla("invalido"));
  const a = await correr(ana, "leer_paginas", { libro: "Pedro Páramo", paginas: 20, fecha: "2026-12-20", motivo });
  assert.deepEqual([a.contadas, a.leidas, a.estado, a.termino, a.ritmo.termina], [20, 20, "Leyendo", false, null]);
  assert.match(a.ritmo.razon, /días de lectura/);
  await correr(ana, "leer_paginas", { paginas: 20, fecha: "2026-12-21", motivo });
  const c = await correr(ana, "leer_paginas", { libro: "Pedro Páramo", paginas: 20, motivo });
  assert.equal(c.leidas, 60);
  assert.ok(c.ritmo.termina && c.ritmo.frase.startsWith("A este ritmo lo acabas el"));
  await assert.rejects(correr(ana, "leer_paginas", { paginas: 5, fecha: "2099-01-01", motivo }), falla("invalido"));
  const r = (await correr(ana, "resumen_estudio", { hoy: HOY })).libros[0];
  assert.deepEqual([r.porcentaje, r.estado, r.color, r.empezado], [41, "Leyendo", "Terracota", "2026-12-20"]);

  const fin = await correr(ana, "leer_paginas", { paginas: 500, motivo });
  assert.deepEqual([fin.contadas, fin.estado, fin.termino, fin.leidas], [84, "Leído", true, 144]);
  assert.equal((await sql("select data->>'terminado' as t from records where id = $1", [fin.libro]))[0].t.length, 10);
  await assert.rejects(correr(ana, "leer_paginas", { paginas: 5, motivo }), falla("invalido"));

  const f = await correr(ana, "guardar_frase", { libro: "Pedro Páramo", texto: "Vine a Comala porque me dijeron que acá vivía mi padre.", pagina: 7, motivo });
  assert.equal((await correr(ana, "guardar_frase", { libro: "Pedro Páramo", texto: " vine a comala porque me dijeron que acá vivía mi padre. ", motivo })).repetido, true);
  assert.equal((await correr(ana, "resumen_estudio", {})).frases_n, 1);

  const ar = await correr(ana, "archivar_libro", { libro: "Pedro Páramo", motivo });
  assert.equal(ar.archivados, 1 + 4 + 1);
  assert.deepEqual((await correr(ana, "resumen_estudio", {})).libros, []);
  await withActor(pool, ana, async (tx) => {
    const { undoBatch } = await import("@nodo/db");
    await undoBatch(tx, ar.lote, "me equivoqué");
  });
  const de_vuelta = await correr(ana, "resumen_estudio", {});
  assert.deepEqual([de_vuelta.libros.length, de_vuelta.frases_n, de_vuelta.libros[0].leidas], [1, 1, 144]);
  assert.equal(f.repetido, false);
});

test("cursos: las lecciones dan el avance, lo hecho se deshace y la materia no se repite", async () => {
  const m = await correr(ana, "definir_materia", { nombre: "Curso de TypeScript", tipo: "Curso", profesor: "Plataforma", avance: 5, motivo });
  assert.equal((await correr(ana, "definir_materia", { nombre: "curso de typescript", motivo })).repetido, true);
  const l = await correr(ana, "anadir_lecciones", { materia: "Curso de TypeScript", titulos: ["Tipos", "Genéricos", "Módulos", "tipos"], motivo });
  assert.deepEqual([l.anadidas, l.repetidas, l.avance], [3, 1, 0]);
  const lista = (await correr(ana, "resumen_estudio", {})).materias[0].lista;
  const hecha = await correr(ana, "marcar_leccion", { leccion: lista[0].id, motivo });
  assert.deepEqual([hecha.avance, hecha.ya_estaba, hecha.siguiente.titulo], [33, false, "Genéricos"]);
  assert.equal((await correr(ana, "marcar_leccion", { leccion: lista[0].id, motivo })).ya_estaba, true);
  assert.equal((await sql("select data->>'avance' as a from records where id = $1", [m.materia]))[0].a, "33");
  const atras = await correr(ana, "marcar_leccion", { leccion: lista[0].id, hecha: false, motivo });
  assert.equal(atras.avance, 0);
  await correr(ana, "marcar_leccion", { leccion: lista[0].id, motivo });
  await correr(ana, "marcar_leccion", { leccion: lista[1].id, motivo });
  const r = (await correr(ana, "resumen_estudio", {})).materias[0];
  assert.deepEqual([r.avance, r.lecciones.hechas, r.lecciones.total, r.siguiente.titulo], [67, 2, 3, "Módulos"]);
});

test("entregas y estudio: salen en «Tu día» desde un día antes, se marcan y se suman las horas", async () => {
  await correr(ana, "definir_materia", { nombre: "Cálculo", motivo });
  const e = await correr(ana, "anotar_entrega", { materia: "Cálculo", entrega: "Tarea de derivadas", fecha: "2026-12-24", motivo });
  assert.equal((await correr(ana, "anotar_entrega", { materia: "Cálculo", entrega: "tarea de derivadas", fecha: "2026-12-24", motivo })).repetido, true);
  await correr(ana, "anotar_entrega", { materia: "Cálculo", entrega: "Parcial", fecha: "2026-12-30", tipo: "Examen", motivo });
  await correr(ana, "anotar_estudio", { materia: "Cálculo", minutos: 90, fecha: "2026-12-22", motivo });
  await correr(ana, "anotar_estudio", { materia: "Cálculo", minutos: 45, fecha: HOY, motivo });
  const datos = await withActor(pool, ana, (tx) => leer(tx, area));
  const hoy = pendientesDe(datos, HOY, false, true);
  assert.deepEqual(hoy.map((p) => p.texto), ["Tarea: Tarea de derivadas"]);
  assert.equal(hoy[0]!.accion?.nombre, "estudio.hacer_entrega");
  assert.equal(pendientesDe(datos, HOY, true).length, 2, "el examen a siete días solo en el resumen completo");
  assert.equal(pendientesDe(datos, HOY, false, false)[0]!.accion, undefined);
  assert.equal((await correr(ana, "hacer_entrega", { entrega: e.entrega, motivo })).ya_estaba, false);
  assert.equal((await correr(ana, "resumen_estudio", { hoy: HOY })).estudio.semana_min, 135);
  assert.equal((await correr(ana, "resumen_estudio", { hoy: HOY })).entregas.length, 1);
});

test("lo comprado en «Por comprar» pasa al librero una sola vez", async () => {
  const dArea = await withActor(pool, ana, async (tx) => {
    const a = await createArea(tx, { workspaceId: espacio, name: "Por comprar", module: "deseados", reason: motivo });
    const c = await createCollection(tx, { areaId: a.id, key: "deseados", name: "Por comprar", schema: { campos: { cosa: { tipo: "texto" }, estado: { tipo: "texto" }, comprado: { tipo: "booleano" }, comprado_el: { tipo: "fecha" } } }, reason: motivo });
    return { area: a.id, coleccion: c.id };
  });
  const deseo = async (cosa: string, estado: string) => (await sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [espacio, dArea.area, dArea.coleccion, JSON.stringify({ cosa, estado, comprado: estado === "Comprado", comprado_el: "2026-12-01" }), ana.userId]))[0].id as string;
  await sql("update collections set owner_module = 'deseados' where id = $1", [dArea.coleccion]);
  const [libro, otro] = [await deseo("Dune", "Comprado"), await deseo("Audífonos", "Deseado")];
  assert.deepEqual((await correr(ana, "comprados_de_por_comprar", {})).comprados.map((c: any) => c.cosa), ["Dune"]);
  await assert.rejects(correr(ana, "traer_de_por_comprar", { deseado: otro, paginas: 100, motivo }), falla("invalido"));
  const t = await correr(ana, "traer_de_por_comprar", { deseado: libro, paginas: 600, autor: "Frank Herbert", motivo });
  assert.equal(t.creado, true);
  assert.equal((await correr(ana, "traer_de_por_comprar", { deseado: libro, paginas: 600, motivo })).repetido, true);
  assert.deepEqual((await correr(ana, "comprados_de_por_comprar", {})).comprados, []);
  const l = (await correr(ana, "resumen_estudio", {})).libros.find((x: any) => x.titulo === "Dune");
  assert.deepEqual([l.estado, l.deseado, l.paginas], ["Por leer", libro, 600]);
  await assert.rejects(correr(beto, "comprados_de_por_comprar", {}), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  const sinCompuesta = createRegistry(accionesEstudio());
  await assert.rejects(runAction(pool, sinCompuesta, ana, "estudio.comprados_de_por_comprar", { area }), falla("no_disponible"));
});

// ---------- la conversión ----------

/** Un área hecha como la plantilla genérica de antes: sin dueño, con sus cuatro colecciones, sus dos tableros y registros con historia. */
async function areaGenerica() {
  const ids: Record<string, string> = {};
  const a = await withActor(pool, ana, async (tx) => {
    const nueva = await createArea(tx, { workspaceId: espacio, name: "Mi estudio", module: "estudio", reason: motivo });
    for (const k of DE_PLANTILLA) {
      const { tipo: _t, ...campos } = colecciones[k]!.campos;
      const sinTipo = k === "materias" ? campos : colecciones[k]!.campos;
      ids[k] = (await createCollection(tx, { areaId: nueva.id, key: k, name: colecciones[k]!.nombre, schema: { campos: sinTipo, orden: Object.keys(sinTipo) }, reason: motivo })).id;
    }
    const [semestre, apuntes] = tablerosEstudio(ids);
    await createDashboard(tx, { areaId: nueva.id, name: "Semestre", definition: validateDashboard({ bloques: [{ id: "mio", tipo: "cifra", ancho: 4, opciones: { titulo: "Lo mío", coleccion: ids.entregas, operacion: "cuenta" } }] }), reason: motivo });
    await createDashboard(tx, { areaId: nueva.id, name: "Estudio y apuntes", definition: validateDashboard(apuntes!.definicion), reason: motivo });
    void semestre;
    return nueva.id;
  });
  const alta = async (k: string, data: object) => (await sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [espacio, a, ids[k], JSON.stringify(data), ana.userId]))[0].id as string;
  const m = await alta("materias", { materia: "Cálculo", profesor: "Prof. Ramírez", avance: 40, calificacion: 85 });
  await alta("entregas", { entrega: "Examen", materia: m, fecha: "2026-12-30", tipo: "Examen", hecha: false });
  await alta("sesiones", { fecha: "2026-12-20", materia: m, minutos: 60 });
  await alta("apuntes", { titulo: "Límites", materia: m });
  return { area: a, ids, materia: m };
}

const foto = async (a: string) => ({
  registros: await sql("select r.id, r.version, r.data, r.created_by, r.collection_id from records r where r.area_id = $1 order by r.id", [a]),
  libro: await sql("select count(*)::int as n from ledger where area_id = $1", [a]),
  tableros: await sql("select id, name, version, visible, definition from dashboards where area_id = $1 order by id", [a]),
  colecciones: await sql("select id, key, version, owner_module, archived, schema from collections where area_id = $1 and key <> 'notas' order by key", [a]),
});

test("el área de la plantilla se ve «invalido» hasta convertirla; convertir no pierde nada y repetir no cambia nada", async () => {
  const g = await areaGenerica();
  await assert.rejects(correr(ana, "resumen_estudio", {}, g.area), falla("invalido"));
  const antes = await foto(g.area);

  const ensayo = await correr(ana, "convertir_estudio", { motivo, prueba: true }, g.area);
  assert.equal(ensayo.prueba, true);
  assert.deepEqual(await foto(g.area), antes, "el ensayo no escribe nada");

  const r = await correr(ana, "convertir_estudio", { motivo }, g.area);
  assert.equal(r.ya_convertida, false);
  assert.deepEqual(r.colecciones.creadas, ["libros", "lecturas", "frases", "lecciones"]);
  assert.deepEqual(r.colecciones.adoptadas, ["materias", "entregas", "apuntes", "sesiones"]);
  assert.deepEqual(r.colecciones.con_campos_nuevos, [{ coleccion: "materias", campos: ["tipo"] }]);
  assert.deepEqual(r.tableros.creados.sort(), ["Lecturas", "Semestre (Estudio)"], "el editado se queda y el nuevo va aparte; el intacto no se toca");
  const despues = await foto(g.area);
  assert.deepEqual(despues.registros, antes.registros, "ni un registro cambió: mismos ids, versiones, datos y autoría");
  assert.equal(despues.tableros.find((t) => t.name === "Semestre").version, antes.tableros.find((t) => t.name === "Semestre").version);
  assert.deepEqual(despues.tableros.find((t) => t.name === "Estudio y apuntes"), antes.tableros.find((t) => t.name === "Estudio y apuntes"));
  assert.ok(despues.colecciones.every((c) => c.owner_module === "estudio"));

  const resumen = await correr(ana, "resumen_estudio", { hoy: HOY }, g.area);
  assert.deepEqual([resumen.materias[0].materia, resumen.materias[0].avance, resumen.materias[0].tipo, resumen.entregas.length, resumen.estudio.semana_min], ["Cálculo", 40, "Materia", 1, 60]);
  await correr(ana, "definir_libro", { titulo: "Un libro", paginas: 10, motivo }, g.area);

  const otra = await correr(ana, "convertir_estudio", { motivo }, g.area);
  assert.deepEqual([otra.ya_convertida, otra.lote], [true, null]);
  await assert.rejects(correr(beto, "convertir_estudio", { motivo }, g.area), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(correr(ana, "convertir_estudio", { motivo }, (await withActor(pool, ana, (tx) => createArea(tx, { workspaceId: espacio, name: "Otra", module: "libre", reason: motivo }))).id), falla("invalido"));
});

test("deshacer la conversión devuelve el área a como estaba, con sus registros intactos", async () => {
  const g = await areaGenerica();
  const antes = await foto(g.area);
  const r = await correr(ana, "convertir_estudio", { motivo }, g.area);
  const hecho = await correr(ana, "deshacer_conversion_estudio", { lote: r.lote, motivo: "no la quiero" }, g.area);
  assert.ok(hecho.deshechos > 0);
  const despues = await foto(g.area);
  assert.deepEqual(despues.registros, antes.registros);
  assert.deepEqual(despues.colecciones.filter((c) => DE_PLANTILLA.includes(c.key)).map((c) => [c.key, c.owner_module]), DE_PLANTILLA.map((k) => [k, null]).sort());
  assert.ok(despues.colecciones.filter((c) => !DE_PLANTILLA.includes(c.key)).every((c) => c.archived));
  assert.deepEqual(despues.tableros.filter((t) => t.visible).map((t) => t.name).sort(), ["Estudio y apuntes", "Semestre"]);
  await assert.rejects(correr(ana, "resumen_estudio", {}, g.area), falla("invalido"));
  await assert.rejects(correr(ana, "deshacer_conversion_estudio", { lote: randomUUID(), motivo }, g.area), falla("no_existe"));
});
