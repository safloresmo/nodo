import assert from "node:assert/strict";
import { test } from "node:test";
import { type ConfigDeFondo, leerFondo, recibosDeFondo } from "../src/fondo.ts";

// Cifras inventadas y fechas fijas: nada aquí lee el reloj.

const cfg = (extra: Partial<ConfigDeFondo> = {}): ConfigDeFondo => ({ desde: "2026-01-01", hasta: null, porcentaje_trabajador: 10, empresa_iguala: true, porcentaje_empresa: null, tope_anual: null, entrega_mes: 12, entrega_dia: 15, ...extra });
const recibo = (n: number, fecha: string, trabajador: number, empresa = 0) => ({ recibo: `r${n}`, fecha_pago: fecha, trabajador, empresa });

test("los renglones del grupo ahorro suman: deducciones del trabajador y lo que la empresa pone, por recibo", () => {
  const r = recibosDeFondo(
    [{ id: "a", fecha_pago: "2026-12-04" }, { id: "b", fecha_pago: "2026-12-11" }, { id: "c", fecha_pago: "2026-12-18" }],
    [
      { recibo: "a", clase: "deduccion", tipo: "004", grupo: "ahorro", importe: 20000 },
      { recibo: "a", clase: "deduccion", tipo: "002", grupo: "isr", importe: 18000 },
      { recibo: "b", clase: "deduccion", tipo: "018", grupo: null, importe: 20000 },
      { recibo: "b", clase: "percepcion", tipo: "005", grupo: "ahorro", importe: 20000 },
      { recibo: "c", clase: "deduccion", tipo: "004", grupo: null, importe: 5000 },
    ],
    [{ clase: "deduccion", clave: "018", grupo: "ahorro" }],
  );
  assert.deepEqual(r, [{ recibo: "a", fecha_pago: "2026-12-04", trabajador: 20000, empresa: 0 }, { recibo: "b", fecha_pago: "2026-12-11", trabajador: 20000, empresa: 20000 }]);
});

test("si la empresa iguala y el recibo no la trae, se estima igual al trabajador y se marca estimada", () => {
  const l = leerFondo({ configs: [cfg()], recibos: [recibo(1, "2026-12-04", 20000), recibo(2, "2026-12-11", 20000), recibo(3, "2026-12-18", 20000)], entregas: [], hoy: "2026-12-20" });
  assert.deepEqual(l.pendiente, { trabajador: 60000, empresa_real: 0, empresa_estimada: 60000, total: 120000, recibos: 3, desde: "2026-12-04" });
  assert.deepEqual(l.proxima_entrega, { fecha: "2027-12-15", mes: 12, dia: 15, en_dias: 360 });
  assert.deepEqual(l.por_anio, [{ anio: 2026, trabajador: 60000, empresa_real: 0, empresa_estimada: 60000 }]);
});

test("lo que el recibo dice de la empresa manda sobre la estimación", () => {
  const l = leerFondo({ configs: [cfg()], recibos: [recibo(1, "2026-12-04", 20000, 25000), recibo(2, "2026-12-11", 20000)], entregas: [], hoy: "2026-12-20" });
  assert.equal(l.pendiente.empresa_real, 25000);
  assert.equal(l.pendiente.empresa_estimada, 20000);
});

test("la empresa con su propio porcentaje se estima sobre la misma base que el trabajador; sin base no se inventa", () => {
  const mitad = leerFondo({ configs: [cfg({ empresa_iguala: false, porcentaje_empresa: 5 })], recibos: [recibo(1, "2026-12-04", 20001)], entregas: [], hoy: "2026-12-20" });
  assert.equal(mitad.pendiente.empresa_estimada, 10001);
  const sinBase = leerFondo({ configs: [cfg({ empresa_iguala: false, porcentaje_empresa: 5, porcentaje_trabajador: null })], recibos: [recibo(1, "2026-12-04", 20000)], entregas: [], hoy: "2026-12-20" });
  assert.equal(sinBase.pendiente.empresa_estimada, 0);
  assert.match(sinBase.avisos.join(" "), /base/);
  const ninguna = leerFondo({ configs: [cfg({ empresa_iguala: false })], recibos: [recibo(1, "2026-12-04", 20000)], entregas: [], hoy: "2026-12-20" });
  assert.equal(ninguna.pendiente.total, 20000);
  assert.deepEqual(ninguna.avisos, []);
});

