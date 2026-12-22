import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Un área de Proyectos de la plantilla genérica, con datos inventados, se convierte al módulo: ensayo, conversión, repetir, deshacer y
// volver a convertir; lo que choca no cambia nada; y quién puede hacerlo.

const registro = createRegistry([...acciones, ...accionesProyectos]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let personal = "";
let area = "";
let cols: Record<string, string> = {};
const HOY = "2026-12-16";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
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
const instantanea = async (a = area) => ({
  registros: await sql("select id, data, version, archived, created_by from records where area_id = $1 order by id", [a]),
  colecciones: await sql("select key, owner_module, module_writes_only, archived, schema from collections where area_id = $1 order by key", [a]),
  tableros: await sql("select name, visible, definition from dashboards where area_id = $1 order by name", [a]),
});
const libro = async () => Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n);
const crear = (clave: string, datos: object) => correr(ana, "nucleo.crear_registro", { coleccion: cols[clave], datos, motivo: "preparo la prueba" });
let lote = "";

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[ana, "ana", "Ana"], [beto, "beto", "Beto"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
  });
  personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.tipo === "personal").espacio;
  const hecha = await correr(ana, "nucleo.crear_area_desde_plantilla", { espacio: personal, plantilla: "proyectos", nombre: "Proyectos", motivo: "mis proyectos" });
  area = hecha.area;
  cols = hecha.colecciones;
  const inv = await correr(ana, "nucleo.invitar_a_area", { usuario: "beto", area, nivel: "datos", motivo: "proyectos compartidos" });
  await correr(beto, "nucleo.responder_invitacion", { invitacion: inv.invitacion, respuesta: "aceptar" });
  const sitio = await crear("proyectos", { nombre: "Sitio", etapa: "Diseño", avance: 15, siguiente: "Elegir tipografías" });
  const app = await crear("proyectos", { nombre: "App", etapa: "Construcción", avance: 45 });
  await crear("tareas", { tarea: "Bocetar la portada", proyecto: sitio.registro, hecha: true, vence: "2026-12-10" });
  await crear("tareas", { tarea: "Elegir tipografías", proyecto: sitio.registro, hecha: false, vence: "2026-12-20" });
  await crear("tareas", { tarea: "Conectar la búsqueda", proyecto: app.registro, hecha: false, vence: "2026-12-18" });
  await crear("bitacora", { fecha: "2026-12-10", proyecto: sitio.registro, entrada: "Boceté", horas: 3 });
  // algo que la base no admitiría hoy (una anotación del futuro): se conserva y se dice
  await crear("bitacora", { fecha: "2099-01-01", entrada: "Del futuro" });
  await crear("ideas", { idea: "Un recetario", interes: "Mucho" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("antes de convertir, el área no es del módulo: el resumen lo dice y su tablero de la plantilla sigue funcionando", async () => {
  await assert.rejects(correr(ana, "proyectos.resumen_proyectos", { area }), falla("invalido", /convertir_proyectos/));
  const [primero] = (await correr(ana, "nucleo.listar_tableros", { area })).tableros;
  const v = await correr(ana, "proyectos.ver_tablero_proyectos", { tablero: primero.tablero, hoy: HOY });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], "se pinta con sus colecciones");
});

