import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, applyChange, createArea, createCollection, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// La forma que deja la importación de «yo» con sus opciones por omisión, con datos inventados: cada registro lleva la huella
// `yo|registros|<id>` (no la de Hevy), la sesión de Hevy está también en «entrenamientos» (con su hevy_id, a veces con la
// fuente del reloj y sus kcal) y una hora de inicio puede ser solo «HH:MM» con su zona.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let origen = "";
let destino = "";
const correr = (id: string, entrada: unknown) => runAction(pool, registro, ana, `salud.${id}`, entrada) as Promise<any>;
const T = { tipo: "texto" } as const;
const N = { tipo: "numero" } as const;
const E = { tipo: "entero" } as const;
const F = { tipo: "fecha" } as const;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  destino = (await correr("crear_salud", { espacio, nombre: "Salud nueva", motivo: "preparo la prueba" })).area;
  await withActor(pool, ana, async (tx) => {
    origen = (await createArea(tx, { workspaceId: espacio, name: "Salud", module: "salud", reason: "importación" })).id;
    const col = async (key: string, campos: Record<string, object>) => (await createCollection(tx, { areaId: origen, key, name: key, schema: { campos, orden: Object.keys(campos) } as never, reason: "importación" })).id;
    const hevy = await col("hevy_entrenos", { fecha: F, titulo: T, minutos: E, inicio: T, series: E, volumen: N, ejercicios: E });
    const ent = await col("entrenamientos", { fecha: F, tipo: T, minutos: E, kcal: N, km: N, fuente: T, titulo: T, inicio: T, tz: T, hevy_id: T });
    const alta = (collectionId: string, data: object, huella: string) => applyChange(tx, { collectionId, change: { kind: "create", data: data as never }, reason: "importación", fingerprint: huella, unit: "centavos" });
    await alta(hevy, { fecha: "2026-11-05", titulo: "Pierna", minutos: 55, inicio: "2026-11-05T19:00:00+00:00", series: 12, volumen: 5000, ejercicios: 4 }, "yo|registros|h1");
    await alta(ent, { fecha: "2026-11-05", tipo: "Fuerza", minutos: 55, kcal: 300, fuente: "Apple Watch", titulo: "Pierna", inicio: "2026-11-05T13:00:00-06:00", tz: "America/Mexico_City", hevy_id: "w1" }, "yo|registros|e1");
    await alta(ent, { fecha: "2026-11-08", tipo: "Caminata", minutos: 40, km: 3, fuente: "Apple Watch", inicio: "07:30", tz: "America/Mexico_City" }, "yo|registros|e2");
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la sesión de Hevy repetida se reconoce por su inicio aunque no traiga la huella de Hevy, y sus kcal pasan al entrenamiento", async () => {
  const r = await correr("traer_de_area", { area: destino, origen, motivo: "traigo mi historial" });
  assert.deepEqual(r.traidos, { entrenos: { nuevos: 2, repetidos: 0 } });
  assert.deepEqual(r.omitidos, [{ coleccion: "entrenamientos", motivo: "la sesión de Hevy ya viene como entrenamiento", n: 1 }]);
  const filas = (await withActor(pool, ana, (tx) => tx.query("select data from records where area_id = $1 and not archived order by data->>'fecha'", [destino]))).rows.map((x) => x.data);
  assert.deepEqual([filas[0].origen, filas[0].kcal, filas[0].inicio], ["hevy", 300, "2026-11-05T19:00:00Z"]);
  // «07:30» en la Ciudad de México, en noviembre, es 13:30 UTC
  assert.deepEqual([filas[1].actividad, filas[1].km, filas[1].inicio], ["Caminata", 3, "2026-11-08T13:30:00Z"]);
});
