import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { type ExportacionYo, type FilaYo, planDeImportacion } from "../src/migracion.ts";
import { yo } from "./fixtures/yo.ts";

// La nómina, las inversiones y los cargos fijos de «yo» llegan a las colecciones de ingresos recurrentes, valores y cargos
// fijos, no a colecciones sueltas. Datos inventados sobre la exportación de siempre; dinero en centavos.

const f = (id: string, datos: Record<string, unknown>, archivado = false): FilaYo => ({ id, datos, archivado });
const nomina = [
  f("n1", { concepto: "Sueldo", monto: 2_500_000, cada: "mes", clase: "sueldo", estado: "confirmado", dia_pago: "15", cuenta: "Nómina", bruto: 3_000_000, isr: 400_000, imss: 100_000 }),
  f("n2", { concepto: "ISR", monto: 400_000, cada: "mes", clase: "descuento" }),
  f("n3", { concepto: "Fondo de ahorro", monto: 100_000, cada: "mes", clase: "ahorro" }),
  f("n4", { concepto: "Comedor", monto: 10_000, cada: "dia", clase: "bono" }),
  f("n5", { concepto: "Aguinaldo", monto: 2_500_000, cada: "año", clase: "anual", fecha: "2026-12-20" }),
  f("n6", { concepto: "Vales", monto: 150_000, cada: "mes", clase: "vales" }),
  f("n7", { concepto: "Sueldo anterior", monto: 1_000_000, cada: "mes", clase: "sueldo" }, true),
];
const inversiones = [
  f("i1", { nombre: "Fondo indexado", tipo: "Fondo", aportado: 500_000, valor: 550_000, valor_al: "2026-12-01", moneda: "MXN" }),
  f("i2", { nombre: "AFORE Uno", tipo: "AFORE", valor: 1_200_000, valor_al: "2026-10-30", rendimiento: 5.1, aporte: 50_000, cada: "mes" }),
  f("i3", { nombre: "Cripto", tipo: "cripto", aportado: 100_000 }),
];
const aporte = f("m19", { concepto: "Aportación al AFORE", fecha: "2026-12-08", monto: 10_000, moneda: "MXN", sentido: "salida", categoria: "traspaso", cuenta: "Nómina", traspaso: true, destino: "AFORE Uno" });
const recurrentes = [
  ...yo.colecciones.recurrentes!,
  f("r2", { nombre: "Renta del depa", monto: 800_000, moneda: "MXN", frecuencia: "mensual", dia: 5, siguiente_fecha: "2026-12-05", cuenta: "Nómina", tipo: "ingreso", estado: "activa" }),
  f("r3", { nombre: "Ahorro programado", monto: 50_000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-30", cuenta: "Nómina", tipo: "traspaso", destino: "Ahorro", estado: "activa" }),
];
const exportacion: ExportacionYo = { ...yo, colecciones: { ...yo.colecciones, nomina, inversiones, recurrentes, movimientos: [...yo.colecciones.movimientos!, aporte] } };

test("la nómina da un ingreso recurrente por lo que cae en cada pago; el aguinaldo, uno anual; lo demás se explica", () => {
  const plan = planDeImportacion(exportacion);
  const i = (ref: string) => plan.ingresos.find((x) => x.ref === ref)!;
  // sueldo 25,000.00 − ISR 4,000.00 − ahorro 1,000.00 + comedor 100.00 × 26 días = 22,600.00 por mes
  assert.deepEqual(i("n1").datos, { nombre: "Sueldo", clase: "sueldo", monto: 2_260_000, moneda: "MXN", frecuencia: "mensual", dia: 15, siguiente_fecha: "2026-12-15", estado: "activo", bruto: 3_000_000, retencion: 400_000, imss: 100_000 });
  assert.deepEqual([i("n1").cuenta, i("n1").categoria], ["c1", "categoria:sueldo"]);
  // lo estimado (sin confirmar) se ve pero no entra a las proyecciones
  assert.deepEqual(i("n5").datos, { nombre: "Aguinaldo", clase: "aguinaldo", monto: 2_500_000, moneda: "MXN", frecuencia: "anual", siguiente_fecha: "2026-12-20", estado: "estimado" });
  // los cargos fijos de ingreso van aquí; los que son traspasos, no
  assert.deepEqual(i("r2").datos, { nombre: "Renta del depa", clase: "otro", monto: 800_000, moneda: "MXN", frecuencia: "mensual", dia: 5, siguiente_fecha: "2026-12-05", estado: "activo" });
  assert.deepEqual(plan.ingresos.map((x) => x.ref), ["r2", "n1", "n5"]);
  assert.deepEqual(plan.recurrentes.map((x) => x.ref), ["r1"]);
  const avisos = plan.reporte.advertencias.join("\n");
  assert.match(avisos, /el concepto de nómina n6 es de clase «vales»/);
  assert.match(avisos, /el cargo fijo r3 es un traspaso de «yo»/);
  assert.doesNotMatch(avisos, /n[1-5]\b|n7/);
});

test("el neto del recibo manda sobre el cálculo; un sueldo quincenal y uno semanal", () => {
  const con = (sueldo: FilaYo) => planDeImportacion({ ...yo, colecciones: { ...yo.colecciones, nomina: [sueldo, f("d", { concepto: "ISR", monto: 100_000, cada: "mes", clase: "descuento" })] } });
  assert.equal(con(f("s", { concepto: "Sueldo", monto: 2_500_000, cada: "mes", clase: "sueldo", neto_esperado: 2_400_000, dia_pago: "30" })).ingresos[0]!.datos.monto, 2_400_000);
  // 10,000.00 por quincena y 1,000.00 de descuento al mes (500.00 por quincena): 9,500.00 por pago, el 15 y el último día
  const q = con(f("s", { concepto: "Sueldo", monto: 1_000_000, cada: "quincena", clase: "sueldo", dia_pago: "15 y 30" }));
  assert.deepEqual([q.ingresos[0]!.datos.monto, q.ingresos[0]!.datos.frecuencia, q.ingresos[0]!.datos.siguiente_fecha], [950_000, "quincenal", "2026-12-15"]);
  // por semana no se sabe qué día cae: queda con la fecha de la exportación y lo dice
  const s = con(f("s", { concepto: "Sueldo", monto: 500_000, cada: "semana", clase: "sueldo" }));
  assert.deepEqual([s.ingresos[0]!.datos.frecuencia, s.ingresos[0]!.datos.siguiente_fecha], ["semanal", "2026-12-13"]);
  assert.match(s.reporte.advertencias.join("\n"), /el sueldo s no dice qué día se paga/);
  // lo que empieza después de la exportación todavía no cuenta
  assert.equal(planDeImportacion({ ...yo, colecciones: { ...yo.colecciones, nomina: [f("s", { concepto: "Sueldo", monto: 500_000, cada: "mes", clase: "sueldo", desde: "2027-01-01" })] } }).ingresos.length, 0);
});

test("cada inversión es una cuenta con lo aportado y su valor anotado; AFORE y PPR son de retiro; el aporte al AFORE es un traspaso", () => {
  const plan = planDeImportacion(exportacion);
  const c = (ref: string) => plan.cuentas.find((x) => x.ref === ref)!;
  assert.deepEqual(["i1", "i2", "i3"].map((r) => [c(r).clase, c(r).esperado]), [["inversion", 500_000], ["retiro", 1_200_000], ["inversion", 100_000]]);
  assert.deepEqual(c("i2").datos, { nombre: "AFORE Uno", clase: "retiro", moneda: "MXN", rendimiento: 5.1, nota: "En «yo»: AFORE" });
  assert.deepEqual(plan.valuaciones.map((v) => [v.ref, v.cuenta, v.fecha, v.valor]), [["valor:i1", "i1", "2026-12-01", 550_000], ["valor:i2", "i2", "2026-10-30", 1_200_000]]);
  // «yo» no decía cuánto se aportó al AFORE: se toma su valor, para no inventar una ganancia
  assert.match(plan.reporte.advertencias.join("\n"), /la inversión i2 no dice cuánto se aportó/);
  assert.match(plan.reporte.advertencias.join("\n"), /la inversión i2 tiene una aportación automática/);
  // la aportación es un traspaso de dos lados hacia la cuenta del AFORE; su apertura absorbe el resto: 12,000.00 − 100.00
  assert.deepEqual(plan.movimientos.filter((m) => m.operacion === "m19").map((m) => [m.cuenta, m.importe, m.clase]), [["c1", -10_000, "traspaso"], ["i2", 10_000, "traspaso"]]);
  assert.deepEqual(plan.reporte.aperturas.find((a) => a.cuenta === "AFORE Uno"), { cuenta: "AFORE Uno", saldo_en_yo: 1_200_000, suma_de_movimientos: 10_000, apertura: 1_190_000 });
});

test("de dónde se paga cada tarjeta o préstamo: la cuenta de su último pago", () => {
  const plan = planDeImportacion(yo);
  const paga = (ref: string) => plan.cuentas.find((c) => c.ref === ref)!.paga_con;
  assert.deepEqual([paga("t1"), paga("t2"), paga("d2"), paga("c1")], ["c1", "c1", null, null]);
});

// ---------------------------------------------------------------- con base

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let area = "";
let lote = "";
const correr = (id: string, entrada: unknown) => runAction(pool, registro, ana, id, entrada) as Promise<any>;
const vivos = async () => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from records where area_id = $1 and not archived", [area]))).rows[0].n);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  area = (await correr("finanzas.crear_finanzas", { espacio: ws, motivo: "área para importar" })).area;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la importación cuadra, los ingresos y las inversiones se leen por sus funciones, una segunda corrida no crea nada y el lote lo deshace", async () => {
  const r = await correr("finanzas.importar_de_yo", { area, exportacion, motivo: "importado de «yo»" });
  lote = r.lote;
  assert.equal(r.ok, true, JSON.stringify(r.verificacion.filter((v: any) => !v.ok)));
  assert.match(r.verificacion[1].detalle, /ingresos_recurrentes 3\+0/);
  assert.match(r.verificacion[1].detalle, /valuaciones 2\+0/);

  const ing = await correr("finanzas.ingresos", { area, hoy: "2026-12-13", desde_mes: "2026-12", meses: 2 });
  assert.deepEqual(ing.ingresos.map((i: any) => [i.nombre, i.monto, i.estado, i.cuenta]), [["Renta del depa", "8000.00", "activo", "Nómina"], ["Sueldo", "22600.00", "activo", "Nómina"], ["Aguinaldo", "25000.00", "estimado", null]]);
  // diciembre: la renta (el 5, aún sin registrar) 8,000.00 y el sueldo (el 15) 22,600.00; el aguinaldo estimado no cuenta
  assert.deepEqual(ing.periodos.map((p: any) => [p.mes, p.pendiente]), [["2026-12", "30600.00"], ["2027-01", "30600.00"]]);

  const inv = await correr("finanzas.inversiones", { area, hoy: "2026-12-13" });
  assert.deepEqual(inv.posiciones.map((p: any) => [p.nombre, p.clase, p.aportado, p.valor, p.rendimiento, p.rendimiento_pct]), [
    ["AFORE Uno", "retiro", "12000.00", "12000.00", "0.00", 0],
    ["Fondo indexado", "inversion", "5000.00", "5500.00", "500.00", 10],
    ["Cripto", "inversion", "1000.00", null, null, null],
  ]);

  const d = await correr("finanzas.deudas", { area, hoy: "2026-12-13" });
  const auto = d.deudas.find((x: any) => x.nombre === "Préstamo auto");
  assert.deepEqual([auto.debe, auto.pago_mensual, auto.tasa, auto.liquidacion.sin_fin], ["12000.00", "800.00", 12.5, false]);
  // Azul y Verde se pagan desde Nómina, como en su historial
  const p = await correr("finanzas.proyecciones", { area, hoy: "2026-12-13", meses: 1 });
  assert.equal(p.eventos.some((e: any) => e.deuda === "Azul" && e.cuenta === "Nómina"), true);

  const otra = await correr("finanzas.importar_de_yo", { area, exportacion, motivo: "otra vez" });
  assert.equal(otra.creados, 0);
  assert.deepEqual(otra.cambiados, []);
  assert.equal(otra.ok, true);
});

test("deshacer el lote archiva lo importado, con los ingresos y los valores", async () => {
  const antes = await vivos();
  assert.ok(antes > 50);
  await withActor(pool, ana, (tx) => undoBatch(tx, lote, "importación equivocada"));
  assert.equal(await vivos(), 0);
});

test("un área anterior a estas colecciones no recibe una nómina hasta que se actualice", async () => {
  const ws = await withActor(pool, ana, async (tx) => (await tx.query("select id from workspaces limit 1")).rows[0].id as string);
  const a = (await correr("finanzas.crear_finanzas", { espacio: ws, nombre: "Vieja", motivo: "x" })).area;
  const admin = await base.admin();
  try {
    await admin.query("delete from collections where area_id = $1 and key in ('ingresos_recurrentes', 'valuaciones')", [a]);
  } finally {
    await admin.end();
  }
  await assert.rejects(correr("finanzas.importar_de_yo", { area: a, exportacion, motivo: "m", prueba: true }), /actualizar_area/);
});