test("el ensayo dice qué haría y no cambia nada: ni registros, ni libro, ni colecciones, ni tableros", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "proyectos.convertir_proyectos", { area, motivo: "pruebo", prueba: true });
  assert.equal(r.prueba, true);
  assert.deepEqual(r.colecciones.creadas, ["hitos"]);
  assert.deepEqual(r.colecciones.adoptadas, ["proyectos", "tareas", "ideas", "bitacora"]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("convertir: marca las colecciones, añade campos y la de hitos, reemplaza los tableros que nadie editó y lo dice en el informe", async () => {
  const antes = await instantanea();
  const r = await correr(ana, "proyectos.convertir_proyectos", { area, motivo: "activar Proyectos" });
  lote = r.lote;
  assert.equal(r.ya_convertida, false);
  assert.deepEqual(r.colecciones.creadas, ["hitos"]);
  assert.deepEqual(r.colecciones.adoptadas, ["proyectos", "tareas", "ideas", "bitacora"]);
  assert.deepEqual(r.colecciones.con_campos_nuevos, [
    { coleccion: "proyectos", campos: ["inicio", "objetivo", "etapa_desde", "nota", "descripcion", "portada", "favorito"] },
    { coleccion: "tareas", campos: ["prioridad", "estado", "depende_de", "horas", "hecha_el", "repite", "repite_dia"] },
  ]);
  assert.deepEqual(r.tableros, { creados: ["Por etapas"], reemplazados: ["Mis proyectos", "Bitácora e ideas"], restaurados: [] });
  assert.deepEqual(r.por_revisar.map((x: any) => [x.coleccion, /futura/.test(x.problema)]), [["bitacora", true]]);
  // los registros siguen donde estaban, con su autoría y sus versiones: no se tocó ninguno
  const despues = await instantanea();
  assert.deepEqual(despues.registros, antes.registros);
  assert.ok(despues.colecciones.filter((c) => c.key !== "notas").every((c) => c.owner_module === "proyectos"));
  assert.equal(despues.tableros.length, 3);
});

test("ya convertida, el resumen funciona con lo que había: avance real contra el declarado, lo que sigue y la bitácora", async () => {
  const r = await correr(ana, "proyectos.resumen_proyectos", { area, hoy: HOY });
  const sitio = r.proyectos.find((p: any) => p.nombre === "Sitio");
  const app = r.proyectos.find((p: any) => p.nombre === "App");
  // 1 de 2 tareas del sitio hechas: 50 % contra el 15 % que decía; ninguna de la app: 0 % contra 45 %
  assert.deepEqual([sitio.avance_real, sitio.avance_declarado, sitio.desfase], [50, 15, -35]);
  assert.deepEqual([app.avance_real, app.avance_declarado, app.desfase], [0, 45, 45]);
  assert.deepEqual(r.proximas.map((t: any) => t.que), ["Conectar la búsqueda", "Elegir tipografías"]);
  assert.equal(r.ideas.total, 1);
  for (const t of (await correr(ana, "nucleo.listar_tableros", { area })).tableros) {
    const v = await correr(ana, "proyectos.ver_tablero_proyectos", { tablero: t.tablero, hoy: HOY });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], t.nombre);
  }
  // y las acciones del módulo escriben sobre lo que ya había
  const h = await correr(ana, "proyectos.hacer_tarea", { area, tarea: "Elegir tipografías", motivo: "ya", fecha: "2026-12-12" });
  assert.equal(h.avance_real, 100);
  await correr(ana, "proyectos.hacer_tarea", { area, tarea: "Elegir tipografías", hecha: false, motivo: "no, falta" });
});