test("sin configuración vigente ese día no se estima la empresa y lo dice", () => {
  const l = leerFondo({ configs: [cfg({ desde: "2027-01-01" })], recibos: [recibo(1, "2026-12-04", 20000)], entregas: [], hoy: "2026-12-20" });
  assert.equal(l.pendiente.total, 20000);
  assert.match(l.avisos[0]!, /configuración/);
});

test("un cambio de porcentaje con vigencia aplica solo a los recibos desde su fecha (el recibo manda lo del trabajador)", () => {
  const configs = [cfg({ hasta: "2026-12-31" }), cfg({ desde: "2027-01-01", porcentaje_trabajador: 13, empresa_iguala: false, porcentaje_empresa: 6.5 })];
  const l = leerFondo({ configs, recibos: [recibo(1, "2026-12-25", 20000), recibo(2, "2027-01-08", 26000)], entregas: [], hoy: "2027-01-10" });
  assert.deepEqual(l.aportes.map((a) => a.empresa), [20000, 13000]);
});

test("el tope anual limita lo estimado de la empresa, año por año", () => {
  const l = leerFondo({ configs: [cfg({ tope_anual: 30000 })], recibos: [recibo(1, "2026-11-06", 20000), recibo(2, "2026-11-13", 20000), recibo(3, "2026-11-20", 20000), recibo(4, "2027-01-08", 20000)], entregas: [], hoy: "2027-01-10" });
  assert.deepEqual(l.aportes.map((a) => a.empresa), [20000, 10000, 0, 20000]);
  assert.equal(l.aportes[2]!.empresa_estimada, false);
});

test("la entrega deja el fondo en cero, dice la diferencia y las aportaciones de después empiezan de nuevo", () => {
  const l = leerFondo({
    configs: [cfg()],
    recibos: [recibo(1, "2026-12-04", 20000), recibo(2, "2026-12-11", 20000), recibo(3, "2026-12-18", 20000)],
    entregas: [{ fecha: "2026-12-15", monto: 85000 }],
    hoy: "2026-12-20",
  });
  assert.deepEqual(l.entregas, [{ fecha: "2026-12-15", monto: 85000, saldo: 80000, diferencia: 5000, estimado: true }]);
  assert.equal(l.pendiente.total, 40000);
  assert.equal(l.pendiente.recibos, 1);
  assert.deepEqual(l.flujos, [{ fecha: "2026-12-04", monto: 40000 }, { fecha: "2026-12-11", monto: 40000 }, { fecha: "2026-12-15", monto: -80000 }, { fecha: "2026-12-18", monto: 40000 }]);
  // ya hubo entrega este año: la siguiente es la del año que viene
  assert.equal(l.proxima_entrega!.fecha, "2027-12-15");
  // la suma de los flujos es lo que el fondo lleva
  assert.equal(l.flujos.reduce((a, f) => a + f.monto, 0), l.pendiente.total);
});

test("una entrega de una fecha futura todavía no vacía el fondo", () => {
  const l = leerFondo({ configs: [cfg()], recibos: [recibo(1, "2026-12-04", 20000)], entregas: [{ fecha: "2026-12-30", monto: 40000 }], hoy: "2026-12-20" });
  assert.equal(l.pendiente.total, 40000);
});

test("sin día de entrega solo se sabe el mes; con el mes ya pasado, es el del año que viene", () => {
  const l = leerFondo({ configs: [cfg({ entrega_dia: null, entrega_mes: 3 })], recibos: [], entregas: [], hoy: "2026-12-20" });
  assert.deepEqual(l.proxima_entrega, { fecha: null, mes: 3, dia: null, en_dias: null });
  const sin = leerFondo({ configs: [cfg({ entrega_dia: null, entrega_mes: null })], recibos: [], entregas: [], hoy: "2026-12-20" });
  assert.equal(sin.proxima_entrega, null);
  const bisiesto = leerFondo({ configs: [cfg({ entrega_mes: 2, entrega_dia: 29 })], recibos: [], entregas: [], hoy: "2027-01-10" });
  assert.equal(bisiesto.proxima_entrega!.fecha, "2027-02-28");
});

test("sin recibos ni entregas no hay nada que sumar", () => {
  const l = leerFondo({ configs: [], recibos: [], entregas: [], hoy: "2026-12-20" });
  assert.deepEqual([l.pendiente.total, l.pendiente.recibos, l.pendiente.desde, l.flujos, l.por_anio], [0, 0, null, [], []]);
});
