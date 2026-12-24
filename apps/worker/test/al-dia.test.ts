import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones } from "@nodo/nucleo";
import { type ActionDef, createRegistry, runAction } from "@nodo/plugin-sdk";
import { crearCola } from "../src/cola.ts";
import { manejadorDeAlDia } from "../src/al-dia.ts";

// La puesta al día automática con Postgres real: el barrido programa un trabajo por área viva cuya huella no se ha aplicado,
// corre la acción del módulo como la persona dueña y respeta lo editado.

let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let fallar = "";
const motivo = "preparo la prueba";

// la acción de Auto falla en el área marcada, para ver que un error no detiene a las demás
const todas: ActionDef[] = [...acciones, ...accionesAuto].map((a) =>
  a.id === "auto.actualizar_auto" ? ({ ...a, ejecutar: async (c: never, e: { area: string }) => { if (e.area === fallar) throw new Error("falla de prueba"); return (a.ejecutar as Function)(c, e); } } as ActionDef) : a,
);
const registro = createRegistry(todas);

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const nuevaArea = async (nombre: string) => (await runAction(pool, registro, ana, "auto.crear_auto", { espacio, nombre, motivo })) as { area: string; tableros: string[] };
const viejo = (tablero: string, t: string) => sql("update dashboards set definition = jsonb_set(definition, '{bloques,0,opciones,titulo}', $2::jsonb) where id = $1", [tablero, JSON.stringify(t)]);
const titulo = async (tablero: string) => (await sql("select definition #>> '{bloques,0,opciones,titulo}' as t from dashboards where id = $1", [tablero]))[0].t as string;
const cola = (huella: string) => crearCola({ pool, manejadores: { area_al_dia: manejadorDeAlDia({ pool, registro, pausaMs: 0 }) }, huellas: { auto: huella }, alDiaCadaMs: 0, arrendamientoMs: 1000 });
const pasada = async (huella: string) => {
  const c = cola(huella);
  const programadas = await c.programar();
  return { programadas, ...(await c.procesar()) };
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el barrido pone al día lo sin editar, respeta lo editado, no repite y salta lo archivado y lo que falla", async () => {
  const a = await nuevaArea("Auto A");
  const editada = await nuevaArea("Auto editado");
  const archivada = await nuevaArea("Auto archivado");
  const rota = await nuevaArea("Auto roto");
  const original = await titulo(a.tableros[0]!);
  for (const x of [a, editada, archivada, rota]) await viejo(x.tableros[0]!, "Viejo");
  // la persona editó este tablero (la versión pasa la de fábrica)
  await sql("update dashboards set definition = jsonb_set(definition, '{bloques,0,opciones,titulo}', '\"Mío\"'), version = version + 1 where id = $1", [editada.tableros[0]]);
  await sql("update areas set archived = true where id = $1", [archivada.area]);
  fallar = rota.area;

  const r = await pasada("h1");
  assert.equal(r.programadas, 3, "las áreas vivas; la archivada no se programa");
  assert.equal(r.hechos, 2);
  assert.equal(r.fallidos, 1, "el error de una no detiene a las demás");
  assert.equal(await titulo(a.tableros[0]!), original, "lo sin editar se reemplaza");
  assert.equal(await titulo(editada.tableros[0]!), "Mío", "lo editado se deja como está");
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1", [editada.area]))[0].n, 2, "y no se añade un «(nuevo)»");
  assert.equal(await titulo(archivada.tableros[0]!), "Viejo", "un área archivada no se toca");
  assert.equal(await titulo(rota.tableros[0]!), "Viejo");

  // otra pasada con la misma huella: lo hecho no se repite (queda solo lo que falló, que espera su reintento)
  const versiones = async () => (await sql("select id, version from dashboards where area_id = any($1) order by id", [[a.area, editada.area]])).map((f) => `${f.id}:${f.version}`);
  const antes = await versiones();
  const otra = await pasada("h1");
  assert.deepEqual([otra.programadas, otra.hechos], [0, 0]);
  assert.deepEqual(await versiones(), antes);

  // una huella nueva (otro despliegue) vuelve a mirar todo, y como ya está al día no cambia nada
  fallar = "";
  const nueva = await pasada("h2");
  assert.equal(nueva.programadas, 3);
  assert.equal(nueva.fallidos, 0);
  assert.deepEqual(await versiones(), antes);
  assert.equal(await titulo(rota.tableros[0]!), original, "la que falló se pone al día cuando ya no falla");
  assert.equal(await titulo(archivada.tableros[0]!), "Viejo");
});
