import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { puedesGastar } from "../src/puedes-gastar.ts";
import { calcularResumen, enPesos } from "../src/resumen.ts";

const HOY = "2026-12-10";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string, extra: object = {}, moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null, ...extra } as never);
const mov = (id: string, c: string, fecha: string, importe: number, clase: Movimiento["clase"], moneda = "MXN") => reg(id, { cuenta: c, fecha, importe, moneda, clase, concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
const cargo = (id: string, nombre: string, fecha: string, monto: number) => reg(id, { nombre, monto, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: fecha, cuenta: "C", categoria: null, estado: "activo" });
const nomina = (fecha: string) => reg("n", { nombre: "Nómina", clase: null, monto: 2_000_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: fecha, cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);

function datos(parte: Partial<Datos> = {}): Datos {
  return { area: "a", colecciones: {}, cuentas: [cuenta("C", "corriente")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial")], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte };
}
const puedes = (d: Datos) => puedesGastar(d, HOY)!;

test("normal: 10,000 menos la renta del 12, hasta la nómina del 15 (5 días)", () => {
  const r = puedes(datos({ recurrentes: [cargo("r", "Renta", "2026-12-12", 300_000), cargo("g", "Gym", "2026-12-20", 100_000)], ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.equal(r.disponible, 1_000_000);
  assert.deepEqual(r.restas.map((x) => [x.concepto, x.monto]), [["Renta", 300_000]]); // el gym es después de la nómina
  assert.equal(r.puedes, 700_000);
  assert.equal(r.dias, 5);
  assert.equal(r.por_dia, 140_000);
  assert.deepEqual(r.proximo_ingreso, { concepto: "Nómina", fecha: "2026-12-15" });
});

test("sin próximo ingreso: hasta fin de mes (22 días contando hoy), sin inventar una fecha", () => {
  const r = puedes(datos({ recurrentes: [cargo("r", "Renta", "2026-12-12", 300_000), cargo("g", "Gym", "2026-12-20", 100_000), cargo("e", "Enero", "2027-01-02", 50_000)] }));
  assert.equal(r.proximo_ingreso, null);
  assert.equal(r.hasta, "2026-12-31");
  assert.equal(r.puedes, 1_000_000 - 300_000 - 100_000);
  assert.equal(r.dias, 22);
  assert.equal(r.por_dia, Math.floor(600_000 / 22));
});

test("negativo: dice cuánto faltaría y no da cifra por día", () => {
  const r = puedes(datos({ recurrentes: [cargo("r", "Renta", "2026-12-12", 1_500_000)], ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.equal(r.puedes, -500_000);
  assert.equal(r.faltarian, 500_000);
  assert.equal(r.por_dia, null);
});

test("lo que vence el mismo día del ingreso se resta; un día después, no", () => {
  const mismo = puedes(datos({ recurrentes: [cargo("r", "Renta", "2026-12-15", 300_000)], ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.equal(mismo.puedes, 700_000);
  const despues = puedes(datos({ recurrentes: [cargo("r", "Renta", "2026-12-16", 300_000)], ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.equal(despues.puedes, 1_000_000);
});

test("compra a meses dentro de la tarjeta: se paga la cuota del estado, no el total ni la cuota dos veces", () => {
  // 12,000 a 6 meses de 2,000: la tarjeta debe 12,000 completos, pero solo la cuota del 25 de diciembre vence en el próximo pago
  const tarjeta = cuenta("T", "credito", { dia_corte: 5, dia_pago: 25 });
  const base = {
    cuentas: [cuenta("C", "corriente"), tarjeta],
    movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "T", "2026-11-25", -1_200_000, "compra_meses")],
    cuotas: Array.from({ length: 6 }, (_, k) => reg(`q${k}`, { cuenta: "T", fecha: k === 0 ? "2026-12-25" : `2027-0${k}-25`, monto: 200_000, moneda: "MXN", numero: k + 1, operacion: null, concepto: "Compra" })),
  };
  const finDeMes = puedes(datos(base));
  assert.deepEqual(finDeMes.restas.map((x) => [x.tipo, x.fecha, x.monto]), [["pago", "2026-12-25", 200_000]]);
  assert.equal(finDeMes.puedes, 800_000);
  // con la nómina hasta el 1 de febrero entra también la cuota del 25 de enero, cada una en su fecha
  const febrero = puedes(datos({ ...base, ingresos_recurrentes: [nomina("2027-02-01")] }));
  assert.deepEqual(febrero.restas.map((x) => x.monto), [200_000, 200_000]);
  assert.equal(febrero.puedes, 600_000);
});

test("meta apartada: se resta si su cuenta es disponible; si está en una inversión o no tiene cuenta, no", () => {
  const meta = (cuentaDe: string | null) => ({ metas: [reg("m", { nombre: "Viaje", objetivo: 500_000, moneda: "MXN", limite: null, cuenta: cuentaDe })], aportes: [reg("ap", { meta: "m", fecha: "2026-11-02", monto: 100_000, moneda: "MXN" })] });
  const dentro = puedes(datos({ ...meta("C"), ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.deepEqual(dentro.restas.map((x) => [x.tipo, x.fecha, x.monto]), [["meta", null, 100_000]]);
  assert.equal(dentro.puedes, 900_000);
  const fuera = puedes(datos({ cuentas: [cuenta("C", "corriente"), cuenta("I", "inversion")], ...meta("I") }));
  assert.equal(fuera.restas.length, 0);
  assert.equal(fuera.puedes, 1_000_000);
  assert.equal(puedes(datos(meta(null))).puedes, 1_000_000);
});

test("meta ya cumplida (guardado igual o mayor al objetivo): sigue apartada y se resta", () => {
  const meta = (objetivo: number) => ({ metas: [reg("m", { nombre: "Viaje", objetivo, moneda: "MXN", limite: null, cuenta: "C" })], aportes: [reg("ap", { meta: "m", fecha: "2026-11-02", monto: 100_000, moneda: "MXN" })] });
  assert.equal(puedes(datos(meta(100_000))).puedes, 900_000);
  assert.equal(puedes(datos(meta(100_001))).puedes, 900_000);
});

test("el ahorro se dice aparte y no entra en lo que puedes gastar", () => {
  const r = puedes(datos({ cuentas: [cuenta("C", "corriente"), cuenta("E", "efectivo"), cuenta("A", "ahorro")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "E", "2026-12-01", 50_000, "saldo_inicial"), mov("3", "A", "2026-12-01", 4_000_000, "saldo_inicial")], ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.deepEqual([r.disponible, r.ahorro, r.puedes, r.por_dia], [1_050_000, 4_000_000, 1_050_000, 210_000]);
});

test("vencimiento atrasado (fecha anterior a hoy, sin pagar): se resta como de hoy", () => {
  const r = puedes(datos({ recurrentes: [cargo("r", "Renta", "2026-12-07", 300_000)], ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.deepEqual(r.restas.map((x) => [x.concepto, x.fecha, x.monto]), [["Renta", HOY, 300_000]]);
  assert.equal(r.puedes, 700_000);
});

test("dólares: no entran al disponible y se avisa", () => {
  const r = puedes(datos({ cuentas: [cuenta("C", "corriente"), cuenta("D", "corriente", {}, "USD")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "D", "2026-12-01", 900_000, "saldo_inicial", "USD")] }));
  assert.equal(r.disponible, 1_000_000);
  assert.equal(r.sin_contar_otras_monedas, true);
  assert.equal(puedes(datos()).sin_contar_otras_monedas, false);
});

test("el resumen lo expone, en pesos", () => {
  const d = datos({ recurrentes: [cargo("r", "Renta", "2026-12-12", 300_000)], ingresos_recurrentes: [nomina("2026-12-15")] });
  const r = enPesos(calcularResumen(d, HOY)) as { puedes_gastar: { puedes: string; ahorro: string; por_dia: string; restas: { monto: string }[] } };
  assert.equal(r.puedes_gastar.puedes, "7000.00");
  assert.equal(r.puedes_gastar.por_dia, "1400.00");
  assert.equal(r.puedes_gastar.ahorro, "0.00");
  assert.equal(r.puedes_gastar.restas[0]!.monto, "3000.00");
});

test("el siguiente pago de la tarjeta se aparta aunque caiga después del ingreso; si no alcanza, queda cero y dice cuánto falta juntar", () => {
  const con = (debe: number, diaPago: number, ingreso = "2026-12-15") =>
    puedes(datos({ cuentas: [cuenta("C", "corriente"), cuenta("T", "credito", { dia_corte: 5, dia_pago: diaPago })], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "T", "2026-11-25", -debe, "gasto")], ingresos_recurrentes: [nomina(ingreso)] }));
  const alcanza = con(600_000, 25);
  assert.deepEqual(alcanza.restas.map((x) => [x.tipo, x.fecha, x.monto]), [["tarjeta", "2026-12-25", 600_000]]);
  assert.deepEqual([alcanza.puedes, alcanza.por_dia, alcanza.faltarian, alcanza.por_juntar], [400_000, 80_000, 0, 0]);
  const noAlcanza = con(1_300_000, 25);
  assert.deepEqual([noAlcanza.puedes, noAlcanza.por_dia, noAlcanza.faltarian, noAlcanza.por_juntar], [0, null, 0, 300_000]);
  // si vence antes del ingreso es un pago más, y no se cuenta dos veces
  const antes = con(600_000, 14);
  assert.deepEqual(antes.restas.map((x) => [x.tipo, x.monto]), [["pago", 600_000]]);
  assert.equal(antes.puedes, 400_000);
});

const elegir = (gasto: string | null, extra: object = {}) => ({ colecciones: { plan: "p" }, plan: [reg("plan", { gasto, pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: null, pago_extra: null, ...extra })] });
const ingresoRec = (fecha: string, monto: number, id = "n") => reg(id, { nombre: "Nómina", clase: null, monto, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: fecha, cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
const cat = (id: string, tope: number | null) => reg(id, { nombre: id, clave: null, tipo: "gasto", tope_mensual: tope, oculta: null } as never);

/** 20,000 ya cobrados el 5 y 15,000 por llegar el 20. Gasto 4,000. Renta 3,000 el 12. */
function mesConPlan(gasto: string | null, extra: object = {}, gastado = 400_000) {
  return datos({
    movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 2_000_000, "ingreso"), mov("3", "C", "2026-12-06", -gastado, "gasto")],
    recurrentes: [
      cargo("r", "Renta", "2026-12-12", 300_000),
      reg("p", { nombre: "Pausado", monto: 999_000, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2026-12-12", cuenta: "C", categoria: null, estado: "pausado" }),
      reg("u", { nombre: "Dólares", monto: 70_000, moneda: "USD", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2026-12-12", cuenta: "C", categoria: null, estado: "activo" }),
      cargo("e", "Enero", "2027-01-02", 80_000),
    ],
    ingresos_recurrentes: [ingresoRec("2026-12-20", 1_500_000)],
    ...elegir(gasto, extra),
  });
}

test("50/30/20: recibido y esperado, gasto y cargo pendiente; se reparte hasta la víspera del ingreso", () => {
  // base 35,000. Ahorro y deudas 20 % = 7,000. Queda 35,000 − 7,000 − 4,000 − 3,000 = 21,000.
  // Del 10 al 20 hay 10 días; al 31, 22 contando hoy. floor(2,100,000 / 22) × 10 = 954,540. Al día, 95,454.
  const c = puedes(mesConPlan("50_30_20")).conviene!;
  assert.equal(c.plan, "50_30_20");
  assert.equal(c.hasta, "2026-12-20");
  assert.equal(c.dias, 10);
  assert.equal(c.dias_mes, 22);
  assert.equal(c.base, 3_500_000);
  assert.equal(c.apartar, 700_000);
  assert.equal(c.gasto, 400_000);
  assert.equal(c.cargos, 300_000);
  assert.equal(c.queda, 2_100_000);
  assert.equal(c.monto, 954_540);
  assert.equal(c.por_dia, 95_454);
  assert.equal(c.limitado, false);
  assert.deepEqual(c.ahorro, { meta: 700_000, llevas: 0, falta: 700_000 });
  // la renta atrasada (el 7) también cuenta; un pago de tarjeta no es cargo fijo
  const atrasada = datos({ ...mesConPlan("50_30_20"), recurrentes: [cargo("r", "Renta", "2026-12-07", 300_000)] });
  assert.equal(puedes(atrasada).conviene!.cargos, 300_000);
});

test("70/20/10: apartar suma las metas de ahorro y de deudas", () => {
  // 10,000 de ingreso, sin gasto ni cargos. 20 % + 10 % = 3,000. Queda 7,000 para el mes entero (22 días).
  const d = datos({ movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 1_000_000, "ingreso")], ...elegir("70_20_10") });
  const c = puedes(d).conviene!;
  assert.equal(c.apartar, 300_000);
  assert.equal(c.queda, 700_000);
  assert.equal(c.dias, 22);
  assert.equal(c.monto, 700_000);
  assert.equal(c.por_dia, 31_818);
});

test("ya pasado del plan: queda negativo y no conviene gastar nada", () => {
  // 35,000 − 7,000 − 30,000 − 3,000 = −5,000. El monto del plan ya es 0, así que el efectivo no lo recorta.
  const c = puedes(mesConPlan("50_30_20", {}, 3_000_000)).conviene!;
  assert.equal(c.queda, -500_000);
  assert.equal(c.monto, 0);
  assert.equal(c.por_dia, 0);
  assert.equal(c.limitado, false);
});

test("limitado por el efectivo: el plan da más de lo que hay libre", () => {
  // Recibido 5,000 y 20,000 el 20: base 25,000, apartar 5,000, queda 20,000.
  // floor(2,000,000 / 22) × 10 = 909,090. En la cuenta solo quedan 6,000 (1,000 de arranque + 5,000).
  const d = datos({
    movimientos: [mov("1", "C", "2026-12-01", 100_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 500_000, "ingreso")],
    ingresos_recurrentes: [ingresoRec("2026-12-20", 2_000_000)],
    ...elegir("50_30_20"),
  });
  const c = puedes(d).conviene!;
  assert.equal(c.queda, 2_000_000);
  assert.equal(c.monto, 600_000);
  assert.equal(c.por_dia, 60_000);
  assert.equal(c.limitado, true);
});

test("el ingreso es el mes que viene: se cubre hasta fin de mes, el mes entero", () => {
  // 20,000 ya cobrados; la nómina cae el 15 de enero y no entra a la base. Apartar 4,000, gasto 2,000, cargo 1,000.
  // Queda 13,000. Hasta el 31 hay 22 días, los mismos que el mes: el monto es el queda completo.
  const d = datos({
    movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 2_000_000, "ingreso"), mov("3", "C", "2026-12-06", -200_000, "gasto")],
    recurrentes: [cargo("r", "Renta", "2026-12-12", 100_000)],
    ingresos_recurrentes: [nomina("2027-01-15")],
    ...elegir("50_30_20"),
  });
  const c = puedes(d).conviene!;
  assert.equal(c.base, 2_000_000);
  assert.equal(c.apartar, 400_000);
  assert.equal(c.hasta, "2026-12-31");
  assert.equal(c.dias, 22);
  assert.equal(c.dias_mes, 22);
  assert.equal(c.queda, 1_300_000);
  assert.equal(c.monto, 1_300_000);
  assert.equal(c.por_dia, 59_090);
  assert.equal(c.limitado, false);
});

test("sin plan elegido no hay cifra de conviene", () => {
  assert.equal(puedes(datos()).conviene, null);
  assert.equal(puedes(mesConPlan(null)).conviene, null);
});

test("págate primero: la base es solo lo recibido y, sin un peso cobrado, no hay cifra", () => {
  // Cobrado 10,000 y 5,000; el 10 % son 1,000 y 500. Los 20,000 del 20 no entran a la base.
  // Queda 15,000 − 1,500 − 2,000 − 1,000 = 10,500. floor(1,050,000 / 22) × 10 = 477,270.
  const d = datos({
    movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "C", "2026-12-01", 1_000_000, "ingreso"), mov("3", "C", "2026-12-08", 500_000, "ingreso"), mov("4", "C", "2026-12-06", -200_000, "gasto")],
    recurrentes: [cargo("r", "Renta", "2026-12-12", 100_000)],
    ingresos_recurrentes: [ingresoRec("2026-12-20", 2_000_000)],
    ...elegir("paga_primero", { apartar_pct: 10 }),
  });
  const c = puedes(d).conviene!;
  assert.equal(c.plan, "paga_primero");
  assert.equal(c.base, 1_500_000);
  assert.equal(c.apartar, 150_000);
  assert.equal(c.queda, 1_050_000);
  assert.equal(c.monto, 477_270);
  assert.equal(c.por_dia, 47_727);
  assert.deepEqual(c.ahorro, { meta: 150_000, llevas: 0, falta: 150_000 });
  const sinCobro = datos({ ingresos_recurrentes: [ingresoRec("2026-12-20", 2_000_000)], ...elegir("paga_primero", { apartar_pct: 10 }) });
  assert.equal(puedes(sinCobro).conviene, null);
});

test("base cero: queda lo menor entre lo no apartado y los topes; sin ingreso o sin topes, null", () => {
  // Base 20,000, ahorro previsto 5,000, topes 8,000. min(15,000, 8,000) − 2,000 − 1,000 = 5,000.
  const conTope = (movimientos: Datos["movimientos"]) => datos({ movimientos, categorias: [cat("Comida", 800_000)], recurrentes: [cargo("r", "Renta", "2026-12-12", 100_000)], ...elegir("base_cero", { apartar_monto: 500_000 }) });
  const c = puedes(conTope([mov("1", "C", "2026-12-01", 5_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 2_000_000, "ingreso"), mov("3", "C", "2026-12-06", -200_000, "gasto")])).conviene!;
  assert.equal(c.plan, "base_cero");
  assert.equal(c.base, 2_000_000);
  assert.equal(c.apartar, 500_000);
  assert.equal(c.queda, 500_000);
  assert.equal(c.dias, 22);
  assert.equal(c.monto, 500_000);
  assert.deepEqual(c.ahorro, { meta: 500_000, llevas: 0, falta: 500_000 });
  // topes de 18,000, por encima de los 15,000 que quedan tras apartar: manda el ingreso
  const holgado = datos({ movimientos: [mov("1", "C", "2026-12-01", 5_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 2_000_000, "ingreso"), mov("3", "C", "2026-12-06", -200_000, "gasto")], categorias: [cat("Comida", 1_800_000)], recurrentes: [cargo("r", "Renta", "2026-12-12", 100_000)], ...elegir("base_cero", { apartar_monto: 500_000 }) });
  assert.equal(puedes(holgado).conviene!.queda, 1_200_000);
  assert.equal(puedes(datos({ categorias: [cat("Comida", 800_000)], ...elegir("base_cero", { apartar_monto: 500_000 }) })).conviene, null);
  assert.equal(puedes(datos({ movimientos: [mov("1", "C", "2026-12-01", 2_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 2_000_000, "ingreso")], ...elegir("base_cero", { apartar_monto: 500_000 }) })).conviene, null);
});

test("sobres: se aparta lo que el ingreso rebasa los topes y se gasta dentro de ellos", () => {
  // 20,000 cobrados y 20,000 el día 20: base 40,000. Topes 12,000, así que se apartan 28,000.
  // Queda 12,000 − 3,000 − 1,000 = 8,000. Hasta el 20: floor(800,000 / 22) × 10 = 363,630.
  const d = datos({
    movimientos: [mov("1", "C", "2026-12-01", 5_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 2_000_000, "ingreso"), mov("3", "C", "2026-12-06", -300_000, "gasto")],
    categorias: [cat("Comida", 1_200_000)],
    recurrentes: [cargo("r", "Renta", "2026-12-12", 100_000)],
    ingresos_recurrentes: [nomina("2026-12-20")],
    ...elegir("sobres"),
  });
  const c = puedes(d).conviene!;
  assert.equal(c.plan, "sobres");
  assert.equal(c.base, 4_000_000);
  assert.equal(c.apartar, 2_800_000);
  assert.equal(c.queda, 800_000);
  assert.equal(c.dias, 10);
  assert.equal(c.monto, 363_630);
  assert.equal(c.por_dia, 36_363);
  // el ingreso no llega a los topes: no se aparta nada y el queda sigue siendo los topes
  const corto = datos({ movimientos: [mov("1", "C", "2026-12-01", 5_000_000, "saldo_inicial"), mov("2", "C", "2026-12-05", 1_000_000, "ingreso")], categorias: [cat("Comida", 1_200_000)], ...elegir("sobres") });
  const s = puedes(corto).conviene!;
  assert.equal(s.apartar, 0);
  assert.equal(s.queda, 1_200_000);
  assert.equal(puedes(datos({ movimientos: [mov("1", "C", "2026-12-05", 2_000_000, "ingreso")], ...elegir("sobres") })).conviene, null);
});

test("próximo pago: el de tarjeta más cercano después del horizonte y dentro de 30 días", () => {
  const tarjeta = (id: string) => cuenta(id, "credito", { dia_corte: 5, dia_pago: 25 });
  // 12,000 a 6 de 2,000 y 3,000 a 6 de 500. El 25 de diciembre se pagan 2,500; lo demás cae en 2027, fuera de los 30 días.
  const cuotasDe = (cuentaId: string, monto: number) => Array.from({ length: 6 }, (_, k) => reg(`${cuentaId}${k}`, { cuenta: cuentaId, fecha: k === 0 ? "2026-12-25" : `2027-0${k}-25`, monto, moneda: "MXN", numero: k + 1, operacion: null, concepto: "Compra" }));
  const comun = {
    cuentas: [cuenta("C", "corriente"), tarjeta("T"), tarjeta("U")],
    movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "T", "2026-11-25", -1_200_000, "compra_meses"), mov("3", "U", "2026-11-25", -300_000, "compra_meses")],
    cuotas: [...cuotasDe("T", 200_000), ...cuotasDe("U", 50_000)],
  };
  // sin ingreso el horizonte es el 31: el 25 cae dentro y no se cuenta como próximo
  assert.equal(puedes(datos(comun)).proximo_pago, null);
  // la nómina del 15 lo deja fuera de lo comprometido; el 9 de enero es el día 30
  const r = puedes(datos({ ...comun, ingresos_recurrentes: [nomina("2026-12-15")] }));
  assert.deepEqual(r.proximo_pago, { fecha: "2026-12-25", monto: 250_000, conceptos: ["Pago de T", "Pago de U"] });
  const visto = enPesos(calcularResumen(datos({ ...comun, ingresos_recurrentes: [nomina("2026-12-15")] }), HOY)) as { puedes_gastar: { proximo_pago: { monto: string; fecha: string } } };
  assert.equal(visto.puedes_gastar.proximo_pago.monto, "2500.00");
  assert.equal(visto.puedes_gastar.proximo_pago.fecha, "2026-12-25");
});

test("en pesos: los montos nuevos pasan a pesos y los días se quedan en números", () => {
  const r = enPesos(calcularResumen(mesConPlan("50_30_20"), HOY)) as { puedes_gastar: { conviene: { base: string; apartar: string; gasto: string; cargos: string; queda: string; monto: string; por_dia: string; dias: number; dias_mes: number; ahorro: { meta: string; llevas: string; falta: string } } } };
  const c = r.puedes_gastar.conviene;
  assert.deepEqual([c.base, c.apartar, c.gasto, c.cargos, c.queda, c.monto, c.por_dia], ["35000.00", "7000.00", "4000.00", "3000.00", "21000.00", "9545.40", "954.54"]);
  assert.deepEqual([c.ahorro.meta, c.ahorro.llevas, c.ahorro.falta], ["7000.00", "0.00", "7000.00"]);
  assert.equal(c.dias, 10);
  assert.equal(c.dias_mes, 22);
});

test("con una tarjeta por pagar: lo que se aparta para ella recorta lo que conviene gastar", () => {
  // Nómina de 20,000 el 15, sin gasto ni cargos: queda 20,000 − 4,000 = 16,000 y el plan permite floor(1,600,000 / 22) × 5 = 363,635.
  // En la cuenta hay 10,000 y la tarjeta debe 6,000 el 25 (después del ingreso, pero ya apartados): libres 4,000, más que 3,636.35.
  const d = datos({
    cuentas: [cuenta("C", "corriente"), cuenta("T", "credito", { dia_corte: 5, dia_pago: 25 })],
    movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "T", "2026-11-25", -600_000, "gasto")],
    ingresos_recurrentes: [nomina("2026-12-15")],
    ...elegir("50_30_20"),
  });
  const r = puedes(d);
  assert.equal(r.puedes, 400_000);
  assert.equal(r.conviene!.queda, 1_600_000);
  assert.equal(r.conviene!.monto, 363_635);
  assert.equal(r.conviene!.limitado, false);
  // con 2,000 menos en la cuenta quedan 2,000 libres y el plan se topa en lo que hay: 200,000
  const justo = puedes(datos({ ...d, movimientos: [mov("1", "C", "2026-12-01", 800_000, "saldo_inicial"), mov("2", "T", "2026-11-25", -600_000, "gasto")] }));
  assert.equal(justo.puedes, 200_000);
  assert.equal(justo.conviene!.monto, 200_000);
  assert.equal(justo.conviene!.limitado, true);
  assert.equal(justo.conviene!.por_dia, 40_000);
});

test("sueldo semanal y tarjeta a fin de mes: queda 2,800; hasta el 24 de diciembre, 763.62 y 254.54 al día", () => {
  // Esperado: 10,000 recibidos + 2 sueldos de 4,000 = 18,000. Apartar 20 % = 3,600. Gastado 10,000. Cargos 1,500 + 100 = 1,600.
  // Queda 18,000 − 3,600 − 10,000 − 1,600 = 2,800. Del 21 al 31 son 11 días; hasta la víspera del 24, 3.
  // floor(280,000 / 11) = 25,454 centavos al día × 3 = 76,362. En la cuenta: 15,000 − 12,000 de la tarjeta (5 de enero) = 3,000, más que 763.62.
  const hoy = "2026-12-21";
  const sueldo = (id: string, fecha: string) => reg(id, { nombre: "Sueldo", clase: null, monto: 400_000, moneda: "MXN", frecuencia: "semanal" as const, dia: null, siguiente_fecha: fecha, cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
  const d = datos({
    cuentas: [cuenta("C", "corriente"), cuenta("T", "credito", { dia_corte: 15, dia_pago: 5 })],
    movimientos: [
      mov("1", "C", "2026-12-01", 1_500_000, "saldo_inicial"),
      mov("2", "C", "2026-12-03", 1_000_000, "ingreso"),
      mov("3", "C", "2026-12-05", -1_000_000, "gasto"),
      mov("4", "T", "2026-12-01", -1_200_000, "saldo_inicial"),
    ],
    recurrentes: [cargo("a", "Renta", "2026-12-28", 150_000), cargo("b", "Servicio", "2026-12-26", 10_000)],
    ingresos_recurrentes: [sueldo("s", "2026-12-24")],
    ...elegir("50_30_20"),
  });
  const r = puedesGastar(d, hoy)!;
  const c = r.conviene!;
  assert.equal(r.disponible, 1_500_000);
  assert.deepEqual([c.base, c.apartar, c.gasto, c.cargos, c.queda], [1_800_000, 360_000, 1_000_000, 160_000, 280_000]);
  assert.deepEqual([c.dias, c.dias_mes, c.hasta], [3, 11, "2026-12-24"]);
  assert.deepEqual([c.monto, c.por_dia, c.limitado], [76_362, 25_454, false]);
});
