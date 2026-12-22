import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { enPesos } from "../src/resumen.ts";
import { saldoPorDia } from "../src/saldo-por-dia.ts";

const HOY = "2026-12-10";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string, extra: object = {}, moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null, ...extra } as never);
const mov = (id: string, c: string, fecha: string, importe: number, clase: Movimiento["clase"], moneda = "MXN") => reg(id, { cuenta: c, fecha, importe, moneda, clase, concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
const cargo = (id: string, nombre: string, fecha: string, monto: number, c = "C") => reg(id, { nombre, monto, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: fecha, cuenta: c, categoria: null, estado: "activo" });
const ingreso = (fecha: string, c = "C") => reg("n", { nombre: "Nómina", clase: null, monto: 2_000_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: fecha, cuenta: c, categoria: null, estado: "activo", bruto: null, retencion: null } as never);

function datos(parte: Partial<Datos> = {}): Datos {
  return { area: "a", colecciones: {}, cuentas: [cuenta("C", "corriente")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial")], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte };
}
const saldo = (d: Datos) => saldoPorDia(d, HOY)!;

test("cargo e ingreso: escalones solo en días con movimiento, más el primero y el último", () => {
  const r = saldo(datos({ recurrentes: [cargo("r", "Renta", "2026-12-12", 300_000)], ingresos_recurrentes: [ingreso("2026-12-15")] }));
  assert.equal(r.inicial, 1_000_000);
  assert.deepEqual(r.dias.slice(0, 3).map((d) => [d.fecha, d.saldo]), [["2026-12-10", 1_000_000], ["2026-12-12", 700_000], ["2026-12-15", 2_700_000]]);
  assert.equal(r.dias.at(-1)!.fecha, "2027-01-09");
  assert.deepEqual(r.mas_bajo, { fecha: "2026-12-12", saldo: 700_000 });
  assert.equal(r.primer_negativo, null);
  assert.deepEqual(r.dias[1]!.movimientos, [{ concepto: "Renta", monto: -300_000, tipo: "cargo_fijo" }]);
});

test("cargo fijo a una tarjeta: sale una vez, de la cuenta que la paga; si no lo dice, también se resta", () => {
  const pagada = saldo(datos({ cuentas: [cuenta("C", "corriente"), cuenta("T", "credito", { paga_con: "C" })], recurrentes: [cargo("r", "Netflix", "2026-12-12", 20_000, "T")] }));
  assert.deepEqual(pagada.dias.flatMap((d) => d.movimientos).map((m) => m.monto), [-20_000]);
  assert.equal(pagada.dias.at(-1)!.saldo, 980_000);
  const suelta = saldo(datos({ cuentas: [cuenta("C", "corriente"), cuenta("T", "credito")], recurrentes: [cargo("r", "Netflix", "2026-12-12", 20_000, "T")] }));
  assert.equal(suelta.dias.at(-1)!.saldo, 980_000);
  const deAhorro = saldo(datos({ cuentas: [cuenta("C", "corriente"), cuenta("A", "ahorro"), cuenta("T", "credito", { paga_con: "A" })], recurrentes: [cargo("r", "Netflix", "2026-12-12", 20_000, "T")] }));
  assert.equal(deAhorro.dias.at(-1)!.saldo, 1_000_000);
});

test("el pago de una tarjeta que no dice de dónde se paga también baja el saldo", () => {
  const T = cuenta("T", "credito", { dia_corte: 5, dia_pago: 20 });
  const r = saldo(datos({ cuentas: [cuenta("C", "corriente"), T], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "T", "2026-11-20", -400_000, "gasto")] }));
  assert.equal(r.mas_bajo.saldo, 600_000);
});

test("un ingreso sin cuenta no se suma, pero se nombra", () => {
  const r = saldo(datos({ ingresos_recurrentes: [ingreso("2026-12-15", null as never)] }));
  assert.equal(r.dias.at(-1)!.saldo, 1_000_000);
  assert.deepEqual(r.ingresos_sin_cuenta, ["Nómina"]);
});

test("el pago de la tarjeta sale de la cuenta que paga y no repite lo ya anotado como cargo fijo", () => {
  const T = cuenta("T", "credito", { dia_corte: 5, dia_pago: 20, paga_con: "C" });
  const r = saldo(datos({ cuentas: [cuenta("C", "corriente"), T], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "T", "2026-11-20", -400_000, "gasto")], recurrentes: [cargo("r", "Netflix", "2026-12-12", 20_000, "T")] }));
  const todos = r.dias.flatMap((d) => d.movimientos);
  assert.deepEqual(todos.filter((m) => m.tipo === "pago").map((m) => m.monto), [-400_000]);
  assert.equal(todos.filter((m) => m.concepto === "Netflix").length, 1);
});

test("un ingreso que cae en ahorro no sube el saldo de diario", () => {
  const r = saldo(datos({ cuentas: [cuenta("C", "corriente"), cuenta("A", "ahorro")], ingresos_recurrentes: [ingreso("2026-12-15", "A")] }));
  assert.equal(r.dias.at(-1)!.saldo, 1_000_000);
});

test("atrasado: el cargo vencido cuenta hoy; el ingreso de hoy o atrasado ya está en el saldo", () => {
  const r = saldo(datos({ recurrentes: [cargo("r", "Renta", "2026-12-05", 300_000)], ingresos_recurrentes: [ingreso("2026-12-09")] }));
  assert.deepEqual(r.dias[0]!.movimientos.map((m) => [m.concepto, m.monto]), [["Renta", -300_000]]);
  assert.equal(r.dias[0]!.saldo, 700_000);
});

test("negativo: dice el primer día bajo cero y el más bajo", () => {
  const r = saldo(datos({ recurrentes: [cargo("r", "Renta", "2026-12-12", 1_500_000)], ingresos_recurrentes: [ingreso("2026-12-15")] }));
  assert.equal(r.primer_negativo, "2026-12-12");
  assert.deepEqual(r.mas_bajo, { fecha: "2026-12-12", saldo: -500_000 });
});

test("otra moneda: no entra y se avisa", () => {
  const r = saldo(datos({ cuentas: [cuenta("C", "corriente"), cuenta("D", "corriente", {}, "USD")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("2", "D", "2026-12-01", 500_000, "saldo_inicial", "USD")] }));
  assert.equal(r.inicial, 1_000_000);
  assert.equal(r.sin_contar_otras_monedas, true);
});

test("sin cuentas de diario en pesos: null; en el resumen las cifras salen en pesos", () => {
  assert.equal(saldoPorDia(datos({ cuentas: [cuenta("A", "ahorro")] }), HOY), null);
  const r = enPesos(saldo(datos())) as { inicial: string; mas_bajo: { saldo: string; fecha: string } };
  assert.equal(r.inicial, "10000.00");
  assert.equal(r.mas_bajo.saldo, "10000.00");
});
