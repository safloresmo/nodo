import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, applyChange, createArea, createCollection, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// El valor de la hora se calcula con lo que quien mira puede leer en Trabajo: otra persona con acceso solo a Por comprar no ve el sueldo
// de Ana ni nada de él. Cifras inventadas; hoy es 2026-12-16.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
let area = "";
const HOY = "2026-12-16";
const motivo = "preparo la prueba";
const valor = (actor: Actor) => runAction(pool, registro, actor, "deseados.valor_de_la_hora", { area, hoy: HOY }) as Promise<any>;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  const espacio = await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[beto, "beto", "Beto"], [carla, "carla", "Carla"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  area = ((await runAction(pool, registro, ana, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo })) as any).area;
  const campos = (c: Record<string, string>) => ({ campos: Object.fromEntries(Object.entries(c).map(([k, tipo]) => [k, { tipo, etiqueta: k, ...(tipo === "dinero" ? { moneda_en: "moneda" } : {}) }])), orden: Object.keys(c) });
  await withActor(pool, ana, async (tx) => {
    const trabajo = await createArea(tx, { workspaceId: espacio, name: "Trabajo", module: "trabajo", reason: motivo });
    const col = async (key: string, c: Record<string, string>) => (await createCollection(tx, { areaId: trabajo.id, key, name: key, schema: campos(c), reason: motivo, ownerModule: "trabajo" })).id;
    const empleos = await col("empleos", { nombre: "texto", moneda: "texto", jornada_horas: "numero" });
    const recibos = await col("recibos", { empleo: "texto", fecha_pago: "fecha", periodo_desde: "fecha", periodo_hasta: "fecha", total_percepciones: "dinero", neto: "dinero", moneda: "texto", origen: "texto", tipo_nomina: "texto" });
    const conceptos = await col("conceptos", { recibo: "texto", clase: "texto", tipo: "texto", concepto: "texto", importe: "dinero", gravado: "dinero", exento: "dinero", moneda: "texto" });
    const empleo = (await applyChange(tx, { collectionId: empleos, change: { kind: "create", data: { nombre: "Oficina", moneda: "MXN", jornada_horas: 8 } }, reason: motivo, unit: "centavos" })).recordId;
    for (const [desde, hasta, neto] of [["2026-10-16", "2026-10-31", 1_100_000], ["2026-11-02", "2026-11-15", 1_000_000]] as const) {
      const hecho = await applyChange(tx, { collectionId: recibos, change: { kind: "create", data: { empleo, fecha_pago: hasta, periodo_desde: desde, periodo_hasta: hasta, total_percepciones: neto, neto, moneda: "MXN", origen: "capturado", tipo_nomina: "ordinaria" } }, reason: motivo, unit: "centavos" });
      await applyChange(tx, { collectionId: conceptos, change: { kind: "create", data: { recibo: hecho.recordId, clase: "percepcion", tipo: "001", concepto: "Sueldo", importe: neto, gravado: neto, exento: 0, moneda: "MXN" } }, reason: motivo, unit: "centavos" });
    }
  });
  const admin = await base.admin();
  // Beto y Carla leen la lista de deseos; ninguno tiene acceso al área de Trabajo de Ana
  for (const a of [beto, carla]) {
    await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, a.userId]);
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, espacio, a.userId]);
  }
  await admin.end();
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("Ana ve el valor de su hora: $125 con recibos de octubre y noviembre", async () => {
  const r = await valor(ana);
  assert.equal(r.sin_trabajo, false);
  assert.deepEqual(r.valores.map((v: any) => [v.moneda, v.por_hora, v.neto, v.horas, v.meses]), [["MXN", "125.00", "21000.00", 168, ["2026-10", "2026-11"]]]);
});

test("quien lee la lista sin acceso a Trabajo no recibe nada del sueldo de Ana", async () => {
  for (const quien of [beto, carla]) {
    const r = await valor(quien);
    assert.deepEqual(r, { hoy: HOY, sin_trabajo: true, valores: [], falta: "recibos" });
  }
});

test("la lectura no guarda nada en la lista ni en Trabajo", async () => {
  const admin = await base.admin();
  try {
    const antes = (await admin.query("select count(*)::int as n, coalesce(sum(version), 0)::int as v from records")).rows[0];
    await valor(ana);
    await valor(beto);
    assert.deepEqual((await admin.query("select count(*)::int as n, coalesce(sum(version), 0)::int as v from records")).rows[0], antes);
  } finally {
    await admin.end();
  }
});

test("un Trabajo que otra persona compartió no cuenta como propio", async () => {
  const admin = await base.admin();
  try {
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) select id, workspace_id, $1, 'read' from areas where module = 'trabajo'", [carla.userId]);
  } finally {
    await admin.end();
  }
  assert.deepEqual(await valor(carla), { hoy: HOY, sin_trabajo: true, valores: [], falta: "recibos" });
});
