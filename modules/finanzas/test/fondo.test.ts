import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Reg } from "../src/leer.ts";
import { calcularResumen } from "../src/resumen.ts";
import { patrimonioPorSemana } from "../src/series.ts";

// El fondo de ahorro de nómina llega a Finanzas como flujos con fecha sobre una cuenta de clase «inversion»: suma en lo que tienes y
// en inversiones, no en lo disponible, y a cada fecha vale lo que llevaba. Cifras inventadas, fechas fijas.

const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string) => reg(id, { nombre: id, clase, moneda: "MXN", banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null } as never);
const datos = (parte: Partial<Datos>): Datos => ({ area: "a", colecciones: {}, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte });
const banco = reg("m1", { cuenta: "B", fecha: "2026-11-01", importe: 1_000_000, moneda: "MXN", clase: "saldo_inicial", concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null } as never);
const flujos = [{ cuenta: "F", fecha: "2026-11-27", monto: 40_000 }, { cuenta: "F", fecha: "2026-12-04", monto: 40_000 }, { cuenta: "F", fecha: "2026-12-15", monto: -80_000 }, { cuenta: "F", fecha: "2026-12-18", monto: 40_000 }];

test("el fondo suma en lo que tienes y en inversiones, no en lo disponible, y cada fecha lleva lo suyo", () => {
  const d = datos({ cuentas: [cuenta("B", "corriente"), cuenta("F", "inversion")], movimientos: [banco], fondos: flujos });
  const t = (hoy: string) => calcularResumen(d, hoy).por_moneda.MXN!;
  assert.deepEqual([t("2026-12-10").disponible, t("2026-12-10").inversiones, t("2026-12-10").tienes], [1_000_000, 80_000, 1_080_000]);
  assert.deepEqual([t("2026-11-20").inversiones, t("2026-12-16").inversiones, t("2026-12-20").inversiones], [0, 0, 40_000]);
  // libre después de deudas = disponible menos deuda: el fondo no entra
  assert.equal(t("2026-12-10").disponible - t("2026-12-10").deuda, 1_000_000);
});

test("la serie del patrimonio sigue al fondo semana a semana y una cuenta sin enlace no suma nada", () => {
  const d = datos({ cuentas: [cuenta("B", "corriente"), cuenta("F", "inversion")], movimientos: [banco], fondos: flujos });
  const serie = patrimonioPorSemana(d, "2026-12-20");
  const en = (fecha: string) => serie.filter((p) => p.fecha <= fecha).at(-1)!.valor;
  assert.equal(en("2026-12-06"), 1_080_000);
  assert.equal(en("2026-12-20"), 1_040_000);
  const sin = datos({ cuentas: [cuenta("B", "corriente"), cuenta("F", "inversion")], movimientos: [banco] });
  assert.equal(calcularResumen(sin, "2026-12-20").por_moneda.MXN!.inversiones, 0);
});
