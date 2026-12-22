import assert from "node:assert/strict";
import { test } from "node:test";
import { type Mov, apoyoDelMes, ingresoDelMes } from "../src/calculos.ts";
import type { Datos } from "../src/leer.ts";
import { calcularResumen, paraBloques } from "../src/resumen.ts";
import { dineroPorDia, flujoProyectado, gastoDeSiempre, gastoPorDia, gastoPorMes, ingresoPorDia, ingresoPorFuente, ingresoPorMes, saldoPorSemana } from "../src/series.ts";

const HOY = "2026-12-13";
const m = (fecha: string, importe: number, clase: Mov["clase"] = "gasto", cuenta = "a", moneda = "MXN"): Mov & { concepto: string } => ({ fecha, importe, clase, cuenta, moneda, concepto: "x" });

test("gastoPorDia suma en positivo gastos y compras a meses, resta reembolsos y deja fuera traspasos, otra moneda y lo de fuera del rango", () => {
  const r = gastoPorDia([m("2026-12-01", -500), m("2026-12-01", -250), m("2026-12-02", 100, "reembolso"), m("2026-12-03", -9999, "traspaso"), m("2026-12-04", -100, "gasto", "a", "USD"), m("2026-10-01", -1)], "2026-11-01", HOY);
  assert.deepEqual(r, [{ fecha: "2026-12-01", valor: 750 }, { fecha: "2026-12-02", valor: -100 }]);
  assert.deepEqual(gastoPorDia([], "2026-11-01", HOY), []);
});

test("gastoPorMes da los últimos meses, con cero donde no hubo gasto", () => {
  const r = gastoPorMes([m("2026-12-05", -300), m("2026-10-20", -100), m("2026-01-01", -999)], HOY, 4);
  assert.deepEqual(r, [{ fecha: "2026-09-01", valor: 0 }, { fecha: "2026-10-01", valor: 100 }, { fecha: "2026-11-01", valor: 0 }, { fecha: "2026-12-01", valor: 300 }]);
});

test("saldoPorSemana: el disponible al cierre de cada semana, solo de la primera con movimientos, y sin cuentas líquidas no hay serie", () => {
  const cuentas = [{ id: "a", clase: "corriente", moneda: "MXN" }, { id: "t", clase: "credito", moneda: "MXN" }];
  const r = saldoPorSemana(cuentas, [m("2026-11-20", 10000, "saldo_inicial"), m("2026-12-01", -2500), m("2026-12-02", -999, "gasto", "t")], HOY, 8);
  assert.equal(r.at(-1)!.fecha, HOY);
  assert.equal(r.at(-1)!.valor, 7500);
  assert.ok(r.length >= 3 && r.length <= 8);
  assert.ok(r.every((p, i) => i === 0 || p.fecha > r[i - 1]!.fecha));
  assert.equal(r[0]!.valor, 10000);
  assert.deepEqual(saldoPorSemana([{ id: "t", clase: "credito", moneda: "MXN" }], [m("2026-12-02", -1, "gasto", "t")], HOY), []);
});

test("ingresos: por día, por mes y por fuente en los últimos 90 días", () => {
  const movs = [m("2026-12-01", 14000, "ingreso"), m("2026-12-01", 500, "ingreso"), m("2026-11-15", 14000, "ingreso"), m("2026-12-02", -200)];
  assert.deepEqual(ingresoPorDia(movs, "2026-12-01", HOY), [{ fecha: "2026-12-01", valor: 14500 }]);
  const mes = ingresoPorMes(movs, HOY, 3);
  assert.deepEqual(mes.map((p) => p.valor), [0, 14000, 14500]);
  const fuentes = ingresoPorFuente(movs.map((x, i) => ({ ...x, concepto: i === 1 ? "Freelance" : "Nómina" })), HOY);
  assert.deepEqual(fuentes, [{ fuente: "Nómina", monto: 28000 }, { fuente: "Freelance", monto: 500 }]);
});

