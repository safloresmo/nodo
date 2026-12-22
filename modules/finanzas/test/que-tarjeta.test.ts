import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { DEUDA_MAXIMA_PCT_DEL_INGRESO, USO_MAXIMO_PCT_DEL_LIMITE, ingresoMensual, queTarjeta } from "../src/que-tarjeta.ts";

const HOY = "2026-12-22";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string, extra: object = {}, moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null, ...extra } as never);
const mov = (id: string, c: string, fecha: string, importe: number, clase: Movimiento["clase"], moneda = "MXN") => reg(id, { cuenta: c, fecha, importe, moneda, clase, concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
const ingreso = (monto: number, frecuencia = "mensual", moneda = "MXN", id = "n") => reg(id, { nombre: "Nómina", clase: null, monto, moneda, frecuencia, dia: null, siguiente_fecha: "2027-01-01", cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
const tarjeta = (id: string, corte: number | null, pago: number | null, limite: number | null, extra: object = {}) => cuenta(id, "credito", { dia_corte: corte, dia_pago: pago, limite, ...extra });
const debe = (id: string, monto: number, fecha = "2026-12-01") => mov(`d${id}`, id, fecha, -monto, "gasto");

function datos(parte: Partial<Datos> = {}): Datos {
  return { area: "a", colecciones: {}, cuentas: [cuenta("C", "corriente")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial")], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte };
}
const q = (d: Datos, monto = 0, hoy = HOY) => queTarjeta(d, hoy, monto);
const de = (r: ReturnType<typeof q>, id: string) => r.tarjetas.find((t) => t.cuenta === id)!;

test("gana la de más días para pagar: la que acaba de cortar", () => {
  // hoy 22: la A corta el 20 (ya cortó, entra al corte de enero y paga el 9 de febrero); la B corta el 28 y paga el 17 de enero
  const r = q(datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 3_000_000), tarjeta("B", 28, 17, 2_000_000)] }), 150_000);
  assert.equal(r.veredicto, "credito");
  assert.equal(r.recomendada, "A");
  assert.deepEqual([de(r, "A").fecha_pago, de(r, "A").dias, de(r, "A").corte], ["2027-02-09", 49, "2027-01-20"]);
  assert.deepEqual([de(r, "B").fecha_pago, de(r, "B").dias], ["2027-01-17", 26]);
  assert.deepEqual(r.tarjetas.map((t) => [t.cuenta, t.estado]), [["A", "mejor"], ["B", "sirve"], ["C", "debito"]]);
});

test("el propio día de corte entra a ese corte; un día después, al siguiente", () => {
  const d = datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 3_000_000)] });
  assert.deepEqual([de(q(d, 0, "2026-12-20"), "A").fecha_pago, de(q(d, 0, "2026-12-20"), "A").dias], ["2027-01-09", 20]);
  assert.deepEqual([de(q(d, 0, "2026-12-21"), "A").fecha_pago, de(q(d, 0, "2026-12-21"), "A").dias], ["2027-02-09", 50]);
});

test("mes corto: el corte del 31 cae el 28 de febrero", () => {
  const d = datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 31, 15, 3_000_000)], movimientos: [mov("1", "C", "2027-02-01", 1_000_000, "saldo_inicial")] });
  const t = de(q(d, 0, "2027-02-28"), "A");
  assert.deepEqual([t.corte, t.fecha_pago, t.dias], ["2027-02-28", "2027-03-15", 15]);
});

test("el umbral del límite es exacto: 80 % pasa, un centavo más se descarta", () => {
  const d = datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 1_000_000)], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), debe("A", 700_000)] });
  assert.equal(USO_MAXIMO_PCT_DEL_LIMITE, 80);
  assert.equal(q(d, 100_000).recomendada, "A");
  const r = q(d, 100_001);
  assert.deepEqual([de(r, "A").estado, de(r, "A").descarte], ["descartada", ["limite"]]);
  assert.deepEqual([r.veredicto, r.motivo, r.recomendada], ["debito", "descartadas", "C"]);
});

test("sin límite, sin corte o sin pago: faltan datos y no se recomienda", () => {
  const r = q(datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, null), tarjeta("B", null, null, 100_000)] }), 1_000);
  assert.deepEqual([de(r, "A").estado, de(r, "A").faltan], ["faltan_datos", ["limite"]]);
  assert.deepEqual(de(r, "B").faltan, ["dia_corte", "dia_pago"]);
  assert.deepEqual([r.veredicto, r.recomendada], ["debito", "C"]);
});

