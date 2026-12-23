import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesCasa } from "@nodo/casa";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";

// «Tu año» con Postgres real: cifras redondas inventadas, el reloj a mediados de diciembre y tres personas con distinto acceso.

const registro = createRegistry([...acciones, ...accionesFinanzas, ...accionesSalud, ...accionesProyectos, ...accionesAuto, ...accionesCasa, ...accionesDeseados, ...accionesTrabajo]);
const AHORA = new Date("2026-12-15T16:00:00Z");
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
type Lamina = { area: string; modulo: string; titulo: string; frase: string; dinero?: number; valor?: string; nota?: string; dibujo: any; meses?: number[]; desde?: number };
type Anio = { anio: number; registros: number; pocas: boolean; anterior: boolean; laminas: Lamina[] };
const anio = (actor: Actor = ana, entrada: object = {}) => correr(actor, "nucleo.anio", entrada) as Promise<Anio>;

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
  await correr(ana, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "50000.00", fecha: "2026-01-01", motivo: "saldo" });
  const mov = (actor: Actor, concepto: string, monto: string, fecha: string, clase = "gasto", extra: object = {}) =>
    correr(actor, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, fecha, clase, motivo: "preparo la prueba", ...extra });
  await mov(ana, "Sueldo", "10000.00", "2026-03-05", "ingreso");
  await mov(ana, "Apoyo de mamá", "5000.00", "2026-03-06", "ingreso");
  await sql("update records set data = data || '{\"procedencia\": \"apoyo familiar\"}' where data->>'concepto' = 'Apoyo de mamá'");
  await mov(ana, "Renta", "3000.00", "2026-03-10");
  await mov(ana, "Viaje", "4000.00", "2026-08-12");
  await mov(ana, "Súper", "1000.00", "2025-12-31");
  const s = await correr(ana, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "preparo la prueba" });
  areas.salud = s.area;
  for (const fecha of ["2026-02-01", "2026-02-01", "2026-02-02", "2026-07-10"]) await correr(ana, "salud.registrar_entreno", { area: s.area, fecha, actividad: "Pierna", minutos: 50, motivo: "entreno" });
  await correr(ana, "salud.registrar_peso", { area: s.area, fecha: "2026-01-10", kilos: 80, motivo: "peso" });
  await correr(ana, "salud.registrar_peso", { area: s.area, fecha: "2026-11-10", kilos: 78, motivo: "peso" });
  const p = await correr(ana, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo: "preparo la prueba" });
  areas.proyectos = p.area;
  await correr(ana, "proyectos.nuevo_proyecto", { area: p.area, nombre: "App de recetas", etapa: "Lanzado", motivo: "proyecto" });
  // Lola solo lee Finanzas y Salud; Beto no tiene nada. Lola puede escribir un movimiento propio en Finanzas.
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'write'), ($4, $1, $2, 'read')", [espacio, lola.userId, f.area, s.area]);
  await mov(lola, "Cena de Lola", "700.00", "2026-05-05");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("Tu año junta una lámina por área con lo del año pedido y sus cuentas salen del SQL", async () => {
  const r = await anio(ana, { anio: 2026 });
  assert.equal(r.anio, 2026);
  assert.deepEqual(r.laminas.map((l) => l.modulo), ["finanzas", "salud", "proyectos"]);
  const [fin, sal, pro] = r.laminas as [Lamina, Lamina, Lamina];
  // entró 10 000 (el apoyo familiar no es ingreso), salió 3 000 + 4 000 (el súper de 2025 queda fuera): quedaron 3 000 pesos
  assert.equal(fin.dinero, 300_000);
  assert.equal(fin.dibujo.meses[2], 1_000_000);
  assert.equal(fin.dibujo.extra[2], 300_000);
  assert.equal(fin.dibujo.extra[7], 400_000);
  assert.equal(fin.dibujo.extra[0], 0);
  assert.match(fin.frase, /mes más caro fue agosto/);
  assert.doesNotMatch(fin.frase, /\$/);
  // tres días entrenados (dos entrenos el mismo día cuentan una vez) y dos kilos menos
  assert.match(sal.frase, /^Entrenaste 3 días\.$/);
  assert.equal(sal.desde, 1);
  assert.equal(sal.dibujo.dias.length, 365);
  assert.equal(sal.dibujo.dias.split("1").length - 1, 3);
  assert.equal(sal.dibujo.dias[31], "1");
  assert.match(sal.nota ?? "", /bajó 2 kg/);
  assert.equal(pro.frase, "Lanzaste App de recetas.");
  assert.equal(pro.dibujo.items[0].nombre, "App de recetas");
  assert.equal(r.registros, 4 + 4 + 2 + 1);
  assert.equal(r.pocas, true);
  // ya había movimientos de 2025: el año no empieza «aún no anotabas»
  assert.equal(fin.desde, 0);
  assert.equal(fin.meses![2], 3);
  assert.equal(r.anterior, true);
});

