import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Deudas, ingresos recurrentes, inversiones, proyecciones e historial de «yo»: base real, pesos MXN, cifras inventadas
// y calculadas a mano (los cálculos puros están en planeacion.test.ts).

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let personal = "";
const HOY = "2026-12-13";

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const f = (nombre: string) => `finanzas.${nombre}`;

async function areaNueva(espacio: string, nombre = "Finanzas") {
  const { area, colecciones } = await correr(ana, f("crear_finanzas"), { espacio, nombre, motivo: "mis cuentas" });
  const crear = (clave: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones[clave], change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
  const cuenta = async (datos: object) => (await crear("cuentas", datos)).recordId as string;
  return { area: area as string, crear, cuenta, colecciones: colecciones as Record<string, string> };
}
const cuentas = async (area: string) => Object.fromEntries((await correr(ana, f("resumen"), { area, campos: ["cuentas"], hoy: HOY })).cuentas.map((c: any) => [c.nombre, c.saldo]));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    personal = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("deudas: saldo, pagos y fecha de liquidación con interés (12,000.00 al 12 % con 2,000.00 al mes), y la tabla de pagos", async () => {
  const a = await areaNueva(personal);
  await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  const auto = await a.cuenta({ nombre: "Auto", clase: "prestamo", moneda: "MXN", tasa: 12, pago_minimo: 200_000, dia_pago: 10, acreedor: "Financiera" });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "10000.00", fecha: "2026-11-30", motivo: "arranque" });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Auto", saldo: "-12000.00", fecha: "2026-11-30", motivo: "arranque" });

  let r = await correr(ana, f("deudas"), { area: a.area, hoy: HOY });
  const d = r.deudas[0];
  assert.deepEqual([d.nombre, d.debe, d.pago_mensual, d.n_pagos, d.pagado, d.falta], ["Auto", "12000.00", "2000.00", 0, "0.00", []]);
  // 7 pagos: seis de 2,000.00 y uno de 438.54 (4.34 de interés); intereses 438.54 en total; el primero el 10 de enero
  assert.deepEqual(d.liquidacion, { sin_fin: false, fecha: "2027-07-10", n_pagos: 7, intereses: "438.54", total: "12438.54" });
  assert.equal(r.por_moneda.MXN.debe, "12000.00");
  assert.equal(d.amortizacion, undefined);

  r = await correr(ana, f("deudas"), { area: a.area, cuenta: "Auto", hoy: HOY });
  assert.deepEqual(r.deudas[0].amortizacion.map((x: any) => [x.numero, x.fecha, x.pago, x.interes, x.capital, x.saldo]).slice(0, 2).concat(r.deudas[0].amortizacion.slice(-1).map((x: any) => [x.numero, x.fecha, x.pago, x.interes, x.capital, x.saldo])), [
    [1, "2027-01-10", "2000.00", "120.00", "1880.00", "10120.00"],
    [2, "2027-02-10", "2000.00", "101.20", "1898.80", "8221.20"],
    [7, "2027-07-10", "438.54", "4.34", "434.20", "0.00"],
  ]);

  // «¿y si pago 4,000?»: 4 pagos (3,880 + 3,918.80 + 3,957.99 + 245.64), 245.64 de interés
  r = await correr(ana, f("deudas"), { area: a.area, cuenta: "Auto", pago: "4000", hoy: HOY });
  assert.deepEqual(r.deudas[0].liquidacion, { sin_fin: false, fecha: "2027-04-10", n_pagos: 4, intereses: "245.64", total: "12245.64" });
  // un pago que no cubre el interés del mes (120.00) nunca liquida
  r = await correr(ana, f("deudas"), { area: a.area, cuenta: "Auto", pago: "100", hoy: HOY });
  assert.equal(r.deudas[0].liquidacion.sin_fin, true);
  assert.ok((await correr(ana, f("validar"), { area: a.area })).errores.length === 0);

  // un pago de 2,000.00 el 10 de diciembre: la deuda baja a 10,000.00 y la tabla se rehace (6 pagos, 311.17 de interés)
  await correr(ana, f("pagar_tarjeta"), { area: a.area, de: "Nómina", tarjeta: "Auto", monto: "2000.00", fecha: "2026-12-10", motivo: "pago del préstamo" });
  r = await correr(ana, f("deudas"), { area: a.area, hoy: HOY });
  const p = r.deudas[0];
  assert.deepEqual([p.debe, p.n_pagos, p.pagado, p.ultimo_pago], ["10000.00", 1, "2000.00", "2026-12-10"]);
  assert.deepEqual(p.liquidacion, { sin_fin: false, fecha: "2027-06-10", n_pagos: 6, intereses: "311.17", total: "10311.17" });

  // sin pago mensual no hay fecha que dar y la respuesta dice qué falta
  const sinPago = await a.cuenta({ nombre: "Casa", clase: "prestamo", moneda: "MXN" });
  assert.ok(sinPago);
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Casa", saldo: "-500.00", motivo: "arranque" });
  const casa = (await correr(ana, f("deudas"), { area: a.area, hoy: HOY })).deudas.find((x: any) => x.nombre === "Casa");
  assert.deepEqual([casa.liquidacion, casa.falta], [null, ["el pago mensual", "la tasa"]]);
});

