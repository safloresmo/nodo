import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Un área de Por comprar de la plantilla genérica, con datos inventados, se convierte al módulo: cada deseo conserva su moneda y gana su
// estado, empieza su historia de precios, y el ensayo, repetir y deshacer funcionan como en el resto; lo que choca no cambia nada.

const registro = createRegistry([...acciones, ...accionesDeseados]);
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
const instantanea = async (a = area) => ({
  registros: await sql("select id, data, version, archived, created_by from records where area_id = $1 order by id", [a]),
  colecciones: await sql("select key, owner_module, module_writes_only, archived, schema from collections where area_id = $1 order by key", [a]),
  tableros: await sql("select name, visible, definition from dashboards where area_id = $1 order by name", [a]),
});
const libro = async () => Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n);
const crear = (coleccion: string, datos: object) => correr(ana, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "preparo la prueba" });
const datosDe = async (clave: string) => Object.fromEntries((await sql("select data from records where collection_id = $1 and not archived", [cols[clave]])).map((r) => [r.data.cosa, r.data]));
let lote = "";
let originales: Record<string, any> = {};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[ana, "ana", "Ana"], [beto, "beto", "Beto"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
  });
  personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.tipo === "personal").espacio;
  const hecha = await correr(ana, "nucleo.crear_area_desde_plantilla", { espacio: personal, plantilla: "deseados", nombre: "Por comprar", motivo: "mi lista" });
  area = hecha.area;
  cols = hecha.colecciones;
  const inv = await correr(ana, "nucleo.invitar_a_area", { usuario: "beto", area, nivel: "datos", motivo: "lista compartida" });
  await correr(beto, "nucleo.responder_invitacion", { invitacion: inv.invitacion, respuesta: "aceptar" });
  const c = cols.deseados!;
  await crear(c, { cosa: "Audífonos", precio: "3000.00", normal: "3500.00", tienda: "Tienda A", prioridad: "Alta", revisado: "2026-12-13", enlace: "https://tienda.example/audifonos", comprado: false });
  await crear(c, { cosa: "Mochila", precio: "1000.00", prioridad: "Media", revisado: "2026-11-01", comprado: false });
  await crear(c, { cosa: "Libro", precio: "450.00", prioridad: "Baja", comprado: true });
  await crear(c, { cosa: "Cojín", comprado: false });
  // un cero que llegó de otra parte: la base ya no lo admite; se conserva y se dice
  await crear(c, { cosa: "Gratis", precio: "0.00", comprado: false });
  originales = await datosDe("deseados");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("antes de convertir, el área no es del módulo: el resumen lo dice y su tablero de la plantilla sigue funcionando", async () => {
  await assert.rejects(correr(ana, "deseados.resumen_deseados", { area }), falla("invalido", /convertir_deseados/));
  const [primero] = (await correr(ana, "nucleo.listar_tableros", { area })).tableros;
  const v = await correr(ana, "deseados.ver_tablero_deseados", { tablero: primero.tablero, hoy: HOY });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
});

