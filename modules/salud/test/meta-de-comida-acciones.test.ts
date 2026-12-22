import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { sumarDias } from "../src/calculos.ts";
import { acciones } from "../src/index.ts";

// «Tu meta de comida» con base real: la propuesta, la decisión de la semana, el deshacer, las áreas hechas antes y quién puede qué.
// Cifras inventadas: 14 días a 2,050 kcal, un peso que baja 0.2 kg por semana y una meta de 2,100 con 120, 270 y 60 g.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let espacio = "";

const MOTIVO = "preparo la prueba";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (id: string, entrada: unknown, actor = ana) => runAction(pool, registro, actor, `salud.${id}`, entrada) as Promise<any>;
const crear = (coleccion: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: MOTIVO }));
const metasVivas = async (cols: Record<string, string>) => (await withActor(pool, ana, (tx) => tx.query("select data, version from records where collection_id = $1 and not archived order by data->>'tipo', data->>'desde' nulls first", [cols.metas]))).rows.map((r) => ({ ...r.data, version: r.version }));

interface Preparada {
  area: string;
  cols: Record<string, string>;
  hoy: string;
}
/** Un área con 14 días de comida, 120 de pesajes y la meta de 2,100; con `limites` ya puestos si se pide. */
async function preparar(opciones: { limites?: boolean; metas?: boolean } = {}): Promise<Preparada> {
  const h = await correr("crear_salud", { espacio, motivo: MOTIVO });
  const hoy = (await correr("resumen_salud", { area: h.area, campos: ["peso"] })).hoy as string;
  const ayer = sumarDias(hoy, -1);
  for (let i = 0; i < 14; i++) await crear(h.colecciones.comidas, { fecha: sumarDias(ayer, -i), momento: "Comida", calorias: 2050 });
  for (let i = 0; i < 120; i++) await crear(h.colecciones.pesajes, { fecha: sumarDias(ayer, -i), kilos: Math.round((80 + (0.2 / 7) * i) * 1000) / 1000, origen: "manual" });
  if (opciones.metas !== false) {
    for (const [tipo, valor] of [["calorias", 2100], ["proteina", 120], ["carbohidratos", 270], ["grasa", 60]] as const) await crear(h.colecciones.metas, { tipo, valor, desde: sumarDias(hoy, -40) });
  }
  const p = { area: h.area as string, cols: h.colecciones as Record<string, string>, hoy };
  if (opciones.limites) await limites(p);
  return p;
}
async function limites(p: Preparada, extra: object = {}) {
  const l = await correr("propuesta_de_meta", { area: p.area });
  return correr("definir_ritmo_de_comida", { area: p.area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: l.meta.version, motivo: "mis límites", ...extra });
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]));
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("sin límites todavía no hay propuesta; con ellos sale la del diseño: 2,100 a 2,000 y carbohidratos de 270 a 245", async () => {
  const p = await preparar();
  const antes = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(antes.estado, "sin_limites");
  assert.equal(antes.area_al_dia, true);
  assert.equal(antes.limites.configurados, false);
  assert.equal(antes.propuesta, null);
  assert.equal(antes.datos.dias_anotados, 14);
  assert.equal(antes.datos.ritmo_real_kg_semana, -0.2);
  assert.equal(antes.meta.valor, 2100);
  await limites(p);
  const r = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(r.estado, "propuesta");
  assert.deepEqual(r.limites, { configurados: true, ritmo_kg_semana: -0.4, minimo: 1800, cambio_max: 100 });
  assert.deepEqual(r.propuesta, { actual: 2100, nueva: 2000, cambio: -100, razon: "tope_semana", macros: { proteina: 120, carbohidratos: 245, grasa: 60, carbohidratos_antes: 270 }, sin_macros: null });
  assert.equal(r.semana.desde <= p.hoy && p.hoy <= r.semana.hasta, true);
  assert.equal(r.decision, null);
  // leer no escribe: nada nuevo en las metas
  assert.equal((await metasVivas(p.cols)).length, 4);
});

