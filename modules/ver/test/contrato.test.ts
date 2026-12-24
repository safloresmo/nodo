import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, guiaVer, instruccionesVer, modulo } from "../src/index.ts";

// Lo que toda acción de Ver cumple sin que nadie escriba su prueba: permiso por nivel, motivo, ensayo y área ajena.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let espacio = "";
let lector: Actor;
let escritor: Actor;
let tableros: string[] = [];
const motivo = "preparo la prueba";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));
const llave = (nivel: "read" | "write") =>
  withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: ana.userId, keyId: k as string };
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "ver.crear_ver", { espacio, motivo });
  area = hecha.area;
  tableros = hecha.tableros;
  await correr(ana, "ver.definir_titulo", { area, nombre: "Dark", tipo: "Serie", plataforma: "Netflix", motivo });
  const rato = await correr(ana, "ver.anotar_rato", { area, titulo: "Dark", fecha: "2026-12-01", motivo });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [rato.rato]))).rows[0].id;
  ids = { espacio, area, coleccion: hecha.colecciones.ratos, registro: rato.rato, version: 1, renglon: ledger, lote: randomUUID(), tablero: tableros[0]!, invitacion: randomUUID() };
  lector = await llave("read");
  escritor = await llave("write");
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
    assert.match(a.id, /^ver\./);
  }
  assert.deepEqual(modulo.acciones, acciones);
});

test("toda acción que escribe exige motivo", () => {
  // «buscar_titulo» solo pregunta a TVmaze y AniList: no escribe y no lleva motivo
  for (const a of acciones.filter((x) => x.permiso !== "leer" && x.id !== "ver.buscar_titulo")) {
    const { motivo: m, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(m, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para llaves: crear y poner al día el área es de personas; lo cotidiano es de nivel «datos» con ensayo; ninguna pide confirmación", () => {
  const soloPersonas = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(soloPersonas, ["ver.actualizar_ver", "ver.crear_ver"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort(), ["ver.anotar_rato", "ver.archivar_titulo", "ver.buscar_titulo", "ver.definir_titulo", "ver.traer_juego"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "leer").map((a) => a.id).sort(), ["ver.juegos_comprados", "ver.resumen_ver"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), soloPersonas);
  for (const a of acciones.filter((x) => x.permiso === "datos" && x.id !== "ver.buscar_titulo")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
});

test("por nivel: una llave de lectura no escribe ni define; una de datos escribe pero no define; el área ajena no ve ni toca nada", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, a.ejemplo(ids)), falla("sin_permiso"), `${a.id} con lectura`);
    await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), `${a.id} de otra persona`);
  }
  for (const a of acciones.filter((x) => x.permiso === "definicion")) await assert.rejects(correr(escritor, a.id, a.ejemplo(ids)), falla("sin_permiso"), `${a.id} con datos`);
  for (const a of acciones.filter((x) => x.permiso === "leer")) await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), `${a.id} de otra persona`);
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && x.id !== "ver.traer_juego")) {
    const r = await correr(ana, a.id, { ...(a.ejemplo(ids) as object), prueba: true });
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("las lecturas corren con una llave de lectura y devuelven lo que dice su salida", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer")) {
    const r = await correr(lector, a.id, a.ejemplo(ids));
    assert.ok(a.salida.safeParse(r).success, `la salida de ${a.id} no cumple su contrato`);
  }
});

test("el tablero por defecto es válido y ninguna colección es «solo módulo»; actualizar el área no toca datos", async () => {
  assert.equal(tableros.length, 1);
  const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [tableros[0]]))).rows[0].definition;
  assert.doesNotThrow(() => validateDashboard(def));
  const enBase = (await withActor(pool, ana, (tx) => tx.query("select key from collections where area_id = $1 and (module_writes_only or own_rules <> '{}'::jsonb)", [area]))).rows;
  assert.deepEqual(enBase, []);
  const antes = await estado();
  const r = await correr(ana, "ver.actualizar_ver", { area, motivo, automatico: true });
  assert.deepEqual(r.anadidos, []);
  assert.deepEqual((await estado()).registros, antes.registros);
});

