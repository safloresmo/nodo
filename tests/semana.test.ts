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

// «Tu semana» con Postgres real: el reloj fijo a media mañana de México, cifras inventadas y tres personas con distinto acceso.

const registro = createRegistry([...acciones, ...accionesFinanzas, ...accionesCasa, ...accionesSalud]);
const HOY = "2026-12-15"; // la semana es del 9 al 15; la anterior, del 2 al 8
const AHORA = new Date("2026-12-15T16:00:00Z");
const d = (n: number) => new Date(Date.parse(`${HOY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const lola: Actor = { userId: randomUUID() };
let espacio = "";
const areas: Record<string, string> = {};

const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id, entrada, AHORA) as Promise<any>;
const sql = async (texto: string, params: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
type Semana = { desde: string; hasta: string; areas: { area: string; nombre: string; modulo: string; renglones: { texto: string; valor?: string; dinero?: number; antes?: number; nota?: string; enlace: string }[] }[] };
const semana = (actor: Actor = ana) => correr(actor, "nucleo.semana") as Promise<Semana>;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'lola', 'Lola')", [lola.userId]);
  });
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: "preparo la prueba" });
  areas.finanzas = f.area;
  await correr(ana, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await correr(ana, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "12000.00", fecha: "2026-11-01", motivo: "saldo" });
  for (const [concepto, monto, fecha] of [["Súper", "400.00", d(-2)], ["Súper anterior", "300.00", d(-9)], ["Súper lejano", "900.00", d(-40)]]) await correr(ana, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, fecha, motivo: "preparo la prueba" });
  const s = await correr(ana, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "preparo la prueba" });
  areas.salud = s.area;
  await correr(ana, "salud.registrar_entreno", { area: s.area, fecha: d(-1), actividad: "Pierna", minutos: 50, motivo: "entreno" });
  // una casa y un área libre sin nada de la semana: no aparecen
  const c = await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "preparo la prueba" });
  areas.casa = c.area;
  await correr(ana, "nucleo.crear_area", { espacio, nombre: "Notas sueltas", motivo: "área libre" });
  // Lola solo lee Finanzas; Beto no tiene nada
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'read')", [espacio, lola.userId, f.area]);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("Tu semana junta lo que cada área tiene que decir de los últimos 7 días y calla las que no", async () => {
  const r = await semana();
  assert.equal(r.desde, d(-6));
  assert.equal(r.hasta, HOY);
  assert.deepEqual(r.areas.map((a) => a.nombre), ["Finanzas", "Salud"]);
  assert.deepEqual(r.areas[0]!.renglones, [{ texto: "Gastado", dinero: 40_000, antes: 30_000, enlace: `/a/${areas.finanzas}` }]);
  assert.deepEqual(r.areas[1]!.renglones, [{ texto: "Entrenos", valor: "1", enlace: `/a/${areas.salud}` }]);
});

test("quien solo lee un área ve solo esa, y quien no tiene ninguna no ve nada", async () => {
  const l = await semana(lola);
  assert.deepEqual(l.areas.map((a) => a.nombre), ["Finanzas"]);
  assert.deepEqual((await semana(beto)).areas, []);
});

test("solo lee: no escribe nada", async () => {
  const antes = await sql("select (select count(*) from records) as registros, (select count(*) from ledger) as libro");
  await semana();
  assert.deepEqual(await sql("select (select count(*) from records) as registros, (select count(*) from ledger) as libro"), antes);
});