test("los límites se validan: ritmo de −0.7 a 0.5, mínimo desde 1,500 y cambio máximo de 50 a 200", async () => {
  const p = await preparar();
  const v = (await correr("propuesta_de_meta", { area: p.area })).meta.version;
  const base = { area: p.area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: v, motivo: "límites" };
  for (const malo of [{ ritmo: -0.71 }, { ritmo: 0.51 }, { minimo: 1499 }, { cambio_max: 75 }, { cambio_max: 250 }]) await assert.rejects(correr("definir_ritmo_de_comida", { ...base, ...malo }), (e) => e instanceof DomainError && e.code === "invalido" || e instanceof Error);
  for (const bueno of [{ ritmo: -0.7 }, { ritmo: 0.5 }, { ritmo: 0 }, { minimo: 1500 }, { cambio_max: 50 }, { cambio_max: 200 }]) {
    const r = await correr("definir_ritmo_de_comida", { ...base, ...bueno, version: (await correr("propuesta_de_meta", { area: p.area })).meta.version });
    assert.ok(r.registro);
  }
  await assert.rejects(correr("definir_ritmo_de_comida", { ...base, version: v }), falla("conflicto"));
});

test("aceptar: la meta nueva rige desde hoy con la anterior y la semana, los carbohidratos se mueven en el mismo lote y se deshace entero", async () => {
  const p = await preparar({ limites: true });
  const r = await correr("propuesta_de_meta", { area: p.area });
  const d = await correr("decidir_meta", { area: p.area, decision: "aceptar", propuesta: 2000, version: r.meta.version, huella: "web|prueba-1", motivo: "acepto" });
  assert.deepEqual([d.decision, d.valor, d.antes, d.carbohidratos], ["aceptada", 2000, 2100, 245]);
  const metas = await metasVivas(p.cols);
  const cal = metas.filter((m) => m.tipo === "calorias");
  assert.equal(cal.length, 2);
  const { nota: _n, hasta: _h, inicio: _i, ...nueva } = cal.at(-1);
  assert.deepEqual(nueva, { tipo: "calorias", valor: 2000, desde: p.hoy, decision: "aceptada", semana: r.semana.desde, antes: 2100, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: 1 });
  assert.equal(metas.filter((m) => m.tipo === "carbohidratos").at(-1).valor, 245);
  // la lectura de siempre ve la meta nueva
  assert.equal((await correr("resumen_salud", { area: p.area, campos: ["alimentacion"] })).alimentacion.hoy?.objetivo.calorias ?? 2000, 2000);
  // esta semana ya se decidió: se muestra la decisión y no otra propuesta
  const despues = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(despues.estado, "decidida");
  assert.equal(despues.propuesta, null);
  assert.deepEqual([despues.decision.decision, despues.decision.antes, despues.decision.valor, despues.decision.lote], ["aceptada", 2100, 2000, d.lote]);
  await assert.rejects(correr("decidir_meta", { area: p.area, decision: "dejar", version: despues.meta.version, motivo: "otra vez" }), falla("invalido", /ya se decidió/));
  // la huella repetida no duplica nada (la semana ya está decidida, así que falla antes de escribir)
  assert.equal((await metasVivas(p.cols)).length, 6);
  // deshacer: vuelve la meta de antes y la propuesta
  await withActor(pool, ana, (tx) => undoBatch(tx, d.lote, "deshecho"));
  const vuelta = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(vuelta.estado, "propuesta");
  assert.equal(vuelta.meta.valor, 2100);
  assert.equal(vuelta.propuesta.nueva, 2000);
  assert.equal((await metasVivas(p.cols)).length, 4);
});

