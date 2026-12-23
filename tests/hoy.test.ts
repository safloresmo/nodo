import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { componerResumen } from "@nodo/worker";

// «Hoy» de punta a punta con Postgres real: una persona con nueve áreas, el reloj fijo a media mañana de México
// (lejos de la medianoche) y cifras inventadas. Además de lo que dice cada área, cuenta las consultas que cuesta.

const registro = createRegistry([...acciones, ...accionesFinanzas, ...accionesCasa, ...accionesSalud, ...accionesTrabajo, ...accionesProyectos, ...accionesDeseados, ...accionesAuto]);
const HOY = "2026-12-15";
const AHORA = new Date("2026-12-15T16:00:00Z");
const d = (n: number) => new Date(Date.parse(`${HOY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const lola: Actor = { userId: randomUUID() };
let espacio = "";

const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id, entrada, AHORA) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const crear = (coleccion: string, datos: object, unit: "centavos" | "pesos" = "centavos") => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit }));
const hoy = (actor: Actor = ana) => correr(actor, "nucleo.hoy") as Promise<{ fecha: string; omitidos: number; renglones: { area: string; nombre: string; modulo: string; texto: string; detalle?: string; monto?: string; urgencia: string; ir: string; fecha: string; accion?: { nombre: string; entrada: Record<string, unknown> } }[] }>;
const de = (r: Awaited<ReturnType<typeof hoy>>, nombre: string) => r.renglones.filter((x) => x.nombre === nombre);
const areas: Record<string, string> = {};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'lola', 'Lola')", [lola.userId]);
  });

  // Finanzas: un gasto este mes y otro el mes pasado (uno antes de esta fecha y otro después), tres cargos fijos y un pago por confirmar
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: "preparo la prueba" });
  areas.finanzas = f.area;
  const cuenta = (await crear(f.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).recordId;
  await correr(ana, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "12000.00", fecha: "2026-11-01", motivo: "saldo" });
  for (const [concepto, monto, fecha] of [["Súper", "400.00", d(-12)], ["Súper viejo", "300.00", "2026-11-10"], ["Súper lejano", "900.00", "2026-11-25"]]) await correr(ana, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Nómina", concepto, monto, fecha, motivo: "preparo la prueba" });
  for (const [nombre, monto, dias] of [["Luz", 540, 0], ["Agua", 150, 1], ["Internet", 599, 3]] as const) await crear(f.colecciones.recurrentes, { nombre, monto: monto * 100, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: d(dias), cuenta, estado: "activo" });
  await crear(f.colecciones.por_confirmar, { concepto: "Gasolina", fecha: HOY, monto: 80000, moneda: "MXN", terminacion: "1234" });
  await correr(ana, "finanzas.definir_condiciones", { area: f.area, cuenta: "Nómina", desde: "2020-12-01", tramos: [{ tasa: 10 }], base_dias: 360, retencion: 0.9, motivo: "términos del banco" });

  // Trabajo: un turno hoy; otra área de Trabajo con vacaciones
  const t = await correr(ana, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", motivo: "preparo la prueba" });
  areas.trabajo = t.area;
  await correr(ana, "trabajo.definir_empleo", { area: t.area, nombre: "Restaurante", motivo: "empleo" });
  await correr(ana, "trabajo.registrar_turno", { area: t.area, fecha: HOY, entrada: "14:00", salida: "21:30", estado: "Programado", motivo: "turno de hoy" });
  const v = await correr(ana, "trabajo.crear_trabajo", { espacio, nombre: "Oficina", motivo: "preparo la prueba" });
  areas.oficina = v.area;
  await correr(ana, "trabajo.definir_empleo", { area: v.area, nombre: "Oficina", motivo: "empleo" });
  await crear(v.colecciones.ausencias, { tipo: "Vacaciones", desde: d(-1), hasta: d(4), estado: "Aprobada" });

  // Salud: tres pesajes sin el de hoy y dos entrenos esta semana (la semana empieza el lunes 14)
  const s = await correr(ana, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "preparo la prueba" });
  areas.salud = s.area;
  for (const n of [-1, -2, -3]) await correr(ana, "salud.registrar_peso", { area: s.area, kilos: 80, fecha: d(n), motivo: "peso" });
  await correr(ana, "salud.registrar_entreno", { area: s.area, fecha: d(-1), actividad: "Pierna", minutos: 50, motivo: "entreno" });
  await correr(ana, "salud.registrar_entreno", { area: s.area, fecha: HOY, actividad: "Espalda", minutos: 45, motivo: "entreno" });

  // Casa: un quehacer de Ana que toca hoy, leche que caduca en dos días y un súper de Beto repartido entre los dos
  const c = await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "preparo la prueba" });
  areas.casa = c.area;
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'write')", [espacio, beto.userId, c.area]);
  await correr(ana, "casa.definir_quehacer", { area: c.area, tarea: "Sacar la basura", cada_dias: 2, responsable: ana.userId, proxima: HOY, motivo: "quehacer" });
  await correr(ana, "casa.ajustar_despensa", { area: c.area, producto: "Leche", cantidad: 2, minimo: 1, caduca: d(2), motivo: "despensa" });
  await correr(beto, "casa.registrar_gasto", { area: c.area, concepto: "Súper", monto: "600.00", fecha: HOY, motivo: "gasto" });

  // Proyectos: una tarea atrasada; Por comprar sin nada con fecha
  const p = await correr(ana, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo: "preparo la prueba" });
  areas.proyectos = p.area;
  await correr(ana, "proyectos.nuevo_proyecto", { area: p.area, nombre: "Casa nueva", motivo: "proyecto" });
  await correr(ana, "proyectos.anadir_tarea_proyecto", { area: p.area, proyecto: "Casa nueva", tarea: "Firmar el contrato", vence: d(-2), motivo: "tarea" });
  const w = await correr(ana, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "preparo la prueba" });
  areas.deseados = w.area;
  await correr(ana, "deseados.desear", { area: w.area, cosa: "Una mochila", precio: "800.00", motivo: "deseo" });
  // Auto: la verificación vence mañana, el seguro en 7 días y la tenencia en 40
  const au = await correr(ana, "auto.crear_auto", { espacio, nombre: "Auto", motivo: "preparo la prueba" });
  areas.auto = au.area;
  await correr(ana, "auto.definir_auto", { area: au.area, nombre: "Norvia", motor: "Gasolina", moneda: "MXN", placa: { numero: "NDO-20-21" }, motivo: "auto" });
  for (const [tipo, dias] of [["Verificación", 1], ["Seguro", 7], ["Tenencia", 40]] as const) await correr(ana, "auto.definir_tramite", { area: au.area, tipo, vence: d(dias), motivo: tipo });
  // el octavo: un área libre, sin nada que aporte
  await correr(ana, "nucleo.crear_area", { espacio, nombre: "Notas sueltas", motivo: "área libre" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("Hoy junta lo que cada área tiene que decir y calla las que no", async () => {
  const r = await hoy();
  assert.equal(r.fecha, HOY);

  const f = de(r, "Finanzas");
  assert.deepEqual(f.filter((x) => x.urgencia === "hoy").map((x) => x.texto).sort(), ["Luz", "Tienes 1 pago por confirmar"]);
  assert.equal(f.find((x) => x.texto === "Tienes 1 pago por confirmar")?.ir, `/a/${areas.finanzas}?ver=por-confirmar`);
  const luz = f.find((x) => x.texto === "Luz")!;
  assert.equal(luz.monto, "$540.00");
  assert.equal(luz.ir, `/a/${areas.finanzas}/vence`);
  assert.equal(luz.accion?.nombre, "finanzas.registrar_recurrente", "lo que vence trae su botón «Registrar»");
  assert.equal(f.find((x) => x.texto === "Agua")?.urgencia, "pronto");
  assert.equal(f.some((x) => x.texto === "Internet"), false, "lo de dentro de tres días no es de hoy");
  const gasto = f.find((x) => x.texto.startsWith("Llevas"))!;
  assert.equal(gasto.texto, "Llevas $400.00 gastados este mes");
  assert.equal(gasto.detalle, "$100.00 más que el mes pasado a esta fecha", "solo cuenta lo del mes pasado hasta el día 15");
  assert.equal(gasto.urgencia, "info");
  assert.match(f.find((x) => x.texto.startsWith("Tu dinero rindió"))?.texto ?? "", /^Tu dinero rindió \$[\d,.]+ hoy \(estimado\)$/);

  const t = de(r, "Trabajo");
  assert.deepEqual(t.map((x) => [x.texto, x.urgencia]), [["Restaurante, 14:00–21:30", "hoy"]]);
  assert.deepEqual(de(r, "Oficina").map((x) => x.texto), ["Estás de vacaciones"]);

  assert.deepEqual(de(r, "Salud").map((x) => x.texto), ["Te falta pesarte hoy", "Llevas 1 h 35 min entrenados esta semana"]);

  const c = de(r, "Casa");
  assert.ok(c.some((x) => x.texto === "Sacar la basura" && x.urgencia === "hoy"));
  assert.ok(c.some((x) => x.texto === "Le debes $300.00 a Beto"));
  assert.ok(c.some((x) => x.texto === "Algo caduca pronto en la despensa" && x.detalle === "Leche" && x.urgencia === "pronto"));

  assert.deepEqual(de(r, "Proyectos").map((x) => [x.texto, x.urgencia]), [["Firmar el contrato (Casa nueva)", "ahora"]]);
  assert.deepEqual(de(r, "Por comprar"), [], "un área sin nada que decir no aparece");
  assert.deepEqual(de(r, "Notas sueltas"), []);
  // lo urgente de cada área va antes que lo informativo
  for (const area of new Set(r.renglones.map((x) => x.area))) {
    const rangos = r.renglones.filter((x) => x.area === area).map((x) => ({ ahora: 0, hoy: 1, pronto: 2, info: 3 })[x.urgencia]!);
    assert.deepEqual(rangos, [...rangos].sort((a, b) => a - b));
  }
});

test("Auto: Hoy muestra lo de 7 días como informativo; el resumen de la mañana solo cuenta lo de mañana, con su fecha real, y nada lleva la placa", async () => {
  const r = await hoy();
  const a = de(r, "Auto");
  assert.deepEqual(a.map((x) => [x.texto, x.detalle, x.urgencia]), [["Verificación de Norvia", "Vence mañana", "pronto"], ["Seguro de Norvia", "Vence en 7 días", "info"]]);
  assert.equal(JSON.stringify(r).includes("NDO-20-21"), false);
  const { avisosRegistrados } = await import("@nodo/plugin-sdk");
  const registrados = avisosRegistrados();
  const modulo = new Map(registrados).get("auto")!;
  const crudos = await withActor(pool, ana, (tx) => modulo.hoy({ tx, userId: ana.userId, area: areas.auto!, hoy: HOY, ahora: AHORA }));
  assert.deepEqual(crudos.map((p) => [p.texto, p.fecha, p.urgencia]), [["Verificación de Norvia", d(1), undefined]]);
  const tipos = new Map(registrados.flatMap(([, x]) => x.tipos.map((t) => [t.id, t] as const)));
  const mensaje = componerResumen(crudos, tipos, HOY, false, true)!;
  assert.deepEqual([mensaje.titulo, mensaje.cuerpo], ["Mañana vence 1 trámite del auto", "Verificación de Norvia"]);
  assert.equal(JSON.stringify([crudos, mensaje]).includes("NDO-20-21"), false);
});

test("quien solo lee un área no recibe el botón de registrar", async () => {
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'read')", [espacio, lola.userId, areas.finanzas]);
  const r = await hoy(lola);
  const luz = de(r, "Finanzas").find((x) => x.texto === "Luz");
  assert.ok(luz, "la ve");
  assert.equal(luz.accion, undefined);
  assert.deepEqual([...new Set(r.renglones.map((x) => x.nombre))], ["Finanzas"], "solo lo suyo");
});

test("Hoy cuesta unas pocas consultas por área, no una por renglón", async () => {
  let consultas = 0;
  const vistos = new WeakSet<object>();
  const contado = {
    connect: async () => {
      const cliente = await pool.connect();
      if (!vistos.has(cliente)) {
        vistos.add(cliente);
        const original = cliente.query.bind(cliente) as (...a: unknown[]) => unknown;
        (cliente as { query: unknown }).query = (...a: unknown[]) => (consultas++, original(...a));
      }
      return cliente;
    },
  } as unknown as Pool;
  await runAction(contado, registro, ana, "nucleo.hoy", {}, AHORA);
  const antes = consultas;
  console.log(`consultas de «Hoy» con 9 áreas: ${antes}`);
  // la cota es holgada a propósito: lo que no debe pasar es que crezca con los renglones
  assert.ok(antes <= 60, `${antes} consultas`);
  await crear((await sql("select id from collections where area_id = $1 and key = 'recurrentes'", [areas.finanzas]))[0].id, { nombre: "Gimnasio", monto: 50000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: HOY, estado: "activo" });
  consultas = 0;
  await runAction(contado, registro, ana, "nucleo.hoy", {}, AHORA);
  assert.equal(consultas, antes, "un renglón más no cuesta otra consulta");
});

test("el resumen de la mañana no lleva lo informativo ni cambia por Hoy", async () => {
  const { avisosRegistrados } = await import("@nodo/plugin-sdk");
  const modulo = new Map(avisosRegistrados()).get("finanzas")!;
  const crudos = await withActor(pool, ana, (tx) => modulo.hoy({ tx, userId: ana.userId, area: areas.finanzas!, hoy: HOY, ahora: AHORA }));
  assert.ok(crudos.length > 0);
  assert.ok(crudos.every((p) => p.urgencia !== "info" && p.accion === undefined), "el aviso al teléfono solo trae lo que toca");
});