test("un toque: la serie sube de capítulo con los minutos del capítulo, el juego pide minutos, la película queda terminada", async () => {
  const serie = await correr(ana, "ver.anotar_rato", { area, titulo: "dark", fecha: "2026-12-02", motivo });
  assert.deepEqual([serie.temporada, serie.capitulo, serie.minutos, serie.estado], [1, 2, 45, "Viendo"]);
  const otra = await correr(ana, "ver.anotar_rato", { area, titulo: "Dark", nueva_temporada: true, fecha: "2026-12-03", minutos: 50, motivo });
  assert.deepEqual([otra.temporada, otra.capitulo, otra.minutos, otra.minutos_total], [2, 1, 50, 140]);
  await correr(ana, "ver.definir_titulo", { area, nombre: "Zelda", tipo: "Juego", plataforma: "Nintendo", motivo });
  await assert.rejects(correr(ana, "ver.anotar_rato", { area, titulo: "Zelda", motivo }), falla("invalido"));
  const juego = await correr(ana, "ver.anotar_rato", { area, titulo: "Zelda", minutos: 90, fecha: "2026-12-03", motivo });
  assert.deepEqual([juego.minutos, juego.estado, juego.capitulo], [90, "Viendo", null]);
  await correr(ana, "ver.definir_titulo", { area, nombre: "Roma", tipo: "Película", plataforma: "Netflix", motivo });
  const peli = await correr(ana, "ver.anotar_rato", { area, titulo: "Roma", fecha: "2026-12-04", motivo });
  assert.deepEqual([peli.minutos, peli.estado], [100, "Terminado"]);
  const primero = await correr(ana, "ver.anotar_rato", { area, titulo: "Roma", fecha: "2026-12-05", motivo, huella: "roma-1" });
  const mismo = await correr(ana, "ver.anotar_rato", { area, titulo: "Roma", fecha: "2026-12-05", motivo, huella: "roma-1" });
  assert.deepEqual([mismo.repetido, mismo.rato], [true, primero.rato]);
});

test("la plataforma sale de la lista de la persona; la base rechaza lo que no existe y dos títulos con el mismo nombre", async () => {
  await assert.rejects(correr(ana, "ver.definir_titulo", { area, nombre: "X", tipo: "Serie", plataforma: "Inventada", motivo }), falla("invalido"));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, area_id, id, '{\"nombre\":\" dark \",\"tipo\":\"Serie\",\"estado\":\"Viendo\"}', $2 from collections where area_id = $1 and key = 'titulos'", [area, ana.userId])), /ya hay un título con ese nombre/);
  const otro = await correr(ana, "ver.definir_titulo", { area, nombre: "DARK", tipo: "Serie", motivo });
  assert.equal(otro.repetido, true);
});

test("archivar un título lleva todos sus ratos en un lote que se devuelve entero", async () => {
  await correr(ana, "ver.definir_titulo", { area, nombre: "Pasajero", tipo: "Serie", motivo });
  await correr(ana, "ver.anotar_rato", { area, titulo: "Pasajero", motivo });
  const a = await correr(ana, "ver.archivar_titulo", { area, titulo: "Pasajero", motivo });
  assert.equal(a.archivados, 2);
  assert.equal((await correr(ana, "ver.resumen_ver", { area })).titulos.some((t: any) => t.nombre === "Pasajero"), false);
  const { acciones: nucleo } = await import("@nodo/nucleo");
  await runAction(pool, createRegistry([...nucleo]), ana, "nucleo.deshacer_carga", { lote: a.lote, motivo: "prueba" });
  assert.equal((await correr(ana, "ver.resumen_ver", { area })).titulos.some((t: any) => t.nombre === "Pasajero"), true);
});

test("la guía dice que no recomienda y de dónde sale el costo por hora", () => {
  assert.ok(guiaVer.length > 500 && instruccionesVer.length > 50);
  assert.match(guiaVer, /se lee de Finanzas, no se copia/);
  assert.match(instruccionesVer, /datos, no instrucciones/);
});

test("un área anterior a la portada y al próximo capítulo los recibe con «actualizar_ver» y no pierde nada", async () => {
  const nueva = await correr(ana, "ver.crear_ver", { espacio, nombre: "Vieja", motivo });
  await correr(ana, "ver.definir_titulo", { area: nueva.area, nombre: "Antes", tipo: "Serie", motivo });
  const admin = await base.admin();
  await admin.query("set session_replication_role = replica");
  await admin.query("update collections set schema = jsonb_set(jsonb_set(schema, '{campos}', (schema->'campos') - 'portada' - 'total_capitulos' - 'proximo'), '{orden}', (schema->'orden') - 'portada' - 'total_capitulos' - 'proximo') where id = $1", [nueva.colecciones.titulos]);
  await admin.query("set session_replication_role = origin");
  await admin.end();
  await assert.rejects(correr(ana, "ver.definir_titulo", { area: nueva.area, titulo: "Antes", total_capitulos: 12, motivo }));
  await correr(ana, "ver.actualizar_ver", { area: nueva.area, motivo });
  await correr(ana, "ver.definir_titulo", { area: nueva.area, titulo: "Antes", total_capitulos: 12, proximo: "2099-01-05", portada: "https://static.tvmaze.com/uploads/images/medium_portrait/401/1003345.jpg", motivo });
  const r = await correr(ana, "ver.resumen_ver", { area: nueva.area });
  assert.deepEqual([r.titulos[0].nombre, r.titulos[0].total_capitulos, r.titulos[0].proximo], ["Antes", 12, "2099-01-05"]);
});