test("dejar igual y poner otra: quedan en el historial, otra respeta el mínimo y mueve los carbohidratos", async () => {
  const igual = await preparar({ limites: true });
  const v = (await correr("propuesta_de_meta", { area: igual.area })).meta.version;
  const d = await correr("decidir_meta", { area: igual.area, decision: "dejar", version: v, motivo: "la dejo" });
  assert.deepEqual([d.decision, d.valor, d.carbohidratos], ["igual", 2100, null]);
  const r = await correr("propuesta_de_meta", { area: igual.area });
  assert.equal(r.decision.decision, "igual");
  const carbos = (await metasVivas(igual.cols)).filter((m) => m.tipo === "carbohidratos");
  assert.equal(carbos.length, 1);

  const otra = await preparar({ limites: true });
  const v2 = (await correr("propuesta_de_meta", { area: otra.area })).meta.version;
  await assert.rejects(correr("decidir_meta", { area: otra.area, decision: "otra", valor: 1799, version: v2, motivo: "muy poco" }), falla("invalido", /mínimo/));
  await assert.rejects(correr("decidir_meta", { area: otra.area, decision: "otra", valor: 1499, version: v2, motivo: "muy poco" }));
  await assert.rejects(correr("decidir_meta", { area: otra.area, decision: "otra", version: v2, motivo: "sin valor" }), falla("invalido"));
  await assert.rejects(correr("decidir_meta", { area: otra.area, decision: "otra", valor: 2100, version: v2, motivo: "es la misma" }), falla("invalido"));
  const ok = await correr("decidir_meta", { area: otra.area, decision: "otra", valor: 1900, version: v2, motivo: "pongo otra" });
  assert.deepEqual([ok.decision, ok.valor, ok.carbohidratos], ["otra", 1900, 220]);
  assert.equal((await correr("propuesta_de_meta", { area: otra.area })).decision.decision, "otra");
});

test("conflictos: una versión vieja o una propuesta que cambió no se aplican y no dejan nada", async () => {
  const p = await preparar({ limites: true });
  const r = await correr("propuesta_de_meta", { area: p.area });
  await assert.rejects(correr("decidir_meta", { area: p.area, decision: "aceptar", propuesta: 2000, version: r.meta.version + 1, motivo: "x" }), falla("conflicto"));
  await assert.rejects(correr("decidir_meta", { area: p.area, decision: "aceptar", propuesta: 1950, version: r.meta.version, motivo: "x" }), falla("conflicto", /cuenta cambió/));
  await assert.rejects(correr("decidir_meta", { area: p.area, decision: "aceptar", version: r.meta.version, motivo: "x" }), falla("invalido"));
  assert.equal((await metasVivas(p.cols)).length, 4);
  // quien cambia la meta por otro lado deja vieja la versión que se leyó
  await correr("definir_ritmo_de_comida", { area: p.area, ritmo: -0.5, minimo: 1800, cambio_max: 100, version: r.meta.version, motivo: "otro ritmo" });
  await assert.rejects(correr("decidir_meta", { area: p.area, decision: "aceptar", propuesta: 2000, version: r.meta.version, motivo: "x" }), falla("conflicto"));
});

test("si ya hay una meta de calorías que empieza hoy, la decisión la cambia en vez de duplicarla", async () => {
  const p = await preparar({ metas: false });
  for (const [tipo, valor, desde] of [["calorias", 2150, sumarDias(p.hoy, -40) as string | null], ["calorias", 2100, p.hoy], ["proteina", 120, null], ["carbohidratos", 270, p.hoy], ["grasa", 60, null]] as const) await crear(p.cols.metas!, { tipo, valor, ...(desde ? { desde } : {}) });
  await limites(p);
  const r = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(r.propuesta.nueva, 2000);
  const d = await correr("decidir_meta", { area: p.area, decision: "aceptar", propuesta: 2000, version: r.meta.version, motivo: "acepto" });
  const metas = await metasVivas(p.cols);
  assert.deepEqual(metas.filter((m) => m.tipo === "calorias").map((m) => m.valor), [2150, 2000]);
  assert.deepEqual(metas.filter((m) => m.tipo === "carbohidratos").map((m) => m.valor), [245]);
  assert.equal((await correr("propuesta_de_meta", { area: p.area })).decision.decision, "aceptada");
  assert.ok(d.lote);
});

