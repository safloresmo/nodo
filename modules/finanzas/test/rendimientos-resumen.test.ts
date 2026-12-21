import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos } from "../src/leer.ts";
import { dondeConviene, interesPorMes, proyectarRendimientos } from "../src/rendimientos.ts";

// Datos de ejemplo, en centavos: una cuenta al 13 % con tope de $20,000, otra por tramos con retención,
// una al 6.25 % en cero, efectivo parado y una cuenta corriente con un cargo por vencer.
const HOY = "2026-12-20";
const reg = <T>(id: string, d: T) => ({ id, version: 1, d });
const cuenta = (id: string, nombre: string, clase: string) => reg(id, { nombre, clase, moneda: "MXN", banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null });
const mov = (id: string, c: string, fecha: string, importe: number, extra: object = {}) => reg(id, { cuenta: c, fecha, importe, moneda: "MXN", clase: "saldo_inicial", concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null, ...extra });
const cond = (id: string, c: string, tramos: string[], extra: object = {}) => reg(id, { cuenta: c, desde: "2026-01-01", tramos, base_dias: 360, tope_aportacion: null, retiene: false, exento_hasta: null, moneda: "MXN", nota: null, ...extra });

const datos = {
  cuentas: [cuenta("plus", "Ahorro Plus", "ahorro"), cuenta("rev", "Ahorro Diario", "ahorro"), cuenta("caj", "Ahorro Base", "ahorro"), cuenta("efe", "Efectivo", "efectivo"), cuenta("deb", "Débito", "corriente")],
  movimientos: [
    mov("m1", "plus", "2026-12-01", 1500000),
    mov("m2", "rev", "2026-12-01", 3000000),
    mov("m3", "efe", "2026-01-01", 1000000),
    mov("m4", "deb", "2026-01-01", 500000),
    // interés cobrado: uno con periodo y otro solo con procedencia
    mov("r1", "plus", "2026-11-02", 1500, { clase: "ingreso", periodo_desde: "2026-10-01", periodo_hasta: "2026-10-31" }),
    mov("r2", "rev", "2026-11-30", 900, { clase: "ingreso", procedencia: "rendimiento" }),
    mov("r3", "deb", "2026-12-05", 700, { clase: "ingreso", procedencia: "Nómina" }),
  ],
  cuotas: [],
  recurrentes: [reg("rc", { nombre: "Renta", monto: 300000, moneda: "MXN", frecuencia: "mensual", dia: 25, siguiente_fecha: "2026-12-25", cuenta: "deb", categoria: null, estado: "activo" })],
  condiciones: [
    cond("c1", "plus", [":13"], { tope_aportacion: 2000000 }),
    cond("c2", "rev", ["2000000:13", "100000000:7", ":4.5"], { retiene: true }),
    cond("c3", "caj", [":6.25"]),
  ],
  retenciones: [reg("t1", { desde: "2026-01-01", tasa: 0.9, nota: null })],
} as unknown as Datos;

test("interés por mes: lo cobrado de cada mes, el actual estimado y lo que no es rendimiento fuera", () => {
  const r = interesPorMes(datos, HOY, 6);
  assert.deepEqual(r.total.map((m) => m.mes), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  // octubre (por su periodo) y noviembre (por su procedencia); la nómina de diciembre no cuenta
  assert.deepEqual(r.total.slice(0, 5).map((m) => m.neto), [0, 0, 0, 1500, 900]);
  assert.deepEqual(r.total.map((m) => m.estimado), [false, false, false, false, false, true]);
  assert.ok(r.total[5]!.neto > 0);
  assert.deepEqual(r.cuentas.map((c) => c.nombre).sort(), ["Ahorro Diario", "Ahorro Plus"]);
  assert.equal(r.cuentas.find((c) => c.cuenta === "plus")!.meses[3]!.neto, 1500);
});

test("proyección: sin aportes, con tope sin efecto, tramos y retención, a 6 y 12 meses", () => {
  const p = proyectarRendimientos(datos, HOY);
  assert.deepEqual(p.cuentas.map((c) => c.cuenta).sort(), ["plus", "rev"]);
  const plus = p.cuentas.find((c) => c.cuenta === "plus")!;
  // 15,015 al 13 % capitalizado a diario, base 360: a un año ~ 13.9 %
  assert.ok(plus.a_12.gana > 200000 && plus.a_12.gana < 217000, String(plus.a_12.gana));
  assert.equal(plus.a_12.saldo, plus.saldo + plus.a_12.gana);
  assert.ok(plus.a_6.gana < plus.a_12.gana && plus.a_6.gana > 95000);
  const rev = p.cuentas.find((c) => c.cuenta === "rev")!;
  // el 13 % solo rige en los primeros 20,000: rinde menos que su saldo al 13 %
  assert.ok(rev.a_12.gana < Math.round(rev.saldo * 0.14));
  assert.equal(p.a_12.gana, plus.a_12.gana + rev.a_12.gana);
  assert.equal(p.estimado, true);
});

test("dónde conviene: el efectivo al tope de la cuenta al 13 %, lo que vence se queda y la de tramos ya no tiene lugar al 13 %", () => {
  const d = dondeConviene(datos, HOY);
  assert.equal(d.colchon, 300000);
  assert.deepEqual(d.parado.map((p) => [p.nombre, p.reserva, p.movible]).sort(), [["Débito", 300000, 200700], ["Efectivo", 0, 1000000]]);
  // Plus: le caben 20,000 − 15,000 aportados = 5,000 (lo generado no cuenta en el tope); Diario ya pasó sus 20,000 y no aparece
  assert.deepEqual(d.espacios.map((e) => [e.nombre, e.espacio]), [["Ahorro Plus", 500000], ["Ahorro Base", null]]);
  const [primera, segunda, tercera] = d.sugerencias;
  assert.deepEqual([primera!.de_nombre, primera!.a_nombre, primera!.monto, primera!.al_mes], ["Efectivo", "Ahorro Plus", 500000, 5417]);
  // lo que sobra de efectivo y lo corriente libre van a la cuenta al 6.25 %
  assert.deepEqual([segunda!.de_nombre, segunda!.a_nombre, segunda!.monto], ["Efectivo", "Ahorro Base", 500000]);
  assert.deepEqual([tercera!.de_nombre, tercera!.monto], ["Débito", 200700]);
  // nunca se mueve más de lo movible: la reserva del débito queda
  assert.equal(d.sugerencias.reduce((a, s) => a + s.monto, 0), d.movible);
  assert.equal(d.ganancia_mensual, d.sugerencias.reduce((a, s) => a + s.al_mes, 0));
});

test("dónde conviene: sin saldo parado o sin dónde ponerlo no sugiere nada", () => {
  const vacio = { ...datos, movimientos: datos.movimientos.filter((m) => !["efe", "deb"].includes(m.d.cuenta)) } as Datos;
  assert.deepEqual(dondeConviene(vacio, HOY).sugerencias, []);
  const sinCondiciones = { ...datos, condiciones: [] } as unknown as Datos;
  const d = dondeConviene(sinCondiciones, HOY);
  assert.deepEqual([d.espacios, d.sugerencias], [[], []]);
});
