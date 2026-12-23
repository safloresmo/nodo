import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Lo que Mascotas hace de punta a punta con la base de verdad: cuentas, cartilla, lote, reglas de la base y qué ve cada nivel.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
const ewa: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
const motivo = "preparo la prueba";
const HOY = "2026-12-23";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, `mascotas.${id}`, { area, ...entrada }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const dar = (a: Actor, nivel: "read" | "write") =>
  sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, $4)", [espacio, a.userId, area, nivel]);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    for (const [a, u, n] of [[beto, "beto", "Beto"], [carla, "carla", "Carla"], [ewa, "ewa", "Ewa"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
  });
  area = ((await runAction(pool, registro, ana, "mascotas.crear_mascotas", { espacio, motivo })) as any).area;
  await dar(beto, "write");
  await dar(carla, "read");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("una mascota se crea una sola vez; la edad aproximada se guarda como fecha aproximada", async () => {
  const a = await correr(ana, "definir_mascota", { nombre: "Luna", especie: "Perro", edad_meses: 14, color: "Café", motivo });
  assert.equal(a.creado, true);
  const otra = await correr(ana, "definir_mascota", { nombre: " luna ", especie: "Perro", motivo });
  assert.deepEqual([otra.repetido, otra.mascota], [true, a.mascota]);
  // la fecha aproximada se calcula con el reloj real: la edad se lee con ese mismo día
  const f = await correr(ana, "ficha_mascota", { mascota: "Luna", hoy: new Date().toISOString().slice(0, 10) });
  assert.equal(f.edad.meses, 2);
  assert.equal(f.edad_aproximada, true);
  await assert.rejects(correr(ana, "definir_mascota", { nombre: "Sin especie", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "definir_mascota", { nombre: "Luz", especie: "Dragón", motivo }), falla("invalido"));
  await correr(ana, "definir_mascota", { nombre: "Misu", especie: "Gato", nacimiento: "2020-05-01", motivo });
});

test("anotar_cuidado: lo hecho con su siguiente por cada_dias; «hecho» marca y deja el siguiente; un solo lote", async () => {
  const r = await correr(ana, "anotar_cuidado", { mascota: "Luna", que: "Baño", fecha: "2026-12-01", cada_dias: 30, costo: "150.50", quien: "Estética Pata", motivo });
  assert.equal(r.siguiente.fecha, "2026-12-31");
  assert.deepEqual(r.gasto_sugerido && [r.gasto_sugerido.monto, r.gasto_sugerido.moneda], ["150.50", "MXN"]);
  await assert.rejects(correr(ana, "anotar_cuidado", { mascota: "Luna", que: "Baño", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "anotar_cuidado", { mascota: "Luna", que: "Baño", cada_dias: 30, siguiente: "2026-12-01", fecha: "2026-12-10", motivo }), falla("invalido"));
  const h = await correr(ana, "hecho", { mascota: "Luna", que: "Baño", fecha: "2026-12-30", motivo });
  assert.equal(h.ya_estaba, false);
  assert.equal(h.siguiente.fecha, "2027-01-29");
  const otra = await correr(ana, "hecho", { cuidado: h.cuidado, motivo });
  assert.equal(otra.ya_estaba, true);
  const f = await correr(ana, "ficha_mascota", { mascota: "Luna", hoy: HOY });
  assert.deepEqual(f.cartilla.map((c: any) => [c.que, c.fecha]), [["Baño", "2026-12-30"], ["Baño", "2026-12-01"]]);
  assert.equal(f.toca.length, 1);
  assert.equal(f.gastado_anio.cuidados, "150.50");
  const lote = (await sql("select count(*)::int as n from ledger where batch = $1", [r.lote]))[0].n;
  assert.equal(lote, 2);
});

test("peso con un decimal, uno por día; alimento: días que alcanza y que quedan", async () => {
  const p = await correr(ana, "anotar_peso", { mascota: "Luna", kilos: 12.46, fecha: "2026-12-01", motivo });
  assert.equal(p.kilos, 12.5);
  const q = await correr(ana, "anotar_peso", { mascota: "Luna", kilos: 12.9, fecha: "2026-12-15", motivo });
  assert.equal(q.cambio, 0.4);
  const mismo = await correr(ana, "anotar_peso", { mascota: "Luna", kilos: 13, fecha: "2026-12-15", motivo });
  assert.equal(mismo.peso, q.peso);
  assert.equal((await correr(ana, "ficha_mascota", { mascota: "Luna", hoy: HOY })).pesos.length, 2);
  const al = await correr(ana, "abrir_alimento", { mascota: "Luna", nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: "2026-12-01", costo: 900, motivo });
  assert.deepEqual([al.dias, al.se_acaba], [60, "2027-01-30"]);
  const r = await correr(ana, "resumen_mascotas", { hoy: HOY });
  assert.equal(r.mascotas.find((m: any) => m.nombre === "Luna").alimento.quedan, 38);
  assert.equal(r.costo_anio, "1050.50");
  await assert.rejects(correr(ana, "abrir_alimento", { mascota: "Luna", nombre: "X", costal_kg: 15, gramos_dia: 0, motivo }), falla("invalido"));
});

test("lo que ve y hace cada nivel en un área compartida; quien no tiene acceso no ve ni toca nada", async () => {
  assert.ok((await correr(carla, "resumen_mascotas", { hoy: HOY })).mascotas.length === 2);
  await assert.rejects(correr(carla, "anotar_peso", { mascota: "Luna", kilos: 12, motivo }), falla("sin_permiso"));
  await assert.rejects(correr(carla, "hecho", { mascota: "Misu", que: "Baño", motivo }), (e) => falla("sin_permiso")(e));
  assert.equal((await correr(beto, "anotar_peso", { mascota: "Misu", kilos: 4.2, fecha: "2026-12-10", motivo })).kilos, 4.2);
  await assert.rejects(correr(beto, "actualizar_mascotas", { motivo, automatico: true }), falla("sin_permiso"));
  await assert.rejects(correr(ewa, "resumen_mascotas", {}), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(correr(ewa, "ficha_mascota", { mascota: "Luna" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(correr(ewa, "definir_mascota", { nombre: "Intruso", especie: "Gato", motivo }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  assert.deepEqual(await sql("select id from records where area_id = $1 and data->>'nombre' = 'Intruso'", [area]), []);
});

test("reglas de la base: aunque se escriba por otra vía, no pasa lo que no tiene sentido", async () => {
  const luna = (await sql("select id from records where area_id = $1 and data->>'nombre' = 'Luna'", [area]))[0].id as string;
  const cols = Object.fromEntries((await sql("select key, id from collections where area_id = $1", [area])).map((c: any) => [c.key, c.id]));
  const meter = (clave: string, data: object) => sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [espacio, area, cols[clave], JSON.stringify(data), ana.userId]);
  await assert.rejects(meter("mascotas", { nombre: "luna", especie: "Perro" }), /ya hay una mascota con ese nombre/);
  await assert.rejects(meter("mascotas", { nombre: "Rex", especie: "Dragón" }), /la especie/);
  await assert.rejects(meter("pesos", { mascota: luna, fecha: HOY, kilos: 12.34 }), /un decimal/);
  await assert.rejects(meter("pesos", { mascota: luna, fecha: HOY, kilos: 0 }), /un decimal|mayor/);
  await assert.rejects(meter("cuidados", { mascota: luna, que: "Vacuna" }), /cuándo se hizo o cuándo toca/);
  await assert.rejects(meter("cuidados", { mascota: luna, que: "Vacuna", fecha: HOY, costo: 12.5 }), /entero de centavos|debe ser un entero/);
  await assert.rejects(meter("cuidados", { mascota: randomUUID(), que: "Vacuna", fecha: HOY }), /no existe|archivada/);
  await assert.rejects(meter("alimento", { mascota: luna, nombre: "X", costal_kg: 0, gramos_dia: 100, abierto: HOY }), /mayores que cero|costal_kg|mínimo|debe/);
});

test("archivar una mascota se lleva todo lo suyo en un lote y deshacer_carga lo devuelve entero", async () => {
  const antes = (await sql("select count(*)::int as n from records where area_id = $1 and not archived", [area]))[0].n;
  const r = await correr(ana, "archivar_mascota", { mascota: "Luna", motivo });
  assert.ok(r.archivados === 7);
  assert.equal((await correr(ana, "resumen_mascotas", { hoy: HOY })).mascotas.length, 1);
  await assert.rejects(correr(ana, "ficha_mascota", { mascota: "Luna" }), falla("no_existe"));
  const { acciones: nucleo } = await import("@nodo/nucleo");
  await runAction(pool, createRegistry([...nucleo]), ana, "nucleo.deshacer_carga", { lote: r.lote, motivo: "prueba" });
  assert.equal((await sql("select count(*)::int as n from records where area_id = $1 and not archived", [area]))[0].n, antes);
  assert.equal((await correr(ana, "resumen_mascotas", { hoy: HOY })).mascotas.length, 2);
});

test("el archivo directo de una mascota con cosas vivas se rechaza al confirmar", async () => {
  await assert.rejects(sql("update records set archived = true where area_id = $1 and data->>'nombre' = 'Misu'", [area]), /aún tiene cuidados, pesos o alimento vivos/);
});

test("los avisos de Tu día: lo de hoy y atrasado, el alimento por acabarse, con botón solo a quien escribe; el aviso no lleva dinero", async () => {
  const { avisosRegistrados } = await import("@nodo/plugin-sdk");
  const modulo = new Map(avisosRegistrados()).get("mascotas")!;
  await correr(ana, "anotar_cuidado", { mascota: "Misu", que: "Vacuna", nombre: "Triple", siguiente: "2026-12-23", costo: "500", motivo });
  await correr(ana, "abrir_alimento", { mascota: "Misu", nombre: "Croquetas", costal_kg: 3, gramos_dia: 100, abierto: "2026-11-26", motivo });
  const ver = (a: Actor, escribe: boolean) => withActor(pool, a, (tx) => modulo.hoy!({ tx, userId: a.userId, area, hoy: HOY, escribe }));
  const dueno = await ver(ana, true);
  assert.deepEqual(dueno.map((p: any) => p.tipo).sort(), ["mascota_alimento", "mascota_cuidado"]);
  assert.ok(dueno.find((p: any) => p.tipo === "mascota_cuidado")?.accion, "quien escribe tiene botón");
  assert.ok(!JSON.stringify(dueno).includes("500"));
  const lectora = await ver(carla, false);
  assert.equal(lectora.length, 2, "quien vive en casa, con lectura, ve lo mismo");
  assert.ok(!lectora.some((p: any) => p.accion));
  assert.deepEqual(await withActor(pool, ewa, (tx) => modulo.hoy!({ tx, userId: ewa.userId, area, hoy: HOY })).catch(() => "sin acceso"), "sin acceso");
});
