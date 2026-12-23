import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesImpuestos } from "@nodo/impuestos";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// El área «Impuestos» que llegó de otra aplicación (cuatro colecciones vacías) se convierte al módulo: adopta sus colecciones por clave,
// el ensayo, repetir y deshacer funcionan como en el resto, y lo que choca no cambia nada. Datos inventados.

const registro = createRegistry([...acciones, ...accionesImpuestos]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let personal = "";
let area = "";
let cols: Record<string, string> = {};
let lote = "";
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
const instantanea = async (a = area) => ({
  registros: await sql("select id, data, version, archived from records where area_id = $1 order by id", [a]),
  colecciones: await sql("select key, owner_module, module_writes_only, archived, schema from collections where area_id = $1 order by key", [a]),
  tableros: await sql("select name, visible, definition from dashboards where area_id = $1 order by name", [a]),
});
const libro = async (a = area) => Number((await sql("select count(*) as n from ledger where area_id = $1", [a]))[0].n);
const motivo = "como llegó de otra aplicación";
const coleccion = (a: string, clave: string, campos: object) => correr(ana, "nucleo.crear_coleccion", { area: a, clave, nombre: clave, campos, motivo });
const areaGenerica = async (nombre: string) => (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre, modulo: "impuestos", motivo })).area as string;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[ana, "ana", "Ana"], [beto, "beto", "Beto"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
  });
  personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.tipo === "personal").espacio;
  area = await areaGenerica("Impuestos");
  // vacías, como las de un área importada: un monto como número y un ejercicio como texto no son los del módulo
  await coleccion(area, "deducciones", { concepto: { tipo: "texto" }, monto: { tipo: "numero" }, fecha: { tipo: "fecha" } });
  await coleccion(area, "recibos", { concepto: { tipo: "texto" }, enlace: { tipo: "enlace" } });
  await coleccion(area, "declaraciones", { ejercicio: { tipo: "texto" }, nota: { tipo: "texto" } });
  await coleccion(area, "constancias", { emisor: { tipo: "texto" } });
  const inv = await correr(ana, "nucleo.invitar_a_area", { usuario: "beto", area, nivel: "datos", motivo: "para ver" });
  await correr(beto, "nucleo.responder_invitacion", { invitacion: inv.invitacion, respuesta: "aceptar" });
  cols = Object.fromEntries((await sql("select id, key from collections where area_id = $1", [area])).map((c) => [c.key, c.id]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("antes de convertir, el área no es del módulo y las lecturas lo dicen", async () => {
  await assert.rejects(correr(ana, "impuestos.resumen_impuestos", { area }), falla("invalido", /convertir_impuestos/));
  await assert.rejects(correr(ana, "impuestos.registrar_deduccion", { area, concepto: "x", monto: "1", fecha: "2025-01-01", entra_al_tope: true, motivo: "x" }), falla("invalido", /convertir_impuestos/));
});

test("el ensayo dice qué haría y no cambia nada", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "impuestos.convertir_impuestos", { area, motivo: "pruebo", prueba: true });
  assert.equal(r.prueba, true);
  assert.deepEqual(r.colecciones.adoptadas, ["deducciones", "recibos", "constancias", "declaraciones"]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("convertir: adopta sus colecciones por clave, crea las que faltan, no carga ningún régimen y añade los tableros", async () => {
  const r = await correr(ana, "impuestos.convertir_impuestos", { area, motivo: "activar Impuestos" });
  lote = r.lote;
  assert.equal(r.ya_convertida, false);
  assert.deepEqual(r.colecciones.creadas, ["regimenes", "perfil_fiscal", "tipos_de_deduccion", "parametros", "tramos", "fuentes", "pagos"]);
  assert.deepEqual(r.colecciones.adoptadas, ["deducciones", "recibos", "constancias", "declaraciones"]);
  assert.deepEqual(r.colecciones.con_campo_cambiado, [{ coleccion: "deducciones", campos: ["monto"] }, { coleccion: "declaraciones", campos: ["ejercicio"] }]);
  assert.equal(r.registros_adoptados, 0);
  assert.deepEqual(r.tableros, { creados: ["Este año", "Fechas y topes", "Declaración", "Documentos"], restaurados: [] });
  const filas = await sql("select key, owner_module, module_writes_only from collections where area_id = $1 and key <> 'notas'", [area]);
  assert.equal(filas.length, 11);
  assert.ok(filas.every((c) => c.owner_module === "impuestos"));
  assert.deepEqual(filas.filter((c) => c.module_writes_only).map((c) => c.key).sort(), ["deducciones", "fuentes", "pagos", "parametros", "perfil_fiscal", "tramos"]);
  // los campos que ya tenía se conservan y el monto pasa a dinero
  const schema = (await sql("select schema from collections where key = 'deducciones' and area_id = $1", [area]))[0].schema;
  assert.equal(schema.campos.monto.tipo, "dinero");
  assert.ok(schema.campos.comprobante);
  assert.deepEqual(await sql("select 1 from records where collection_id = any($1)", [[cols.regimenes, cols.parametros, cols.perfil_fiscal]]), [], "ningún régimen ni cifra cargados");
});

test("ya convertida, el módulo funciona y escribe encima; sin datos dice qué falta", async () => {
  const e = await correr(ana, "impuestos.estimado_anual", { area, ejercicio: 2025 });
  assert.equal(e.calculable, false);
  assert.ok(e.faltan.length >= 2);
  const d = await correr(ana, "impuestos.registrar_deduccion", { area, concepto: "Consulta", monto: "100.00", fecha: "2025-02-01", entra_al_tope: false, motivo: "prueba" });
  assert.equal(d.ejercicio, 2025);
  for (const t of (await correr(ana, "nucleo.listar_tableros", { area })).tableros) {
    const v = await correr(ana, "impuestos.ver_tablero_impuestos", { tablero: t.tablero, hoy: "2026-03-01" });
    assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), [], t.nombre);
  }
  await correr(ana, "impuestos.deshacer_impuestos", { area, lote: d.lote, motivo: "limpio" });
  await assert.rejects(correr(ana, "impuestos.deshacer_impuestos", { area, lote, motivo: "no es suyo" }), falla("invalido", /no son de Impuestos/));
});

test("repetirla no cambia nada", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "impuestos.convertir_impuestos", { area, motivo: "otra vez" });
  assert.deepEqual([r.ya_convertida, r.lote], [true, null]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("quién puede: quien solo tiene datos no convierte ni deshace, y una llave nunca", async () => {
  await assert.rejects(correr(beto, "impuestos.convertir_impuestos", { area, motivo: "yo" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "impuestos.deshacer_conversion_impuestos", { area, lote, motivo: "yo" }), falla("sin_permiso"));
  const k = await withActor(pool, ana, async (tx) => {
    const id = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'llave', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [id, area, personal]);
    return { userId: ana.userId, keyId: id as string };
  });
  await assert.rejects(correr(k, "impuestos.convertir_impuestos", { area, motivo: "agente" }), falla("sin_permiso"));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.impuestos_adopt($1, array['deducciones'], array[]::text[])", [area])), /exige administrar/);
});

test("deshacer devuelve el área como llegó: colecciones del área, campos como estaban, y se puede convertir otra vez", async () => {
  await assert.rejects(correr(ana, "impuestos.deshacer_conversion_impuestos", { area, lote: randomUUID(), motivo: "no existe" }), falla("no_existe"));
  const d = await correr(ana, "impuestos.deshacer_conversion_impuestos", { area, lote, motivo: "me arrepentí" });
  assert.ok(d.deshechos > 0);
  const colecciones = await sql("select key, owner_module, archived, module_writes_only from collections where area_id = $1 and key <> 'notas' order by key", [area]);
  assert.ok(colecciones.every((c) => c.owner_module === null && !c.module_writes_only));
  assert.deepEqual(colecciones.filter((c) => c.archived).map((c) => c.key).sort(), ["fuentes", "pagos", "parametros", "perfil_fiscal", "regimenes", "tipos_de_deduccion", "tramos"]);
  assert.equal((await sql("select schema from collections where key = 'deducciones' and area_id = $1", [area]))[0].schema.campos.monto.tipo, "numero");
  assert.deepEqual((await sql("select name from dashboards where area_id = $1 and visible", [area])), []);
  await assert.rejects(correr(ana, "impuestos.resumen_impuestos", { area }), falla("invalido"));
  const otra = await correr(ana, "impuestos.convertir_impuestos", { area, motivo: "ahora sí" });
  assert.equal(otra.ya_convertida, false);
  assert.deepEqual([...otra.colecciones.restauradas].sort(), ["fuentes", "pagos", "parametros", "perfil_fiscal", "regimenes", "tipos_de_deduccion", "tramos"]);
  assert.equal((await correr(ana, "impuestos.estimado_anual", { area, ejercicio: 2025 })).calculable, false);
});

test("con registros que ya había: se conservan, y si no tienen su «entra al tope» el estimado lo pide", async () => {
  const otra = await areaGenerica("Impuestos con registros");
  const c = await coleccion(otra, "deducciones", { concepto: { tipo: "texto" }, monto: { tipo: "dinero", moneda: "MXN" }, fecha: { tipo: "fecha" } });
  await correr(ana, "nucleo.crear_registro", { coleccion: c.coleccion, datos: { concepto: "Lentes", monto: "850.00", fecha: "2025-08-01" }, unidad: "pesos", motivo });
  await correr(ana, "nucleo.crear_registro", { coleccion: c.coleccion, datos: { concepto: "Regalo", monto: "0", fecha: "2025-08-02" }, unidad: "pesos", motivo }).catch(() => undefined);
  const antes = (await sql("select data from records where collection_id = $1", [c.coleccion])).map((r) => r.data);
  const r = await correr(ana, "impuestos.convertir_impuestos", { area: otra, motivo: "activar" });
  assert.equal(r.registros_adoptados, antes.length);
  assert.deepEqual((await sql("select data from records where collection_id = $1", [c.coleccion])).map((x) => x.data), antes);
  const schema = (await sql("select schema from collections where id = $1", [c.coleccion]))[0].schema;
  // lo que se añadió a una colección con registros no se vuelve obligatorio
  assert.ok(!schema.campos.comprobante?.requerido);
  const e = await correr(ana, "impuestos.estimado_anual", { area: otra, ejercicio: 2025 });
  assert.ok(e.faltan.length >= 1);
  const r2 = await correr(ana, "impuestos.resumen_impuestos", { area: otra, ejercicio: 2025, campos: ["deducciones"] });
  assert.equal(r2.deducciones.registradas, antes.length);
});

test("lo que choca no cambia nada: un monto en texto con registros dice qué y deja el área como estaba", async () => {
  const otra = await areaGenerica("Impuestos importados");
  const c = await coleccion(otra, "deducciones", { concepto: { tipo: "texto" }, monto: { tipo: "texto" } });
  await correr(ana, "nucleo.crear_registro", { coleccion: c.coleccion, datos: { concepto: "Algo", monto: "unos 500" }, unidad: "pesos", motivo });
  const antes = await instantanea(otra);
  await assert.rejects(correr(ana, "impuestos.convertir_impuestos", { area: otra, motivo: "intento" }), falla("invalido", /«deducciones\.monto» es de tipo texto y Impuestos necesita dinero/));
  assert.deepEqual(await instantanea(otra), antes);
});