test("tarjeta con compra a meses: el próximo pago es lo de contado más la cuota del mes, igual en deudas y en proyecciones; el interés no incluye las cuotas por venir", async () => {
  const a = await areaNueva(personal);
  const nomina = await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await a.cuenta({ nombre: "Nu", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25, tasa: 12, pago_minimo: 20_000, paga_con: nomina });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "10000.00", fecha: "2026-11-30", motivo: "arranque" });
  // en el periodo que cierra el 5 de diciembre: 450.00 de contado y una compra a 12 meses de 1,200.00 (cuotas de 100.00 desde el 25 de diciembre)
  await correr(ana, f("registrar_movimiento"), { area: a.area, cuenta: "Nu", monto: "450.00", concepto: "Súper", fecha: "2026-11-25", motivo: "gasto" });
  await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Nu", monto: "1200.00", meses: 12, concepto: "Teléfono", fecha: "2026-11-20", motivo: "compra" });

  const d = (await correr(ana, f("deudas"), { area: a.area, hoy: HOY })).deudas.find((x: any) => x.nombre === "Nu");
  assert.deepEqual([d.debe, d.cuotas_pendientes, d.saldo_con_interes], ["1650.00", "1200.00", "450.00"]);
  // lo de contado se liquida pronto, pero la deuda sigue hasta la última de las 12 cuotas
  assert.equal(d.cuotas_hasta, "2027-11-25");
  assert.ok(d.liquidacion.fecha < d.cuotas_hasta);
  // como la proyección: pagando cada estado completo, la deuda acaba con la última cuota, sin intereses
  assert.deepEqual(d.pagando_completo, { fecha: "2027-11-25", n_pagos: 12 });
  assert.deepEqual(d.proximo_pago, { fecha: "2026-12-25", monto: "550.00" });

  const p = await correr(ana, f("proyecciones"), { area: a.area, meses: 2, hoy: HOY });
  assert.deepEqual(p.eventos.filter((e: any) => e.concepto === "Pago de Nu").slice(0, 2).map((e: any) => [e.fecha, e.monto]), [["2026-12-25", "-550.00"], ["2027-01-25", "-100.00"]]);

  // el interés (1 % al mes) se calcula sobre 450.00 de contado, no sobre los 1,650.00 que se deben
  const t = (await correr(ana, f("deudas"), { area: a.area, cuenta: "Nu", pago: "200", hoy: HOY })).deudas[0];
  assert.deepEqual(t.amortizacion.slice(0, 2).map((x: any) => [x.pago, x.interes, x.capital, x.saldo]), [["200.00", "4.50", "195.50", "254.50"], ["200.00", "2.55", "197.45", "57.05"]]);
});