test("el ensayo dice qué haría y no cambia nada", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "deseados.convertir_deseados", { area, motivo: "pruebo", prueba: true });
  assert.equal(r.prueba, true);
  assert.deepEqual(r.colecciones.creadas, ["precios", "presupuestos"]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("convertir: cada deseo conserva su moneda y gana su estado, empieza su historia de precios y los tableros se reemplazan", async () => {
  const r = await correr(ana, "deseados.convertir_deseados", { area, motivo: "activar Por comprar" });
  lote = r.lote;
  cols = Object.fromEntries((await sql("select id, key from collections where area_id = $1", [area])).map((c) => [c.key, c.id]));
  assert.equal(r.ya_convertida, false);
  assert.deepEqual(r.colecciones.creadas, ["precios", "presupuestos"]);
  assert.deepEqual(r.colecciones.adoptadas, ["deseados"]);
  assert.deepEqual(r.colecciones.con_campos_nuevos, [{ coleccion: "deseados", campos: ["foto", "moneda", "estado", "para", "cuando", "ahorrado", "precio_pagado", "comprado_el", "objetivo", "nota"] }]);
  // los cinco deseos ganan su estado; dos tenían precio y fecha de revisión (los audífonos y la mochila): su primer precio visto
  assert.deepEqual(r.deseados, { moneda: "MXN", con_estado: 5, precios_iniciales: 2 });
  assert.deepEqual(r.tableros, { creados: ["Ahorro y presupuesto", "Precios", "Galería"], reemplazados: ["Por comprar"], restaurados: [] });
  assert.deepEqual(r.por_revisar.map((x: any) => [x.coleccion, x.problema]), [["deseados", "«precio» debe ser mayor que cero"]]);
  const ahora = await datosDe("deseados");
  assert.deepEqual([ahora.Audífonos.moneda, ahora.Audífonos.estado, ahora.Audífonos.precio, ahora.Audífonos.comprado], ["MXN", "Deseado", 300000, false]);
  assert.deepEqual([ahora.Libro.estado, ahora.Libro.comprado], ["Comprado", true], "lo que tenía la casilla queda comprado");
  const precios = (await sql("select data from records where collection_id = $1 and not archived order by data ->> 'fecha'", [cols.precios])).map((p) => p.data);
  assert.deepEqual(precios.map((p) => [p.fecha, p.precio, p.moneda, p.tienda ?? null]), [["2026-11-01", 100000, "MXN", null], ["2026-12-13", 300000, "MXN", "Tienda A"]]);
  // el campo de dinero ya lee su moneda del deseo
  const schema = (await sql("select schema from collections where id = $1", [cols.deseados]))[0].schema;
  assert.deepEqual([schema.campos.precio.moneda, schema.campos.precio.moneda_en, schema.campos.normal.moneda_en], [undefined, "moneda", "moneda"]);
  assert.ok((await sql("select owner_module from collections where area_id = $1 and key <> 'notas'", [area])).every((c) => c.owner_module === "deseados"));
});

test("ya convertida, el resumen funciona con lo que había y las acciones escriben encima", async () => {
  const r = await correr(ana, "deseados.resumen_deseados", { area, hoy: HOY });
  // 3,000.00 + 1,000.00; el libro está comprado; el cojín y el cero, sin precio
  assert.deepEqual([r.pendientes.MXN.n, r.pendientes.MXN.con_precio, r.pendientes.MXN.sin_precio, r.pendientes.MXN.total], [4, 2, 2, "4000.00"]);
  assert.deepEqual(r.deseados.map((d: any) => d.cosa), ["Audífonos", "Mochila", "Cojín", "Gratis"]);
  assert.deepEqual(r.sin_confirmar.map((s: any) => [s.cosa, s.dias]), [["Mochila", 45]]);
  assert.equal(r.deseados[0].descuento, 14.3);
  for (const t of (await correr(ana, "nucleo.listar_tableros", { area })).tableros) {
    const v = await correr(ana, "deseados.ver_tablero_deseados", { tablero: t.tablero, hoy: HOY });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], t.nombre);
  }
  // las acciones del módulo escriben sobre el área ya convertida; lo que se escribe aquí no es de la conversión (un deseo nuevo, que se archiva al final)
  await correr(ana, "deseados.desear", { area, cosa: "Lámpara", precio: "600.00", motivo: "nuevo" });
  const c = await correr(ana, "deseados.comprado", { area, deseado: "Lámpara", precio_pagado: "559.00", fecha: "2026-12-12", motivo: "lo compré" });
  assert.deepEqual([c.gasto_sugerido.monto, c.gasto_sugerido.moneda], ["559.00", "MXN"]);
  await correr(ana, "deseados.archivar_deseado", { area, deseado: "Lámpara", motivo: "limpio" });
});

test("repetirla no cambia nada", async () => {
  const antes = await instantanea();
  const lib = await libro();
  const r = await correr(ana, "deseados.convertir_deseados", { area, motivo: "otra vez" });
  assert.deepEqual([r.ya_convertida, r.lote], [true, null]);
  assert.deepEqual(await instantanea(), antes);
  assert.equal(await libro(), lib);
});

test("quién puede: quien solo tiene datos no convierte ni deshace, y una llave nunca", async () => {
  await assert.rejects(correr(beto, "deseados.convertir_deseados", { area, motivo: "yo" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "deseados.deshacer_conversion_deseados", { area, lote, motivo: "yo" }), falla("sin_permiso"));
  const k = await withActor(pool, ana, async (tx) => {
    const id = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'llave', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [id, area, personal]);
    return { userId: ana.userId, keyId: id as string };
  });
  await assert.rejects(correr(k, "deseados.convertir_deseados", { area, motivo: "agente" }), falla("sin_permiso"));
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("select app.deseados_adopt($1, array['deseados'])", [area])), /exige administrar/);
});

