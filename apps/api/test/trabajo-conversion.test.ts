import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesTrabajo } from "@nodo/trabajo";

// Trabajo junto a todo lo demás: sus acciones no chocan con las de otros módulos (ni en el nombre corto que ven los agentes) y
// un área hecha con la plantilla de oficina, con sus ejemplos, se convierte al módulo sin tocar el origen.

const registro = createRegistry([...acciones, ...accionesFinanzas, ...accionesSalud, ...accionesCasa, ...accionesTrabajo]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";

const correr = (id: string, entrada: unknown) => runAction(pool, registro, ana, id, entrada) as Promise<any>;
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
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el registro con todos los módulos se arma: ningún nombre de acción ni de herramienta se repite", () => {
  assert.ok(registro.has("trabajo.fichar_entrada"));
  assert.ok(registro.has("trabajo.traer_a_trabajo"));
});

test("un área de la plantilla de oficina, con sus ejemplos, se convierte en Trabajo: proyectos, tareas con su proyecto y pendientes", async () => {
  const vieja = await correr("nucleo.crear_area_desde_plantilla", { espacio, plantilla: "trabajo", nombre: "Oficina", ejemplos: true, motivo: "prueba" });
  const nueva = await correr("trabajo.crear_trabajo", { espacio, nombre: "Oficina con turnos", partes: ["turnos", "tareas"], motivo: "prueba" });
  const antes = (await sql("select count(*)::int as n from records where area_id = $1", [vieja.area]))[0].n;
  const ensayo = await correr("trabajo.traer_a_trabajo", { area: nueva.area, origen: vieja.area, prueba: true, motivo: "ensayo" });
  assert.equal(ensayo.prueba, true);
  assert.equal((await sql("select count(*)::int as n from records where area_id = $1 and collection_id = any($2::uuid[])", [nueva.area, [nueva.colecciones.tareas, nueva.colecciones.proyectos]]))[0].n, 0);
  const r = await correr("trabajo.traer_a_trabajo", { area: nueva.area, origen: vieja.area, motivo: "paso a Trabajo" });
  assert.deepEqual(Object.fromEntries(Object.entries<any>(r.traidos).map(([k, v]) => [k, v.nuevos])), { proyectos: 2, tareas: 6 });
  // las reuniones no tienen equivalente: se dicen
  assert.deepEqual(r.omitidos.map((o: any) => [o.coleccion, o.n]), [["reuniones", 2]]);
  const tareas = await sql("select data from records where collection_id = $1 and not archived order by id", [nueva.colecciones.tareas]);
  const proyectos = await sql("select id, data from records where collection_id = $1 and not archived", [nueva.colecciones.proyectos]);
  assert.equal(tareas.filter((t) => t.data.proyecto).length, 4, "las cuatro tareas de la plantilla apuntan a su proyecto");
  assert.ok(tareas.every((t) => !t.data.proyecto || proyectos.some((p) => p.id === t.data.proyecto)));
  // el origen quedó como estaba, y repetir no cambia nada
  assert.equal((await sql("select count(*)::int as n from records where area_id = $1", [vieja.area]))[0].n, antes);
  const otra = await correr("trabajo.traer_a_trabajo", { area: nueva.area, origen: vieja.area, motivo: "otra vez" });
  assert.ok(Object.values<any>(otra.traidos).every((t) => t.nuevos === 0));
  // el tablero de tareas del área nueva se calcula con lo traído
  const tablero = (await sql("select id from dashboards where area_id = $1 and name = 'Tareas'", [nueva.area]))[0].id;
  const v = await correr("trabajo.ver_tablero_trabajo", { tablero });
  assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  assert.equal(v.datos.abiertas.valor, 5, "seis tareas, una hecha");
});