test("repetirla no cambia nada", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "proyectos.convertir_proyectos", { area, motivo: "otra vez" });
  assert.deepEqual([r.ya_convertida, r.lote], [true, null]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("quién puede: quien solo tiene datos no convierte ni deshace, y una llave nunca, ni con el nivel más alto", async () => {
  await assert.rejects(correr(beto, "proyectos.convertir_proyectos", { area, motivo: "yo" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "proyectos.deshacer_conversion_proyectos", { area, lote, motivo: "yo" }), falla("sin_permiso"));
  const k = await withActor(pool, ana, async (tx) => {
    const id = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'llave', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [id, area, personal]);
    return { userId: ana.userId, keyId: id as string };
  });
  await assert.rejects(correr(k, "proyectos.convertir_proyectos", { area, motivo: "agente" }), falla("sin_permiso"));
  await assert.rejects(correr(k, "proyectos.deshacer_conversion_proyectos", { area, lote, motivo: "agente" }), falla("sin_permiso"));
  // la función de la base tampoco: ni con una llave ni quien solo tiene datos
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.proyectos_adopt($1, array['proyectos'])", [area])), /exige administrar/);
});

test("deshacer devuelve el área a la plantilla: colecciones, tableros y campos; y se puede convertir otra vez", async () => {
  const [{ n: antesDeConvertir }] = await sql("select count(*) as n from dashboards where area_id = $1", [area]);
  assert.equal(Number(antesDeConvertir), 3);
  await assert.rejects(correr(ana, "proyectos.deshacer_conversion_proyectos", { area, lote: randomUUID(), motivo: "no existe" }), falla("no_existe"));
  const ensayo = await correr(ana, "proyectos.deshacer_conversion_proyectos", { area, lote, motivo: "pruebo", prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.ok((await sql("select owner_module from collections where area_id = $1 and key = 'tareas'", [area]))[0].owner_module === "proyectos", "el ensayo no suelta nada");
  const d = await correr(ana, "proyectos.deshacer_conversion_proyectos", { area, lote, motivo: "me arrepentí" });
  assert.ok(d.deshechos > 0);
  const colecciones = await sql("select key, owner_module, archived from collections where area_id = $1 order by key", [area]);
  assert.ok(colecciones.every((c) => c.owner_module === null));
  assert.equal(colecciones.find((c) => c.key === "hitos")?.archived, true, "lo que se creó se archiva");
  await assert.rejects(correr(ana, "proyectos.resumen_proyectos", { area }), falla("invalido"));
  // los tableros de la plantilla vuelven; el de Proyectos se archiva
  const visibles = await sql("select name from dashboards where area_id = $1 and visible order by name", [area]);
  assert.deepEqual(visibles.map((t) => t.name), ["Bitácora e ideas", "Mis proyectos"]);
  // los campos añadidos siguen en los registros, ocultos: nada se pierde
  const tareas = (await sql("select schema from collections where area_id = $1 and key = 'tareas'", [area]))[0].schema;
  assert.equal(tareas.campos.prioridad.oculto, true);
  // y se vuelve a convertir: la colección de hitos se restaura y los campos se ven otra vez
  const otra = await correr(ana, "proyectos.convertir_proyectos", { area, motivo: "ahora sí" });
  assert.equal(otra.ya_convertida, false);
  assert.deepEqual(otra.colecciones.restauradas, ["hitos"]);
  const vista = (await sql("select schema from collections where area_id = $1 and key = 'tareas'", [area]))[0].schema;
  assert.ok(!vista.campos.prioridad.oculto);
  assert.equal((await correr(ana, "proyectos.resumen_proyectos", { area, hoy: HOY })).proyectos.length, 2);
  lote = otra.lote;
});

test("lo que choca no cambia nada: una colección de «tareas» con el proyecto en texto libre dice qué y deja el área como estaba", async () => {
  const otra = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Proyectos importados", modulo: "proyectos", motivo: "como llegó de otra aplicación" })).area;
  const c = await correr(ana, "nucleo.crear_coleccion", { area: otra, clave: "tareas", nombre: "Tareas", campos: { tarea: { tipo: "texto", requerido: true }, proyecto: { tipo: "texto" }, hecha: { tipo: "booleano" } }, motivo: "como llegó" });
  await correr(ana, "nucleo.crear_registro", { coleccion: c.coleccion, datos: { tarea: "Algo", proyecto: "Sitio", hecha: false }, motivo: "como llegó" });
  const antes = await instantanea(otra);
  await assert.rejects(correr(ana, "proyectos.convertir_proyectos", { area: otra, motivo: "intento" }), (e: unknown) => falla("invalido", /«tareas\.proyecto» es de tipo texto y Proyectos necesita relacion/)(e) && Array.isArray((e as { detail?: { choques?: unknown } }).detail?.choques));
  assert.deepEqual(await instantanea(otra), antes);
});