test("ingresos por fuente: el mismo ingreso con nombres distintos cae en una rebanada por categoría o por procedencia", () => {
  const ing = (fecha: string, importe: number, concepto: string, categoria: string | null, procedencia: string | null = null) => ({ ...m(fecha, importe, "ingreso"), concepto, categoria, procedencia });
  const movs = [
    ing("2026-12-01", 100000, "Nómina quincena 1", "c1", "ganado"),
    ing("2026-11-30", 100000, "NOMINA Q2", "c1", " ganado "),
    ing("2026-12-03", 50000, "Bono", "c2", "ganado"),
    ing("2026-12-04", 1234, "Intereses", null, "rendimiento"),
    ing("2026-12-05", 700, "Venta", null),
    ing("2026-07-01", 99999, "Fuera de los 90 días", "c1", "ganado"),
  ];
  const nombres = new Map([["c1", "Sueldo"], ["c2", "Extras"]]);
  assert.deepEqual(ingresoPorFuente(movs, HOY).map((f) => f.fuente).sort(), ["Bono", "Intereses", "NOMINA Q2", "Nómina quincena 1", "Venta"]);
  assert.deepEqual(ingresoPorFuente(movs, HOY, "categoria", nombres), [{ fuente: "Sueldo", monto: 200000 }, { fuente: "Extras", monto: 50000 }, { fuente: "Rendimientos", monto: 1234 }, { fuente: "Sin categoría", monto: 700 }]);
  assert.deepEqual(ingresoPorFuente(movs, HOY, "procedencia"), [{ fuente: "ganado", monto: 250000 }, { fuente: "rendimiento", monto: 1234 }, { fuente: "Sin procedencia", monto: 700 }]);

  // los tres resúmenes que lee un bloque, con las mismas columnas para cambiar de uno a otro sin tocar nada más
  const datos = { cuentas: [], movimientos: movs.map((d, i) => ({ id: `m${i}`, version: 1, d })), cuotas: [], categorias: [{ id: "c1", version: 1, d: { nombre: "Sueldo", clave: null, tipo: "ingreso", tope_mensual: null, oculta: null } }, { id: "c2", version: 1, d: { nombre: "Extras", clave: null, tipo: "ingreso", tope_mensual: null, oculta: null } }], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [] } as unknown as Datos;
  const resumenes = paraBloques(calcularResumen(datos, HOY), datos);
  const filas = (clave: string) => (resumenes(clave) as unknown as { tabla: { filas: { valores: { fuente: string } }[] } }).tabla.filas.map((f) => f.valores.fuente);
  assert.deepEqual(filas("ingreso_categorias"), ["Sueldo", "Extras", "Rendimientos", "Sin categoría"]);
  assert.deepEqual(filas("ingreso_procedencias"), ["ganado", "rendimiento", "Sin procedencia"]);
  assert.equal(filas("ingreso_fuentes").length, 5);
});

test("ingresos sin categoría se agrupan por su clase; los traspasos no son ingreso", () => {
  const ing = (importe: number, extra: object, clase: Mov["clase"] = "ingreso") => ({ ...m("2026-12-02", importe, clase), categoria: null, ...extra });
  const movs = [ing(500, { procedencia: "ganado", bruto: 600 }), ing(300, { fuente: "r1" }), ing(100, { periodo_desde: "2026-11-01" }), ing(9000, {}, "traspaso"), ing(70, { procedencia: "reembolso" })];
  assert.deepEqual(ingresoPorFuente(movs, HOY, "categoria"), [{ fuente: "Sueldo", monto: 800 }, { fuente: "Rendimientos", monto: 100 }, { fuente: "Reembolsos", monto: 70 }]);
  // con la categoría «Sueldo» escrita en otro depósito, todo cae en un solo grupo; lo ganado sin recibo va aparte
  const conCat = [...movs, { ...ing(200, {}), categoria: "c1" }, ing(40, { procedencia: "ganado" })];
  assert.deepEqual(ingresoPorFuente(conCat, HOY, "categoria", new Map([["c1", "Sueldo"]])), [{ fuente: "Sueldo", monto: 1000 }, { fuente: "Rendimientos", monto: 100 }, { fuente: "Reembolsos", monto: 70 }, { fuente: "Ganado", monto: 40 }]);
});

test("el apoyo familiar no es ingreso del mes pero se muestra aparte y sigue en el flujo", () => {
  const ing = (fecha: string, importe: number, procedencia: string | null) => ({ ...m(fecha, importe, "ingreso"), procedencia });
  const movs = [ing("2026-12-01", 20000, "ganado"), ing("2026-12-05", 10000, "Apoyo familiar"), ing("2026-12-06", 500, "regalo"), ing("2026-12-20", 7000, "ganado")];
  assert.equal(ingresoDelMes(movs, "2026-12", "MXN", HOY), 20000);
  assert.equal(apoyoDelMes(movs, "2026-12", "MXN", HOY), 10500);
  assert.deepEqual(ingresoPorMes(movs, HOY, 1), [{ fecha: "2026-12-01", valor: 27000 }]);
  assert.deepEqual(ingresoPorFuente(movs, HOY, "categoria"), [{ fuente: "Ganado", monto: 20000 }, { fuente: "Apoyo familiar", monto: 10500 }]);
  // los saldos siguen contando todo
  assert.equal(movs.reduce((a, x) => a + x.importe, 0), 37500);
});