test("un pago vencido descarta la tarjeta; pagado a tiempo o después, no", () => {
  const base = (extra: Reg<Movimiento>[]) => datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 5, 25, 3_000_000)], movimientos: [mov("1", "C", "2026-10-01", 1_000_000, "saldo_inicial"), debe("A", 50_000, "2026-10-20"), ...extra] });
  const vencida = de(q(base([])), "A");
  assert.deepEqual([vencida.estado, vencida.descarte], ["descartada", ["vencido"]]);
  assert.equal(de(q(base([mov("p", "A", "2026-11-25", 50_000, "pago_tarjeta")])), "A").estado, "mejor");
  assert.equal(de(q(base([mov("p", "A", "2026-12-01", 50_000, "pago_tarjeta")])), "A").estado, "mejor");
  // una compra posterior al corte de noviembre todavía no vencía el 25
  assert.equal(de(q(datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 5, 25, 3_000_000)], movimientos: [mov("1", "C", "2026-10-01", 1_000_000, "saldo_inicial"), debe("A", 50_000, "2026-11-10")] })), "A").estado, "mejor");
});

test("mucha deuda: con la mitad del ingreso mensual exacta se pide débito; un centavo menos, no", () => {
  const con = (deuda: number) => datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 9_000_000)], movimientos: [mov("1", "C", "2026-12-01", 10_000_000, "saldo_inicial"), debe("A", deuda)], ingresos_recurrentes: [ingreso(2_800_000)] });
  assert.equal(DEUDA_MAXIMA_PCT_DEL_INGRESO, 50);
  const justo = q(con(1_400_000), 100_000);
  assert.deepEqual([justo.veredicto, justo.motivo, justo.recomendada], ["debito", "deuda_alta", "C"]);
  assert.equal(de(justo, "A").estado, "evitar");
  assert.equal(q(con(1_399_999), 100_000).veredicto, "credito");
});

test("sin ingresos conocidos no se aplica la mitad del ingreso y se dice", () => {
  const r = q(datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 90_000_000)], movimientos: [mov("1", "C", "2026-12-01", 10_000_000, "saldo_inicial"), debe("A", 5_000_000)] }), 100_000);
  assert.deepEqual([r.sin_ingresos, r.veredicto, r.recomendada], [true, "credito", "A"]);
});

test("la compra no cabe en lo libre: hoy no alcanza, aunque haya crédito", () => {
  const r = q(datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 9_000_000)], ingresos_recurrentes: [ingreso(2_800_000)] }), 1_000_001);
  assert.deepEqual([r.veredicto, r.motivo, r.recomendada], ["no_alcanza", "sin_libre", null]);
  assert.deepEqual(r.proximo_ingreso, { concepto: "Nómina", fecha: "2027-01-01" });
  assert.equal(de(r, "A").estado, "evitar");
});

test("mucha deuda y el débito tampoco alcanza: no se recomienda crédito", () => {
  const d = datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 9_000_000)], movimientos: [mov("1", "C", "2026-12-01", 300_000, "saldo_inicial"), debe("A", 2_000_000)], ingresos_recurrentes: [ingreso(2_800_000)] });
  const r = q(d, 500_000);
  assert.deepEqual([r.veredicto, r.motivo, r.recomendada], ["no_alcanza", "deuda_alta", null]);
});

test("otra moneda: no se compara ni cuenta en la deuda", () => {
  const r = q(datos({ cuentas: [cuenta("C", "corriente"), tarjeta("A", 20, 9, 3_000_000), tarjeta("U", 28, 17, 3_000_000, { moneda: "USD" }), cuenta("D", "corriente", {}, "USD")], movimientos: [mov("1", "C", "2026-12-01", 1_000_000, "saldo_inicial"), mov("u", "U", "2026-12-01", -90_000_000, "gasto", "USD")], ingresos_recurrentes: [ingreso(2_800_000)] }), 100_000);
  assert.deepEqual([de(r, "U").estado, r.deuda_tarjetas, r.recomendada, r.tarjetas.some((t) => t.cuenta === "D")], ["otra_moneda", 0, "A", false]);
  assert.equal(r.sin_contar_otras_monedas, true);
});

test("sin tarjetas de crédito lo dice, sin recomendar nada", () => {
  const r = q(datos(), 1_000);
  assert.deepEqual([r.veredicto, r.recomendada], ["sin_credito", null]);
});

test("el ingreso mensual lleva cada frecuencia a su mes y deja fuera otras monedas", () => {
  const d = datos({ ingresos_recurrentes: [ingreso(100_000, "quincenal"), ingreso(30_000, "semanal", "MXN", "s"), ingreso(1_200_000, "anual", "MXN", "a"), ingreso(9_999_999, "mensual", "USD", "u")] });
  assert.equal(ingresoMensual(d), 200_000 + 130_000 + 100_000);
});