test("deshacer devuelve el área a la plantilla: moneda fija, registros como estaban y tableros; y se puede convertir otra vez", async () => {
  await assert.rejects(correr(ana, "deseados.deshacer_conversion_deseados", { area, lote: randomUUID(), motivo: "no existe" }), falla("no_existe"));
  const d = await correr(ana, "deseados.deshacer_conversion_deseados", { area, lote, motivo: "me arrepentí" });
  assert.ok(d.deshechos > 0);
  const colecciones = await sql("select key, owner_module, archived from collections where area_id = $1 order by key", [area]);
  assert.ok(colecciones.every((c) => c.owner_module === null));
  assert.deepEqual(colecciones.filter((c) => c.archived).map((c) => c.key), ["precios", "presupuestos"]);
  await assert.rejects(correr(ana, "deseados.resumen_deseados", { area }), falla("invalido"));
  // los registros que la conversión tocó vuelven a como estaban (sin moneda ni estado); la lámpara, que se archivó, sigue archivada
  const ahora = await datosDe("deseados");
  assert.deepEqual(Object.keys(ahora).sort(), ["Audífonos", "Cojín", "Gratis", "Libro", "Mochila"]);
  for (const cosa of Object.keys(originales)) assert.deepEqual(ahora[cosa], originales[cosa], cosa);
  const schema = (await sql("select schema from collections where id = $1", [cols.deseados]))[0].schema;
  assert.deepEqual([schema.campos.precio.moneda, schema.campos.precio.moneda_en], ["MXN", undefined], "la moneda fija de la plantilla vuelve");
  assert.equal(schema.campos.moneda.oculto, true);
  assert.deepEqual((await sql("select name from dashboards where area_id = $1 and visible order by name", [area])).map((t) => t.name), ["Por comprar"]);
});

test("se convierte otra vez: restaura lo archivado y los campos vuelven a verse", async () => {
  const r = await correr(ana, "deseados.convertir_deseados", { area, motivo: "ahora sí" });
  assert.equal(r.ya_convertida, false);
  assert.deepEqual(r.colecciones.restauradas, ["precios", "presupuestos"]);
  assert.deepEqual(r.deseados, { moneda: "MXN", con_estado: 5, precios_iniciales: 2 });
  const schema = (await sql("select schema from collections where id = $1", [cols.deseados]))[0].schema;
  assert.ok(!schema.campos.moneda.oculto);
  assert.deepEqual([schema.campos.precio.moneda, schema.campos.precio.moneda_en], [undefined, "moneda"]);
  assert.equal((await correr(ana, "deseados.resumen_deseados", { area, hoy: HOY })).pendientes.MXN.n, 4);
});

test("la moneda fija de la plantilla se conserva: un área con el precio en dólares sigue en dólares", async () => {
  const otra = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Por comprar en dólares", modulo: "deseados", motivo: "como llegó de otra aplicación" })).area;
  const c = await correr(ana, "nucleo.crear_coleccion", { area: otra, clave: "deseados", nombre: "Por comprar", campos: { cosa: { tipo: "texto", requerido: true }, precio: { tipo: "dinero", moneda: "USD" }, comprado: { tipo: "booleano" } }, motivo: "como llegó" });
  await correr(ana, "nucleo.crear_registro", { coleccion: c.coleccion, datos: { cosa: "Monitor", precio: "300.00", comprado: false }, unidad: "pesos", motivo: "como llegó" });
  const r = await correr(ana, "deseados.convertir_deseados", { area: otra, motivo: "activar" });
  assert.deepEqual(r.deseados, { moneda: "USD", con_estado: 1, precios_iniciales: 0 });
  assert.deepEqual(r.tableros.creados, ["Por comprar", "Ahorro y presupuesto", "Precios", "Galería"]);
  const res = await correr(ana, "deseados.resumen_deseados", { area: otra, hoy: HOY });
  assert.equal(res.moneda_principal, "USD");
  assert.deepEqual([res.deseados[0].precio, res.deseados[0].moneda, res.deseados[0].precio_sin_confirmar], ["300.00", "USD", true]);
});

test("lo que choca no cambia nada: un precio en texto dice qué y deja el área como estaba", async () => {
  const otra = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Por comprar importados", modulo: "deseados", motivo: "como llegó" })).area;
  const c = await correr(ana, "nucleo.crear_coleccion", { area: otra, clave: "deseados", nombre: "Por comprar", campos: { cosa: { tipo: "texto", requerido: true }, precio: { tipo: "texto" } }, motivo: "como llegó" });
  await correr(ana, "nucleo.crear_registro", { coleccion: c.coleccion, datos: { cosa: "Algo", precio: "unos 500" }, unidad: "pesos", motivo: "como llegó" });
  const antes = await instantanea(otra);
  await assert.rejects(correr(ana, "deseados.convertir_deseados", { area: otra, motivo: "intento" }), (e: unknown) => falla("invalido", /«deseados\.precio» es de tipo texto y «Por comprar» necesita dinero/)(e) && Array.isArray((e as { detail?: { choques?: unknown } }).detail?.choques));
  assert.deepEqual(await instantanea(otra), antes);
});