const cuentaDe = (id: string, clase: string, extra: object = {}) => ({ id, version: 1, d: { nombre: id, clase, moneda: "MXN", dia_corte: null, dia_pago: null, tasa: null, pago_minimo: null, paga_con: null, ...extra } });
const fijo = (nombre: string, monto: number, siguiente_fecha: string, cuenta: string) => ({ id: nombre, version: 1, d: { nombre, monto, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha, cuenta, categoria: null, estado: "activo" } });
const proyeccion = (gastos: ReturnType<typeof m>[]) =>
  ({ cuentas: [cuentaDe("a", "corriente"), cuentaDe("t", "credito", { dia_corte: 25, dia_pago: 5 })], movimientos: [m("2026-10-01", 5_000_000, "saldo_inicial"), m("2026-10-01", -2_000_000, "saldo_inicial", "t"), ...gastos].map((d, i) => ({ id: `m${i}`, version: 1, d })), cuotas: [], recurrentes: [fijo("Renta", 300_000, "2026-12-20", "a")], ingresos_recurrentes: [fijo("Sueldo", 1_000_000, "2026-12-28", "a")], metas: [], aportes: [] }) as unknown as Datos;

test("tu dinero por día: sube con el sueldo y baja con la renta y el pago de la tarjeta, cada uno en su fecha", () => {
  const r = dineroPorDia(proyeccion([]), HOY, 30);
  assert.equal(r.length, 31);
  const en = (f: string) => r.find((p) => p.fecha === f)!;
  // empieza con todo lo que hay, sin restar la tarjeta; ese pago baja la línea su día
  assert.deepEqual(r[0], { fecha: HOY, valor: 5_000_000 });
  assert.deepEqual([en("2026-12-19").valor, en("2026-12-20").valor], [5_000_000, 4_700_000]);
  assert.equal(en("2026-12-28").valor, 5_700_000);
  assert.deepEqual(en("2027-01-05"), { fecha: "2027-01-05", valor: 3_700_000, detalle: "−$20,000.00 Pago de t" });
  assert.equal(en("2026-12-28").detalle, "+$10,000.00 Sueldo");
  assert.equal(r.filter((p) => p.detalle).length, 3);
  assert.deepEqual(dineroPorDia({ ...proyeccion([]), cuentas: [] } as Datos, HOY), []);
});

test("tu dinero por día resta el gasto de siempre sin contar dos veces los cargos fijos, y solo con cuatro semanas de historial", () => {
  // 73 días de historial, 730,000 en total: 10,000 al día, de los que 9,863 son la renta
  const datos = proyeccion([m("2026-10-02", -365_000), m("2026-12-01", -365_000, "gasto", "t")]);
  const g = gastoDeSiempre(datos, HOY)!;
  assert.equal(g.dias, 73);
  assert.equal(Math.round(g.al_dia), Math.round(10_000 - (300_000 * 12) / 365));
  const sin = dineroPorDia(proyeccion([]), HOY);
  const con = dineroPorDia(datos, HOY);
  assert.equal(con[0]!.valor, sin[0]!.valor - 365_000, "lo cargado a la tarjeta todavía no sale");
  assert.equal(con[60]!.valor, sin[60]!.valor - 730_000 - Math.round(g.al_dia * 60));
  // el gasto del flujo suma lo mismo que el de siempre por los días que faltan (salvo el centavo del redondeo por mes)
  const gasto = (d: Datos) => flujoProyectado(d, HOY, 3).reduce((a, f) => a + f.entradas - f.neto, 0);
  assert.ok(Math.abs(gasto(datos) - gasto(proyeccion([])) - Math.round(g.al_dia * 77) - 365_000) <= 3, "más los 3,650 que ahora se deben en la tarjeta");
  assert.equal(gastoDeSiempre(proyeccion([m("2026-11-20", -999_999)]), HOY), null);
  assert.equal(gastoDeSiempre(proyeccion([]), HOY), null);
});

test("el gasto de siempre descuenta un cargo terminado solo por los días en que corrió", () => {
  // historial del 2 de octubre al 13 de diciembre: 73 días
  const base = proyeccion([m("2026-10-02", -365_000), m("2026-12-01", -365_000)]);
  const con = (termina: string | null) => gastoDeSiempre({ ...base, recurrentes: base.recurrentes.map((r) => ({ ...r, d: { ...r.d, termina } })) }, HOY)!.al_dia;
  const renta = (300_000 * 12) / 365;
  assert.equal(con(null), 10_000 - renta);
  assert.ok(Math.abs(con("2026-12-01") - (10_000 - (renta * 61) / 73)) < 0.001, "corrió 61 de los 73 días");
  assert.equal(con("2026-09-01"), 10_000, "terminó antes del historial");
  assert.equal(con("2026-12-19"), 10_000 - renta, "termina antes del siguiente cobro, pero corrió todo el historial");
});