test("el año anterior solo se ofrece si hay algo tuyo de ese año", async () => {
  assert.equal((await anio(ana, { anio: 2026 })).anterior, true);
  assert.equal((await anio(beto)).anterior, false);
  assert.equal((await anio(lola)).anterior, false);
});

test("sin «anio» es el año de la persona; con otro, sus propios datos", async () => {
  assert.equal((await anio()).anio, 2026);
  const antes = await anio(ana, { anio: 2025 });
  assert.deepEqual(antes.laminas.map((l) => l.modulo), ["finanzas"]);
  assert.equal(antes.laminas[0]!.dinero, -100_000);
  assert.equal((await anio(ana, { anio: 2024 })).laminas.length, 0);
});

test("lo anotado por otra persona no aparece, ni un área sin acceso", async () => {
  // Lola escribe en Finanzas de Ana: solo ve lo suyo, y Ana no ve el movimiento de Lola
  const l = await anio(lola, { anio: 2026 });
  assert.deepEqual(l.laminas.map((x) => x.modulo), ["finanzas"]);
  assert.equal(l.laminas[0]!.dinero, -70_000);
  assert.equal(l.registros, 1);
  const a = await anio(ana, { anio: 2026 });
  assert.equal(a.laminas[0]!.dibujo.extra[4], 0);
  // Beto no tiene acceso a nada
  const b = await anio(beto, { anio: 2026 });
  assert.deepEqual(b.laminas, []);
  assert.equal(b.registros, 0);
});

test("solo lee: no escribe nada", async () => {
  const antes = await sql("select (select count(*) from records) as registros, (select count(*) from ledger) as libro");
  await anio();
  assert.deepEqual(await sql("select (select count(*) from records) as registros, (select count(*) from ledger) as libro"), antes);
});

test("Casa, Deseados, Trabajo y Auto cuentan lo suyo con sus propias cifras", async () => {
  const crear = async (accion: string, nombre: string) => correr(ana, accion, { espacio, nombre, motivo: "preparo la prueba" });
  const insertar = async (area: string, modulo: string, clave: string, datos: object[]) => {
    const [c] = await sql("select id, workspace_id from collections where area_id = $1 and owner_module = $2 and key = $3", [area, modulo, clave]);
    for (const d of datos) await sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [c.workspace_id, area, c.id, JSON.stringify(d), ana.userId]);
    return c.id as string;
  };
  const casa = await crear("casa.crear_casa", "Casa");
  await insertar(casa.area, "casa", "quehaceres", [{ tarea: "Lavar trastes", cuarto: "Cocina" }]);
  const [{ id: quehacer }] = await sql("select r.id from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'quehaceres'", [casa.area]);
  await insertar(casa.area, "casa", "hechos", [{ quehacer, persona: ana.userId, fecha: "2026-04-01" }, { quehacer, persona: ana.userId, fecha: "2026-04-08" }]);
  const deseados = await crear("deseados.crear_deseados", "Deseados");
  await insertar(deseados.area, "deseados", "deseados", [{ nombre: "Libro", estado: "Comprado", comprado: true, comprado_el: "2026-06-02" }, { nombre: "Lámpara", estado: "Comprado", comprado: true, comprado_el: "2026-06-20" }, { nombre: "Mesa", estado: "Deseado", comprado: false }]);
  const trabajo = await crear("trabajo.crear_trabajo", "Trabajo");
  await insertar(trabajo.area, "trabajo", "turnos", [{ fecha: "2026-09-01", entrada: "2026-09-01T14:00:00Z", salida: "2026-09-01T22:00:00Z", descanso_min: 60, estado: "Trabajado" }]);
  const auto = await crear("auto.crear_auto", "Auto");
  await insertar(auto.area, "auto", "autos", [{ nombre: "Sedán", energia: "Gasolina", moneda: "MXN" }]);
  const [{ id: coche }] = await sql("select r.id from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'autos'", [auto.area]);
  await insertar(auto.area, "auto", "cargas", [{ auto: coche, fecha: "2026-01-10", km: 10_000, energia: "Gasolina", moneda: "MXN" }, { auto: coche, fecha: "2026-01-31", km: 10_300, energia: "Gasolina", moneda: "MXN" }]);
  const r = await anio(ana, { anio: 2026 });
  const por = Object.fromEntries(r.laminas.map((l) => [l.modulo, l]));
  assert.equal(por.casa!.frase, "Hiciste 2 quehaceres en la casa.");
  assert.equal(por.casa!.meses![3], 2);
  assert.equal(por.casa!.dibujo.cuartos[0].n, 2);
  assert.equal(por.deseados!.frase, "Compraste 2 cosas de tu lista. Tu mejor mes fue junio.");
  assert.equal(por.deseados!.desde, 5);
  assert.equal(por.deseados!.dibujo.meses[5], 2);
  assert.equal(por.trabajo!.valor, "7 h");
  assert.equal(por.auto!.frase, "Recorriste 300 km, casi todo en enero.");
  assert.equal(por.auto!.dibujo.meses.reduce((a: number, x: number) => a + x, 0), 300);
});
