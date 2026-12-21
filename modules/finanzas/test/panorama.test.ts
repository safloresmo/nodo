import assert from "node:assert/strict";
import { test } from "node:test";
import { distribucion } from "../src/panorama.ts";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { lecturaDeRetiro } from "../src/retiro.ts";
import { patrimonioPorMes } from "../src/series.ts";

const HOY = "2026-12-20";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string) => reg(id, { nombre: id, clase, moneda: "MXN", banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null } as never);
const mov = (id: string, c: string, fecha: string, importe: number, clase: Movimiento["clase"]) => reg(id, { cuenta: c, fecha, importe, moneda: "MXN", clase, concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });
const datos = (parte: Partial<Datos>): Datos => ({ area: "a", colecciones: {}, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte });

// Un caso en centavos: efectivo, dos ahorros, una tarjeta y una Afore con 2 aportes de $50 y sin valor.
const caso = () =>
  datos({
    cuentas: [cuenta("E", "efectivo"), cuenta("C", "ahorro"), cuenta("R", "ahorro"), cuenta("T", "credito"), cuenta("A", "retiro")],
    movimientos: [
      mov("1", "E", "2026-01-01", 1_000_000, "saldo_inicial"),
      mov("2", "C", "2026-01-01", 1_500_000, "saldo_inicial"),
      mov("3", "R", "2026-06-01", 2_000_000, "saldo_inicial"),
      mov("4", "T", "2026-03-01", -1_200_000, "gasto"),
      mov("5", "A", "2026-12-06", 5_000, "traspaso"),
      mov("6", "A", "2026-12-13", 5_000, "traspaso"),
    ],
  });

test("distribución: solo lo que tienes, sin deudas, y el retiro sin valor cuenta por lo aportado y lo avisa", () => {
  const d = distribucion(caso(), HOY);
  assert.deepEqual(d.partes.map((p) => [p.clave, p.monto]), [["efectivo", 1_000_000], ["ahorro", 1_500_000 + 2_000_000], ["retiro", 10_000]]);
  assert.equal(d.total, 1_000_000 + 3_500_000 + 10_000);
  assert.equal(d.retiro_sin_valor, true);
});

test("distribución: con un valor anotado el retiro cuenta por ese valor y ya no avisa", () => {
  const c = caso();
  c.valuaciones = [reg("v", { cuenta: "A", fecha: "2026-12-15", valor: 12_000, moneda: "MXN" })];
  const d = distribucion(c, HOY);
  assert.equal(d.partes.find((p) => p.clave === "retiro")!.monto, 12_000);
  assert.equal(d.retiro_sin_valor, false);
});

test("patrimonio por mes: 12 cierres de mes, el último a hoy, con la deuda restando y sin meses anteriores al primer movimiento", () => {
  const p = patrimonioPorMes(caso(), HOY);
  assert.equal(p.length, 12);
  assert.equal(p.at(-1)!.fecha, HOY);
  const en = (f: string) => p.find((x) => x.fecha === f)!.valor;
  assert.equal(en("2026-01-31"), 1_000_000 + 1_500_000);
  assert.equal(en("2026-03-31"), 1_000_000 + 1_500_000 - 1_200_000);
  assert.equal(en("2026-06-30"), 1_000_000 + 1_500_000 - 1_200_000 + 2_000_000);
  assert.equal(p.at(-1)!.valor, 1_000_000 + 1_500_000 + 2_000_000 - 1_200_000 + 10_000);
  const corto = patrimonioPorMes(datos({ cuentas: [cuenta("E", "efectivo")], movimientos: [mov("1", "E", "2026-10-05", 100, "saldo_inicial")] }), HOY);
  assert.deepEqual(corto.map((x) => x.fecha), ["2026-10-31", "2026-11-30", HOY]);
});

test("retiro: la serie pone cada valor anotado contra lo aportado hasta ese día", () => {
  const c = caso();
  c.valuaciones = [reg("v1", { cuenta: "A", fecha: "2026-12-10", valor: 5_200, moneda: "MXN" }), reg("v2", { cuenta: "A", fecha: "2026-12-18", valor: 10_300, moneda: "MXN" })];
  const [a] = lecturaDeRetiro(c, HOY).cuentas;
  assert.deepEqual(a!.serie, [{ fecha: "2026-12-10", valor: 5_200, aportado: 5_000 }, { fecha: "2026-12-18", valor: 10_300, aportado: 10_000 }]);
});