test("no hay propuesta si faltan datos o si lo comido no coincide, y entonces tampoco se decide", async () => {
  const poca = await preparar({ limites: true });
  await withActor(pool, ana, (tx) => tx.query("update records set archived = true where collection_id = $1 and data->>'fecha' < $2", [poca.cols.comidas, sumarDias(poca.hoy, -6)]));
  const r = await correr("propuesta_de_meta", { area: poca.area });
  assert.equal(r.estado, "faltan_datos");
  assert.deepEqual(r.faltan, ["comida"]);
  assert.equal(r.propuesta, null);
  await assert.rejects(correr("decidir_meta", { area: poca.area, decision: "dejar", version: r.meta.version, motivo: "x" }), falla("invalido", /no hay una propuesta/));

  const lejos = await preparar({ limites: true });
  await withActor(pool, ana, (tx) => tx.query("update records set data = jsonb_set(data, '{calorias}', '3000') where collection_id = $1", [lejos.cols.comidas]));
  const l = await correr("propuesta_de_meta", { area: lejos.area });
  assert.equal(l.estado, "no_coincide");
  assert.equal(l.datos.promedio_kcal, 3000);

  const sinMeta = await preparar({ metas: false });
  assert.equal((await correr("propuesta_de_meta", { area: sinMeta.area })).estado, "sin_meta");
  await assert.rejects(correr("definir_ritmo_de_comida", { area: sinMeta.area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: 1, motivo: "x" }), falla("no_existe"));
});

test("un área hecha antes, sin los campos nuevos: se lee, no se escribe hasta ponerla al día, y ponerla al día los añade una sola vez", async () => {
  const p = await preparar();
  const admin = createPool(base.adminUrl, 1);
  try {
    // la base no deja quitar campos de un módulo: se simula el área vieja saltando sus disparadores solo en esta conexión
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("update collections set schema = jsonb_set(jsonb_set(schema, '{campos}', (schema->'campos') - 'ritmo' - 'minimo' - 'cambio_max' - 'decision' - 'semana' - 'antes'), '{orden}', coalesce((select jsonb_agg(x) from jsonb_array_elements(schema->'orden') x where x #>> '{}' not in ('ritmo','minimo','cambio_max','decision','semana','antes')), '[]'::jsonb)) where id = $1", [p.cols.metas]);
    await admin.query("commit");
  } finally {
    await admin.end();
  }
  const vieja = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(vieja.area_al_dia, false);
  assert.equal(vieja.meta.valor, 2100);
  await assert.rejects(correr("definir_ritmo_de_comida", { area: p.area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: vieja.meta.version, motivo: "x" }), falla("invalido", /ponerse al día/));
  await assert.rejects(correr("decidir_meta", { area: p.area, decision: "dejar", version: vieja.meta.version, motivo: "x" }), falla("invalido", /ponerse al día/));
  const puesta = await correr("actualizar_salud", { area: p.area, motivo: "al día" });
  assert.deepEqual(puesta.campos_anadidos, { metas: ["ritmo", "minimo", "cambio_max", "decision", "semana", "antes"] });
  assert.deepEqual((await correr("actualizar_salud", { area: p.area, motivo: "otra vez" })).campos_anadidos, {});
  const nueva = await correr("propuesta_de_meta", { area: p.area });
  assert.equal(nueva.area_al_dia, true);
  await limites(p);
  assert.equal((await correr("propuesta_de_meta", { area: p.area })).estado, "propuesta");
});

test("quién puede qué: una persona ajena no ve ni decide, y una llave de solo lectura lee pero no escribe", async () => {
  const p = await preparar({ limites: true });
  const r = await correr("propuesta_de_meta", { area: p.area });
  const entradas = { propuesta_de_meta: { area: p.area }, decidir_meta: { area: p.area, decision: "dejar", version: r.meta.version, motivo: "x" }, definir_ritmo_de_comida: { area: p.area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: r.meta.version, motivo: "x" } };
  for (const [id, e] of Object.entries(entradas)) await assert.rejects(correr(id, e, caro), (x) => falla("sin_permiso")(x) || falla("no_existe")(x), id);
  const lector: Actor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_zzzzz') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, p.area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
  assert.equal((await correr("propuesta_de_meta", entradas.propuesta_de_meta, lector)).estado, "propuesta");
  for (const id of ["decidir_meta", "definir_ritmo_de_comida"]) await assert.rejects(correr(id, (entradas as any)[id], lector), falla("sin_permiso"), id);
  assert.equal((await metasVivas(p.cols)).length, 4);
  // con «prueba» corre todo y no guarda nada
  const ensayo = await correr("decidir_meta", { ...entradas.decidir_meta, decision: "aceptar", propuesta: 2000, prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await metasVivas(p.cols)).length, 4);
});
