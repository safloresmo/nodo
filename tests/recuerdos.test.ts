import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { conActor, crearServidorMcp } from "@nodo/mcp";
import { accionesEstudio } from "@nodo/estudio";
import { acciones as accionesNucleo, instrucciones, temas } from "@nodo/nucleo";
import { createRegistry, runAction, tiposDeAviso } from "@nodo/plugin-sdk";
import { accionesRecuerdos } from "@nodo/recuerdos";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesViajes } from "@nodo/viajes";

// Recuerdos con Postgres real: es solo de quien lo escribe y se abre a las llaves únicamente si su dueño lo pide; lo de otras áreas
// solo se lee y solo lo propio; «Tu año» y «Hoy» no lo cuentan a quien no puede verlo.

const registro = createRegistry([...accionesNucleo, ...accionesSalud, ...accionesViajes, ...accionesProyectos, ...accionesEstudio(), ...accionesRecuerdos()]);
const NOCHE = new Date("2026-12-22T21:00:00Z");
const MANANA = new Date("2026-12-22T10:00:00Z");
const SECRETO = "Secreto-del-dia-9923";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let salud = "";
let viajes = "";
let proyectos = "";
let estudio = "";
let llave: Actor;
let llaveWidget: Actor;

const correr = (actor: Actor, id: string, entrada: object = {}, ahora = NOCHE) => runAction(pool, registro, actor, id, entrada, ahora) as Promise<any>;
const falla = (codigo: string) => (e: any) => e?.code === codigo;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const comoActor = async <T>(actor: Actor, texto: string, params: unknown[] = []): Promise<T[]> => withActor(pool, actor, async (tx) => (await tx.query(texto, params)).rows);
const nuevaLlave = async (kind: string): Promise<Actor> => {
  const k = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, $3, $4, 'nodo_xxxxx') returning id", [ana.userId, kind, kind, randomUUID()]))[0].id as string;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, salud, espacio]);
  return { userId: ana.userId, keyId: k };
};
// memory_photos no da permisos a nadie de la aplicación: solo se toca por funciones
const TABLAS = ["memories", "memory_settings"];
const herramientas = async (actor: Actor) => {
  const handler = crearServidorMcp({ pool, registry: registro, instrucciones, temas });
  const transport = new StreamableHTTPClientTransport(new URL("http://nodo.test/mcp"), { fetch: (url, init) => handler.fetch(new Request(url, init), { authInfo: conActor(actor) }) });
  const c = new Client({ name: "prueba", version: "1" });
  await c.connect(transport);
  try {
    return (await c.listTools()).tools.map((t) => t.name).filter((n) => /recuerdo|_dia$/.test(n));
  } finally {
    await c.close();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  await sql("update profiles set timezone = 'UTC'");
  salud = (await correr(ana, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "preparo la prueba" })).area;
  viajes = (await correr(ana, "viajes.crear_viajes", { espacio, nombre: "Viajes", motivo: "preparo la prueba" })).area;
  proyectos = (await correr(ana, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo: "preparo la prueba" })).area;
  estudio = (await correr(ana, "estudio.crear_estudio", { espacio, nombre: "Estudio", motivo: "preparo la prueba" })).area;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [salud, espacio, beto.userId]);
  llave = await nuevaLlave("llave");
  llaveWidget = await nuevaLlave("widget");
  await correr(ana, "recuerdos.anotar_dia", { texto: SECRETO, fecha: "2026-12-21" });
  await correr(ana, "recuerdos.anotar_dia", { texto: "Comimos con mi abuela", fecha: "2025-12-22" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("cerrado (por omisión), una llave no ve ni cambia nada de Recuerdos por ninguna vía", async () => {
  for (const t of TABLAS) assert.deepEqual(await comoActor(llave, `select * from ${t}`), [], `${t} con llave`);
  for (const [id, e] of [["ver_recuerdos", {}], ["ver_dia", { dia: "2026-12-21" }], ["anotar_dia", { texto: "intrusa" }], ["quitar_dia", { recuerdo: randomUUID() }]] as [string, object][]) await assert.rejects(correr(llave, `recuerdos.${id}`, e), falla("sin_permiso"), id);
  await assert.rejects(comoActor(llave, "insert into memories (user_id, day, body) values ($1, '2026-12-01', 'intrusa')", [ana.userId]), /row-level security|violates/);
  await assert.rejects(comoActor(llave, "select * from memory_photos"), /permission denied/, "las fotos no se leen ni con sesión: solo por funciones");
  await assert.rejects(comoActor(llave, "select app.recuerdo_foto_quitar($1)", [randomUUID()]), /sin actor/);
  assert.deepEqual(await herramientas(llave), [], "ni salen en la lista de herramientas");
  assert.ok(!JSON.stringify(await sql("select * from ledger")).includes(SECRETO), "el libro no lo guarda");
});

test("ningún otro usuario lo ve, tampoco con su cuenta", async () => {
  for (const t of TABLAS) assert.deepEqual(await comoActor(beto, `select * from ${t}`), [], t);
  assert.deepEqual((await correr(beto, "recuerdos.ver_recuerdos", { mes: "2026-12" })).dias, []);
});

test("una llave no puede abrir Recuerdos por sí misma, ni la acción ni la fila, ni encender el recordatorio", async () => {
  await assert.rejects(correr(llave, "recuerdos.abrir_recuerdos_a_llaves", { abierta: true }), falla("sin_permiso"));
  await assert.rejects(correr(llave, "recuerdos.ajustar_recordatorio", { activo: true }), falla("sin_permiso"));
  await assert.rejects(comoActor(llave, "insert into memory_settings (user_id, open_to_keys) values ($1, true)", [ana.userId]), /row-level security|violates/);
  assert.deepEqual(await sql("select * from memory_settings"), []);
});

test("cerrado, ni «Tu año» ni «Hoy» lo cuentan a una llave, aunque el dueño sí lo vea", async () => {
  await correr(ana, "recuerdos.ajustar_recordatorio", { activo: true });
  const a = await correr(ana, "nucleo.anio", { anio: 2026 });
  assert.equal(a.laminas.filter((l: any) => l.modulo === "recuerdos").length, 1, "el dueño sí");
  const k = await correr(llave, "nucleo.anio", { anio: 2026 });
  assert.deepEqual(k.laminas.filter((l: any) => l.modulo === "recuerdos"), []);
  const hoy = (await correr(llave, "nucleo.hoy")).renglones as any[];
  assert.deepEqual(hoy.filter((r) => r.modulo === "recuerdos"), []);
  await correr(ana, "recuerdos.ajustar_recordatorio", { activo: false });
});

test("abierto por su dueño, una llave de la persona ve las líneas, sin fotos ni lo de otras áreas; un widget, nunca", async () => {
  assert.equal((await correr(ana, "recuerdos.abrir_recuerdos_a_llaves", { abierta: true })).abierta, true);
  const r = await correr(llave, "recuerdos.ver_recuerdos", { mes: "2026-12" });
  assert.deepEqual(r.dias.map((d: any) => d.dia), ["2026-12-21"]);
  assert.deepEqual(r.dias.map((d: any) => d.otras), [0]);
  assert.equal((await correr(llave, "recuerdos.anotar_dia", { texto: "desde la llave", fecha: "2026-12-20" })).recuerdo.texto, "desde la llave");
  const nombres = await herramientas(llave);
  assert.ok(nombres.includes("ver_recuerdos") && nombres.includes("anotar_dia"));
  for (const cerrada of ["abrir_recuerdos_a_llaves", "ajustar_recordatorio"]) assert.ok(!nombres.includes(cerrada), `${cerrada} es solo de la persona`);
  assert.deepEqual(await comoActor(llave, "select * from memory_settings"), [], "ni el ajuste");
  assert.deepEqual(await comoActor(llave, "select * from app.recuerdo_fotos_propias()"), [], "ni las fotos");
  for (const t of TABLAS) assert.deepEqual(await comoActor(llaveWidget, `select * from ${t}`), [], `${t} con una llave de widget`);
  assert.deepEqual(await comoActor(llaveWidget, "select * from app.recuerdo_fotos_propias()"), []);
  await assert.rejects(correr(llaveWidget, "recuerdos.ver_recuerdos"), (e: any) => ["sin_permiso", "no_existe"].includes(e.code));
  await correr(ana, "recuerdos.abrir_recuerdos_a_llaves", { abierta: false });
  await assert.rejects(correr(llave, "recuerdos.ver_recuerdos"), falla("sin_permiso"));
});

test("se completa sola con lo propio de otras áreas, solo leyendo, y lo de otra persona del espacio no cuenta", async () => {
  await correr(ana, "viajes.definir_viaje", { area: viajes, destino: "Oaxaca", salida: "2026-12-20", regreso: "2026-12-24", estado: "En curso", moneda: "MXN", motivo: "prueba" });
  await correr(ana, "viajes.definir_viaje", { area: viajes, destino: "Soñado", salida: "2026-12-20", regreso: "2026-12-24", estado: "Soñado", moneda: "MXN", motivo: "prueba" });
  await correr(ana, "salud.registrar_entreno", { area: salud, fecha: "2026-12-22", actividad: "Correr", minutos: 40, motivo: "prueba" });
  await correr(beto, "salud.registrar_entreno", { area: salud, fecha: "2026-12-22", actividad: "Natación de Beto", minutos: 30, motivo: "prueba" });
  await correr(ana, "proyectos.nuevo_proyecto", { area: proyectos, nombre: "App de recetas", motivo: "prueba" });
  await correr(ana, "proyectos.anadir_hito", { area: proyectos, proyecto: "App de recetas", hito: "Primera versión", fecha: "2026-12-22", motivo: "prueba" });
  await correr(ana, "proyectos.anadir_hito", { area: proyectos, proyecto: "App de recetas", hito: "Sin cumplir", fecha: "2026-12-22", motivo: "prueba" });
  await correr(ana, "proyectos.cumplir_hito", { area: proyectos, hito: "Primera versión", fecha: "2026-12-22", motivo: "prueba" });
  await correr(ana, "estudio.definir_libro", { area: estudio, titulo: "Pedro Páramo", paginas: 144, estado: "Leído", terminado: "2026-12-22", motivo: "prueba" });
  await correr(ana, "estudio.definir_libro", { area: estudio, titulo: "Sin terminar", paginas: 100, estado: "Leyendo", motivo: "prueba" });
  const antes = (await sql("select count(*)::int as n from records"))[0].n;
  const d = await correr(ana, "recuerdos.ver_dia", { dia: "2026-12-22" });
  assert.deepEqual(d.de_otras_areas.map((o: any) => o.texto).sort(), ["Cumpliste un hito: Primera versión (App de recetas)", "Entrenaste: Correr, 40 min", "Estabas de viaje: Oaxaca", "Terminaste de leer: Pedro Páramo"]);
  assert.deepEqual(d.de_otras_areas.map((o: any) => o.ir).sort(), [`/a/${salud}/salud/entrenos`, `/a/${viajes}`, `/a/${proyectos}`, `/a/${estudio}`].sort());
  assert.equal(d.recuerdo, null, "no se copia como línea");
  assert.equal((await sql("select count(*)::int as n from records"))[0].n, antes, "no escribe nada en otras áreas");
  const mes = await correr(ana, "recuerdos.ver_recuerdos", { mes: "2026-12" });
  const por = Object.fromEntries(mes.dias.map((x: any) => [x.dia, x.otras]));
  assert.deepEqual([por["2026-12-20"], por["2026-12-22"], por["2026-12-24"], por["2026-12-25"]], [1, 4, 1, undefined]);
  assert.equal(mes.dias.find((x: any) => x.dia === "2026-12-21").recuerdo.texto, SECRETO);
  assert.deepEqual((await correr(beto, "recuerdos.ver_dia", { dia: "2026-12-22" })).de_otras_areas.map((o: any) => o.texto), ["Entrenaste: Natación de Beto, 30 min"], "Beto solo ve lo suyo");
});

test("«Tu año» suma su lámina: días escritos, tejido del año y enlace propio", async () => {
  const a = await correr(ana, "nucleo.anio", { anio: 2026 });
  const l = a.laminas.find((x: any) => x.modulo === "recuerdos");
  assert.equal(l.area, ana.userId);
  assert.equal(l.enlace, "/recuerdos");
  assert.equal(l.registros, 2);
  assert.match(l.frase, /Escribiste 2 días de 2026/);
  assert.equal(l.dibujo.tipo, "tejido");
  assert.equal(l.dibujo.dias.length, 365);
  assert.deepEqual([l.dibujo.dias[353], l.dibujo.dias[354], l.dibujo.dias[355]], ["1", "1", "0"], "el 20 y el 21 de diciembre, no el 22");
  assert.equal(l.desde, 11);
  assert.equal((await correr(ana, "nucleo.anio", { anio: 2024 })).laminas.filter((x: any) => x.modulo === "recuerdos").length, 0);
});

test("el recordatorio de la noche: apagado no sale; encendido sale en «Hoy» de noche si no hay línea, y no como aviso", async () => {
  const recordatorios = async (ahora: Date) => ((await correr(ana, "nucleo.hoy", {}, ahora)).renglones as any[]).filter((r) => r.modulo === "recuerdos");
  assert.ok(tiposDeAviso().some((t) => t.id === "recuerdo_noche"));
  assert.deepEqual(await recordatorios(NOCHE), [], "apagado por omisión");
  await correr(ana, "recuerdos.ajustar_recordatorio", { activo: true });
  assert.deepEqual(await recordatorios(MANANA), [], "por la mañana no");
  const r = await recordatorios(NOCHE);
  assert.deepEqual(r.map((x) => [x.texto, x.urgencia, x.ir]), [["¿Qué pasó hoy?", "info", "/recuerdos"]]);
  await correr(ana, "recuerdos.anotar_dia", { texto: "Hoy corrí", fecha: "2026-12-22" });
  assert.deepEqual(await recordatorios(NOCHE), [], "ya escribió hoy");
});
