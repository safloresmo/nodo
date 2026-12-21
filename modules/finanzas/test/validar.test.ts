import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos } from "../src/leer.ts";
import { validarFinanzas } from "../src/validar.ts";

const cuenta = (id: string, nombre: string) => ({ id, version: 1, d: { nombre, clase: "corriente", moneda: "MXN" } });
const mov = (id: string, cuenta: string, importe: number, clase: string, concepto: string, operacion: string | null = null) => ({ id, version: 1, d: { cuenta, importe, clase, concepto, fecha: "2026-12-03", moneda: "MXN", categoria: null, operacion } });
const datos = (movimientos: ReturnType<typeof mov>[]) =>
  ({ cuentas: [cuenta("ef", "Efectivo"), cuenta("bb", "BBVA"), cuenta("nu", "Nu")], categorias: [], movimientos, cuotas: [], valuaciones: [], ingresos_recurrentes: [], recurrentes: [] }) as unknown as Datos;

test("dos traspasos del mismo día e importe a la misma cuenta se avisan una vez; uno solo no", () => {
  const h = validarFinanzas(datos([mov("a1", "ef", -500000, "traspaso", "Efectivo → Nu", "op1"), mov("a2", "nu", 500000, "traspaso", "Efectivo → Nu", "op1"), mov("b1", "bb", -500000, "traspaso", "BBVA → Nu", "op2"), mov("b2", "nu", 500000, "traspaso", "BBVA → Nu", "op2")]));
  const avisos = h.filter((x) => x.mensaje.startsWith("posibles traspasos repetidos"));
  assert.equal(avisos.length, 1);
  assert.match(avisos[0]!.mensaje, /«Nu» el 2026-12-03 por 5000\.00/);
  assert.ok(!validarFinanzas(datos([mov("a1", "ef", -500000, "traspaso", "Efectivo → Nu", "op1"), mov("a2", "nu", 500000, "traspaso", "Efectivo → Nu", "op1")])).some((x) => x.mensaje.includes("repetidos")));
});

test("un ajuste anotado como gasto se avisa; uno con clase ajuste no", () => {
  const ajuste = (clase: string) => validarFinanzas(datos([mov("g", "nu", -20000, clase, "Ajuste de saldo Nu a $0")])).filter((x) => x.mensaje.includes("parece un ajuste"));
  assert.match(ajuste("gasto")[0]!.mensaje, /parece un ajuste de saldo pero está como gasto/);
  assert.deepEqual(ajuste("ajuste"), []);
  // un cargo o un rendimiento que solo menciona un ajuste no lo es
  for (const concepto of ["Plan — ajuste de Básico a Plus", "Rendimientos (ajuste al saldo real $15,000.00)"]) assert.ok(!validarFinanzas(datos([mov("g", "nu", -100, "gasto", concepto)])).some((x) => x.mensaje.includes("parece un ajuste")), concepto);
  assert.ok(validarFinanzas(datos([mov("g", "nu", 500, "ingreso", "Ajuste por conteo de efectivo (+$5)")])).some((x) => x.mensaje.includes("parece un ajuste")));
});