test("ingresos recurrentes: registrar lo que cayó, la diferencia contra lo esperado, el conflicto de versión y deshacer", async () => {
  const a = await areaNueva(personal);
  const nomina = await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "1000.00", fecha: "2026-11-30", motivo: "arranque" });
  const s = await a.crear("ingresos_recurrentes", { nombre: "Sueldo", clase: "sueldo", monto: 2_000_000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-15", cuenta: nomina, estado: "activo" });
  const leer = async () => (await correr(ana, f("ingresos"), { area: a.area, hoy: HOY, meses: 4 }));

  let r = await leer();
  assert.deepEqual(r.ingresos.map((i: any) => [i.nombre, i.monto, i.siguiente_fecha, i.cuenta, i.ultimo]), [["Sueldo", "20000.00", "2026-12-15", "Nómina", null]]);
  assert.deepEqual(r.periodos.map((p: any) => [p.mes, p.esperado, p.real, p.diferencia, p.pendiente]), [["2026-12", "0.00", "0.00", "0.00", "20000.00"], ["2027-01", "0.00", "0.00", "0.00", "20000.00"], ["2027-02", "0.00", "0.00", "0.00", "20000.00"]]);

  // cayeron 19,500.00 (bruto 25,000.00, ISR 4,000.00, IMSS 1,500.00): 500.00 menos de lo esperado
  const ok = await correr(ana, f("registrar_ingreso"), { area: a.area, ingreso: s.recordId, version: s.record.version, monto: "19500.00", fecha: "2026-12-15", bruto: "25000", retencion: "4000", imss: "1500", motivo: "llegó el sueldo" });
  assert.deepEqual([ok.esperado, ok.real, ok.diferencia, ok.siguiente_fecha, ok.saldo], ["20000.00", "19500.00", "-500.00", "2027-01-15", "20500.00"]);
  const mov = (await withActor(pool, ana, (tx) => tx.query("select data from records where id = $1", [ok.movimiento]))).rows[0].data;
  assert.deepEqual([mov.clase, mov.importe, mov.esperado, mov.bruto, mov.retencion, mov.imss, mov.fuente, mov.procedencia], ["ingreso", 1_950_000, 2_000_000, 2_500_000, 400_000, 150_000, s.recordId, "ganado"]);
  r = await leer();
  assert.deepEqual(r.ingresos[0].ultimo, { fecha: "2026-12-15", real: "19500.00", esperado: "20000.00", diferencia: "-500.00" });
  assert.deepEqual(r.periodos.map((p: any) => [p.mes, p.esperado, p.real, p.diferencia, p.pendiente]), [["2026-12", "20000.00", "19500.00", "-500.00", "0.00"], ["2027-01", "0.00", "0.00", "0.00", "20000.00"], ["2027-02", "0.00", "0.00", "0.00", "20000.00"]]);
  assert.equal((await correr(ana, f("resumen"), { area: a.area, hoy: "2026-12-15" })).por_moneda.MXN.ingreso_mes, "19500.00", "el depósito es del 15: cuenta desde ese día");

  // con la versión vieja, otra persona ya lo registró: conflicto y nada nuevo
  await assert.rejects(correr(ana, f("registrar_ingreso"), { area: a.area, ingreso: s.recordId, version: s.record.version, motivo: "otra vez" }), falla("conflicto"));
  assert.equal((await cuentas(a.area)).Nómina, "20500.00");

  // deshacer lo regresa todo: el saldo y la siguiente fecha
  await correr(ana, f("deshacer_operacion"), { movimiento: ok.movimiento, motivo: "era otro depósito" });
  assert.equal((await cuentas(a.area)).Nómina, "1000.00");
  r = await leer();
  assert.equal(r.ingresos[0].siguiente_fecha, "2026-12-15");

  // sin monto registra lo esperado; con la misma huella, el reintento no repite ni adelanta
  const v = r.ingresos[0].version;
  const h1 = await correr(ana, f("registrar_ingreso"), { area: a.area, ingreso: s.recordId, version: v, fecha: "2026-12-15", huella: "sueldo-dic", motivo: "llegó el sueldo" });
  assert.deepEqual([h1.real, h1.diferencia, h1.repetido, h1.siguiente_fecha], ["20000.00", "0.00", false, "2027-01-15"]);
  const h2 = await correr(ana, f("registrar_ingreso"), { area: a.area, ingreso: s.recordId, version: v + 2, fecha: "2026-12-15", huella: "sueldo-dic", motivo: "reintento" });
  assert.deepEqual([h2.repetido, h2.siguiente_fecha], [true, "2027-01-15"]);
  assert.equal((await cuentas(a.area)).Nómina, "21000.00");

  // un ingreso estimado no entra a lo pendiente; uno pausado no se registra
  await a.crear("ingresos_recurrentes", { nombre: "Bono", clase: "bono", monto: 500_000, moneda: "MXN", frecuencia: "anual", siguiente_fecha: "2027-02-01", cuenta: nomina, estado: "estimado" });
  r = await leer();
  assert.equal(r.periodos.find((p: any) => p.mes === "2027-02").pendiente, "20000.00");
  const pausado = await a.crear("ingresos_recurrentes", { nombre: "Extra", monto: 100_000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-20", cuenta: nomina, estado: "pausado" });
  await assert.rejects(correr(ana, f("registrar_ingreso"), { area: a.area, ingreso: pausado.recordId, version: 1, motivo: "no" }), falla("invalido"));
});

test("inversiones: aportado (traspasos), valor capturado a mano, rendimiento y valor desactualizado", async () => {
  const a = await areaNueva(personal);
  await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await a.cuenta({ nombre: "Fondo", clase: "inversion", moneda: "MXN" });
  await a.cuenta({ nombre: "Sin valor", clase: "retiro", moneda: "MXN" });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "20000.00", fecha: "2026-11-30", motivo: "arranque" });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Fondo", saldo: "5000.00", fecha: "2026-11-30", motivo: "arranque" });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Sin valor", saldo: "300.00", fecha: "2026-11-30", motivo: "arranque" });
  // aportar 1,000.00 y retirar 500.00 son traspasos: no cuentan como gasto
  await correr(ana, f("registrar_traspaso"), { area: a.area, de: "Nómina", a: "Fondo", monto: "1000.00", fecha: "2026-12-01", motivo: "aporte" });
  await correr(ana, f("registrar_traspaso"), { area: a.area, de: "Fondo", a: "Nómina", monto: "500.00", fecha: "2026-12-05", motivo: "retiro" });
  const v1 = await correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Fondo", valor: "6100.00", fecha: "2026-12-10", motivo: "estado de cuenta" });
  assert.deepEqual([v1.valor, v1.aportado, v1.rendimiento, v1.rendimiento_pct], ["6100.00", "5500.00", "600.00", 10.91]);
  const v2 = await correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Fondo", valor: "5900", fecha: "2026-12-12", huella: "fondo-12", motivo: "estado de cuenta" });
  assert.equal((await correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Fondo", valor: "5900", fecha: "2026-12-12", huella: "fondo-12", motivo: "reintento" })).valuacion, v2.valuacion);

  let r = await correr(ana, f("inversiones"), { area: a.area, hoy: HOY });
  const fondo = r.posiciones.find((p: any) => p.nombre === "Fondo");
  assert.deepEqual([fondo.aportado, fondo.aportes, fondo.retiros, fondo.n_aportes, fondo.valor, fondo.valor_al, fondo.rendimiento, fondo.rendimiento_pct, fondo.desactualizado, fondo.n_valores], ["5500.00", "6000.00", "500.00", 2, "5900.00", "2026-12-12", "400.00", 7.27, false, 2]);
  const sin = r.posiciones.find((p: any) => p.nombre === "Sin valor");
  assert.deepEqual([sin.aportado, sin.valor, sin.rendimiento, sin.desactualizado], ["300.00", null, null, true]);
  assert.deepEqual(r.por_moneda.MXN, { aportado: "5800.00", valor: "5900.00", rendimiento: "400.00", rendimiento_pct: 7.27, sin_valor: 1 });
  // dos meses después el valor ya es viejo
  r = await correr(ana, f("inversiones"), { area: a.area, hoy: "2027-03-01" });
  assert.equal(r.posiciones.find((p: any) => p.nombre === "Fondo").desactualizado, true);
  // el neto no se mueve por el valor: lo que se aportó sigue siendo el saldo
  assert.equal((await cuentas(a.area)).Fondo, "5500.00");

  await assert.rejects(correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Nómina", valor: "1", motivo: "no es inversión" }), falla("invalido"));
  await assert.rejects(correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Fondo", valor: "-1", motivo: "mal" }), falla("invalido"));
  // un valor en otra moneda de su cuenta no pasa por la acción; si llega por la puerta genérica, «validar» lo avisa
  await a.crear("valuaciones", { cuenta: (await withActor(pool, ana, (tx) => tx.query("select id from records where data->>'nombre' = 'Fondo' and area_id = $1", [a.area]))).rows[0].id, fecha: "2026-12-11", valor: 100, moneda: "USD" });
  assert.match((await correr(ana, f("validar"), { area: a.area })).avisos.map((x: any) => x.mensaje).join("\n"), /está en USD y la cuenta es MXN/);
});

test("proyecciones: el flujo de 3 meses y el saldo de cada cuenta con compras a meses, estado de cuenta, préstamo, cargo fijo, sueldo y meta", async () => {
  const a = await areaNueva(personal);
  const nomina = await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await a.cuenta({ nombre: "Efectivo", clase: "efectivo", moneda: "MXN" });
  await a.cuenta({ nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25, paga_con: nomina });
  await a.cuenta({ nombre: "Auto", clase: "prestamo", moneda: "MXN", tasa: 12, pago_minimo: 200_000, dia_pago: 10, paga_con: nomina });
  for (const [cuenta, saldo] of [["Nómina", "10000.00"], ["Efectivo", "500.00"], ["Azul", "-2000.00"], ["Auto", "-12000.00"]]) await correr(ana, f("saldo_inicial"), { area: a.area, cuenta, saldo, fecha: "2026-11-30", motivo: "arranque" });
  // un cargo de 450.00 en el periodo que ya cortó (5 nov – 5 dic) y una compra a 3 meses de 1,000.00: Azul debe 3,450.00
  // (los 2,000.00 de antes, el cargo y la compra); el 25 de dic toca pagar 2,450.00 y después, cada cuota
  await correr(ana, f("registrar_movimiento"), { area: a.area, cuenta: "Azul", monto: "450.00", concepto: "Súper", fecha: "2026-11-20", motivo: "gasto" });
  await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Azul", monto: "1000.00", meses: 3, concepto: "Teléfono", fecha: "2026-12-12", motivo: "compra" });
  await a.crear("recurrentes", { nombre: "Luz", monto: 60_000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-15", cuenta: nomina, estado: "activo" });
  await a.crear("ingresos_recurrentes", { nombre: "Sueldo", monto: 800_000, moneda: "MXN", frecuencia: "quincenal", siguiente_fecha: "2026-12-15", cuenta: nomina, estado: "activo" });
  const meta = await a.crear("metas", { nombre: "Viaje", objetivo: 300_000, moneda: "MXN", limite: "2027-02-28" });
  await correr(ana, f("aportar_meta"), { area: a.area, meta: "Viaje", monto: "600.00", fecha: "2026-12-01", motivo: "aporte" });
  assert.ok(meta);

  const p = await correr(ana, f("proyecciones"), { area: a.area, meses: 3, hoy: HOY });
  assert.deepEqual([p.desde, p.hasta, p.meses, p.sin_cuenta], [HOY, "2027-02-28", ["2026-12", "2027-01", "2027-02"], 0]);
  assert.deepEqual(p.flujo.MXN, [
    { mes: "2026-12", entradas: "16000.00", salidas: "3050.00", neto: "12950.00", para_metas: "800.00" },
    { mes: "2027-01", entradas: "16000.00", salidas: "2933.34", neto: "13066.66", para_metas: "800.00" },
    { mes: "2027-02", entradas: "16000.00", salidas: "2933.33", neto: "13066.67", para_metas: "800.00" },
  ]);
  const saldos = (nombre: string) => p.cuentas.find((c: any) => c.nombre === nombre).meses.map((m: any) => m.saldo);
  assert.deepEqual(saldos("Nómina"), ["22950.00", "36016.66", "49083.33"]);
  assert.deepEqual(saldos("Efectivo"), ["500.00", "500.00", "500.00"]);
  assert.deepEqual(saldos("Azul"), ["-1000.00", "-666.66", "-333.33"]);
  assert.deepEqual(saldos("Auto"), ["-12000.00", "-10120.00", "-8221.20"]);
  assert.deepEqual(p.eventos.filter((e: any) => e.concepto === "Pago de Azul").map((e: any) => [e.fecha, e.monto, e.cuenta, e.deuda]), [["2026-12-25", "-2450.00", "Nómina", "Azul"], ["2027-01-25", "-333.34", "Nómina", "Azul"], ["2027-02-25", "-333.33", "Nómina", "Azul"]]);
  assert.deepEqual(p.alertas, []);
  // lo proyectado no escribe nada: los saldos de hoy son los mismos
  assert.deepEqual(await cuentas(a.area), { Efectivo: "500.00", Nómina: "10000.00", Azul: "-3450.00", Auto: "-12000.00" });

  // sin «Se paga desde», el pago cuenta en el flujo pero no baja ninguna cuenta, y la respuesta lo dice
  const sin = await areaNueva(personal);
  const n2 = await sin.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await sin.cuenta({ nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25 });
  await correr(ana, f("saldo_inicial"), { area: sin.area, cuenta: "Nómina", saldo: "1000.00", fecha: "2026-11-30", motivo: "arranque" });
  await correr(ana, f("registrar_movimiento"), { area: sin.area, cuenta: "Azul", monto: "450.00", concepto: "Súper", fecha: "2026-11-20", motivo: "gasto" });
  const q = await correr(ana, f("proyecciones"), { area: sin.area, meses: 1, hoy: HOY });
  assert.deepEqual([q.sin_cuenta, q.flujo.MXN[0].salidas, q.cuentas.find((c: any) => c.nombre === "Nómina").meses[0].saldo], [1, "450.00", "1000.00"]);
  assert.ok(n2);
});

test("un área hecha antes de estas funciones se actualiza una vez, sin tocar lo que tenía, y las funciones nuevas lo piden mientras tanto", async () => {
  const vieja = await areaNueva(personal);
  // se vuelve «anterior» con SQL de administrador: sin las colecciones nuevas y sin sus campos, como una hecha con la versión 1
  const admin = await base.admin();
  try {
    const nuevas = [vieja.colecciones.ingresos_recurrentes, vieja.colecciones.valuaciones];
    await admin.query("alter table collections disable trigger collections_owner");
    for (const [clave, campos] of [["cuentas", ["paga_con"]], ["movimientos", ["fuente", "esperado"]]] as const) {
      await admin.query("update collections set schema = jsonb_set(jsonb_set(schema, '{campos}', (schema -> 'campos') - $2::text[]), '{orden}', (select coalesce(jsonb_agg(o), '[]') from jsonb_array_elements(schema -> 'orden') o where not (o #>> '{}') = any($2::text[]))) where id = $1", [vieja.colecciones[clave], campos]);
    }
    await admin.query("alter table collections enable trigger collections_owner");
    await admin.query("delete from collections where id = any($1::uuid[])", [nuevas]);
  } finally {
    await admin.end();
  }
  assert.equal((await correr(ana, f("inversiones"), { area: vieja.area, hoy: HOY })).al_dia, false);
  await vieja.cuenta({ nombre: "Fondo", clase: "inversion", moneda: "MXN" });
  const antes = await correr(ana, f("resumen"), { area: vieja.area, hoy: HOY });
  await assert.rejects(correr(ana, f("capturar_valor"), { area: vieja.area, cuenta: "Fondo", valor: "1", motivo: "m" }), (e) => falla("invalido")(e) && /actualizar_area/.test((e as Error).message));
  const r = await correr(ana, f("actualizar_area"), { area: vieja.area, motivo: "pongo al día el área" });
  assert.deepEqual(r, { creadas: ["ingresos_recurrentes", "valuaciones"], campos_anadidos: { cuentas: ["paga_con"], movimientos: ["fuente", "esperado"] }, tableros_cambiados: [], tableros_archivados: [], tableros_editados: [] });
  // ya puede capturar valores en su nueva colección
  assert.equal((await correr(ana, f("inversiones"), { area: vieja.area, hoy: HOY })).al_dia, true);
  // repetirla no hace nada
  assert.deepEqual(await correr(ana, f("actualizar_area"), { area: vieja.area, motivo: "otra vez" }), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_archivados: [], tableros_editados: [] });
  assert.deepEqual(await correr(ana, f("resumen"), { area: vieja.area, hoy: HOY }), antes);
  // una persona sin permiso de definir no la corre
  await assert.rejects(correr(beto, f("actualizar_area"), { area: vieja.area, motivo: "no" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
});

test("historial de «yo»: páginas y filtros, solo para quien administra el área y nunca con llave", async () => {
  const casa = await withActor(pool, ana, async (tx) => (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws as string);
  const a = await areaNueva(casa, "Finanzas de la casa");
  // el libro que trajo «yo» (ya no hay importador): cinco renglones sembrados tal como quedaron en la base
  const en = async (nombre: string) => a.cuenta({ nombre, clase: "corriente", moneda: "MXN" });
  const [gasto, repetido, meta, pagado] = [await en("Súper"), await en("Repetido"), await en("Meta"), await en("Pagado")];
  const renglones: [string, string | null, string, string, string, string, unknown, unknown, string][] = [
    ["1", null, "2026-10-01T12:00:00Z", "yo", "crear", "coleccion", null, { nombre: "movimientos" }, "alta del área"],
    ["2", gasto, "2026-11-10T12:00:00Z", "yo", "crear", "registro", null, { monto: 80000 }, "gasto"],
    ["3", repetido, "2026-11-21T12:00:00Z", "yo · atajo", "archivar", "registro", { monto: 99900 }, null, "estaba repetido"],
    ["4", meta, "2026-11-30T12:00:00Z", "yo", "cambiar", "registro", { guardado: 100000 }, { guardado: 120000 }, "aporte"],
    ["5", pagado, "2026-11-25T12:00:00Z", "yo", "cambiar", "registro", { estado: "pendiente" }, { estado: "pagado" }, "pagado"],
  ];
  const admin = await base.admin();
  try {
    for (const [id, registro, cuando, autor, accion, tipo, antes, despues, motivo] of renglones) {
      await admin.query("insert into imported_ledger (workspace_id, area_id, source, source_id, record_id, at, actor_label, target_type, action, before, after, reason) values ($1, $2, 'yo', $3, $4, $5, $6, $7, $8, $9, $10, $11)", [casa, a.area, id, registro, cuando, autor, tipo, accion, antes === null ? null : JSON.stringify(antes), despues === null ? null : JSON.stringify(despues), motivo]);
    }
  } finally {
    await admin.end();
  }
  const h = (extra: object = {}, actor = ana) => correr(actor, f("historial_de_yo"), { area: a.area, ...extra });

  // del más nuevo al más viejo (30 nov, 25 nov, 21 nov, 10 nov, 1 oct), de 2 en 2
  let p = await h({ limite: 2 });
  assert.deepEqual([p.total, p.paginas, p.pagina, p.renglones.map((x: any) => x.id_en_yo)], [5, 3, 1, ["4", "5"]]);
  p = await h({ limite: 2, pagina: 3 });
  assert.deepEqual(p.renglones.map((x: any) => x.id_en_yo), ["1"]);
  assert.deepEqual(await h({ limite: 2, pagina: 4 }).then((x) => x.renglones), []);
  // lo que cambió se ve tal como estaba en «yo»; el registro de Nodo al que corresponde da su nombre
  p = await h({ accion: "archivar" });
  assert.deepEqual(p.renglones.map((x: any) => [x.id_en_yo, x.autor, x.motivo, x.antes, x.despues, x.registro !== null]), [["3", "yo · atajo", "estaba repetido", { monto: 99900 }, null, true]]);
  assert.equal((await h({ tipo: "registro", texto: "gasto" })).renglones[0].etiqueta, "Súper");
  assert.deepEqual((await h({ texto: "guardado" })).renglones.map((x: any) => x.id_en_yo), ["4"]);
  assert.deepEqual((await h({ tipo: "coleccion" })).renglones.map((x: any) => x.id_en_yo), ["1"]);
  assert.equal((await h({ registro: p.renglones[0].registro })).total, 1);
  // los comodines de LIKE se buscan como texto
  assert.equal((await h({ texto: "100%" })).total, 0);
  assert.equal((await h({ texto: "%" })).total, 0);
  assert.deepEqual([p.acciones, p.tipos], [["archivar", "cambiar", "crear"], ["coleccion", "registro"]]);

  // quien solo escribe en el área no lo ve; quien la administra, sí
  await withActor(pool, ana, async (tx) => {
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [casa, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [a.area, casa, beto.userId]);
  });
  await assert.rejects(h({}, beto), falla("sin_permiso"));
  await withActor(pool, ana, (tx) => tx.query("update area_grants set level = 'define' where area_id = $1 and user_id = $2", [a.area, beto.userId]));
  assert.equal((await h({}, beto)).total, 5);

  // ni con una llave que lo puede todo
  const llave = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'todo', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [k, a.area, casa]);
    return { userId: ana.userId, keyId: k as string };
  });
  await assert.rejects(h({}, llave), falla("sin_permiso"));
});

test("un cargo fijo del 31 conserva su día al registrarse mes a mes, y las cuotas caen en el día de pago de la tarjeta", async () => {
  const a = await areaNueva(personal, "Fechas");
  const nomina = await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await a.cuenta({ nombre: "Verde", clase: "credito", moneda: "MXN", dia_corte: 15, dia_pago: 31 });
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "10000.00", fecha: "2026-12-01", motivo: "arranque" });
  const renta = await a.crear("recurrentes", { nombre: "Renta", monto: 100_000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2027-01-31", cuenta: nomina, estado: "activo" });
  let version = renta.record.version as number;
  const fechas: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await correr(ana, f("registrar_recurrente"), { area: a.area, recurrente: renta.recordId, version, motivo: "toca", fecha: "2027-01-31" });
    fechas.push(r.siguiente_fecha);
    version = (await withActor(pool, ana, (tx) => tx.query("select version, data from records where id = $1", [renta.recordId]))).rows[0].version;
  }
  assert.deepEqual(fechas, ["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);

  // una compra del 10 de febrero de 2027 en una tarjeta con corte el 15 y pago el 31: 28 de feb, 31 de mar, 30 de abr
  const compra = await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Verde", monto: "300.00", meses: 3, concepto: "Tele", fecha: "2027-02-10", motivo: "compra" });
  assert.deepEqual(compra.cuotas.map((c: any) => c.fecha), ["2027-02-28", "2027-03-31", "2027-04-30"]);
});

test("ingreso estimado: cada depósito ajusta el monto esperado al promedio de los últimos 4; activo y anual no cambian", async () => {
  const a = await areaNueva(personal);
  const nomina = await a.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  const monto = async (id: string) => (await withActor(pool, ana, (tx) => tx.query("select data from records where id = $1", [id]))).rows[0].data.monto;
  const probar = async (nombre: string, estado: string, frecuencia: string, esperado: (n: number) => number | null) => {
    const s = await a.crear("ingresos_recurrentes", { nombre, clase: "otro", monto: 100_000, moneda: "MXN", frecuencia, siguiente_fecha: "2026-12-01", cuenta: nomina, estado });
    let id = s.recordId;
    let version = s.record.version;
    const cayo = ["1000.00", "1200.00", "1400.00", "1600.00", "2000.00"];
    for (const [n, v] of cayo.entries()) {
      const r = await correr(ana, f("registrar_ingreso"), { area: a.area, ingreso: id, version, monto: v, fecha: `2026-0${n + 1}-01`, motivo: "cobro" });
      version = (await withActor(pool, ana, (tx) => tx.query("select version from records where id = $1", [id]))).rows[0].version;
      const e = esperado(n + 1);
      assert.equal(r.monto_esperado_nuevo, e === null ? undefined : `${e}.00`);
      if (e !== null) assert.equal(await monto(id), e * 100);
    }
  };
  // 1: solo un depósito, sin ajuste; 2: (1000+1200)/2; 3: 1200; 4: 1300; 5: últimos 4 = 1500
  await probar("Propinas", "estimado", "mensual", (n) => [null, 1100, 1200, 1300, 1550][n - 1]!);
  await probar("Fijo", "activo", "mensual", () => null);
  await probar("Anual", "estimado", "anual", () => null);
});
