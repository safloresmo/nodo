import assert from "node:assert/strict";
import { test } from "node:test";
import { diaCorto, fechasDeTurnos, leerTanda, mensajeDeCobro, primeraFechaValida, vecinoParaCambiar, type LugarDeTanda, type PagoDeTanda } from "../src/tandas.ts";

const lugares = (nombres: string[], tuyo = -1): LugarDeTanda[] => nombres.map((nombre, i) => ({ id: `l${i + 1}`, nombre, numero: i + 1, tuyo: i === tuyo, entregado: null }));
const paga = (lugar: string, turno: number, fecha: string, monto = 100_000): PagoDeTanda => ({ lugar, turno, fecha, monto });

test("los turnos mensuales conservan el día y el 31 cae el último de cada mes, con febrero de 28 y de 29 días", () => {
  assert.deepEqual(fechasDeTurnos("mensual", "2027-01-31", 5), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  assert.deepEqual(fechasDeTurnos("mensual", "2028-01-31", 3), ["2028-01-31", "2028-02-29", "2028-03-31"]);
  assert.deepEqual(fechasDeTurnos("mensual", "2027-01-30", 3), ["2027-01-30", "2027-02-28", "2027-03-30"]);
  assert.deepEqual(fechasDeTurnos("mensual", "2027-01-05", 3), ["2027-01-05", "2027-02-05", "2027-03-05"]);
});

test("los turnos quincenales alternan el 15 y el último día del mes, de 28 a 31 días", () => {
  assert.deepEqual(fechasDeTurnos("quincenal", "2026-10-31", 7), ["2026-10-31", "2026-11-15", "2026-11-30", "2026-12-15", "2026-12-31", "2027-01-15", "2027-01-31"]);
  assert.deepEqual(fechasDeTurnos("quincenal", "2027-02-15", 4), ["2027-02-15", "2027-02-28", "2027-03-15", "2027-03-31"]);
  assert.deepEqual(fechasDeTurnos("quincenal", "2028-02-15", 3), ["2028-02-15", "2028-02-29", "2028-03-15"]);
  assert.equal(primeraFechaValida("quincenal", "2027-02-28"), null);
  assert.equal(primeraFechaValida("quincenal", "2027-02-27"), "una tanda quincenal empieza el 15 o el último día del mes");
  assert.equal(primeraFechaValida("quincenal", "2028-02-29"), null);
  assert.equal(primeraFechaValida("mensual", "2027-02-27"), null);
});

test("los turnos semanales caen cada 7 días, también al cruzar un mes y un año", () => {
  assert.deepEqual(fechasDeTurnos("semanal", "2026-12-18", 4), ["2026-12-18", "2026-12-25", "2027-01-01", "2027-01-08"]);
});

test("el mensaje para copiar dice quién, cuánto y para cuándo", () => {
  assert.equal(diaCorto("2026-12-25"), "viernes 25");
  assert.equal(mensajeDeCobro("Sofía", 50_000, "2026-12-25"), "Hola, Sofía. Falta tu parte de la tanda, $500, para el viernes 25. Gracias.");
  assert.equal(mensajeDeCobro("Tere", 12_550, "2026-12-25"), "Hola, Tere. Falta tu parte de la tanda, $125.50, para el viernes 25. Gracias.");
});

test("las sumas cuadran al centavo: aportación × números es lo que se cobra y lo reunido más lo que falta es el pozo", () => {
  const ls = lugares(["Ana", "Beto", "Cata", "Dani", "Elsa", "Fer", "Gil", "Hugo", "Iván", "Jara"], 6);
  const pagos = [paga("l1", 1, "2027-01-31", 99_999), paga("l2", 1, "2027-02-02"), paga("l3", 1, "2027-01-31", 33_333)];
  const l = leerTanda({ aportacion: 100_000, frecuencia: "mensual", primera_fecha: "2027-01-31" }, ls, pagos, "2027-02-03");
  assert.equal(l.pozo, 1_000_000);
  assert.equal(l.actual!.reunido, 99_999 + 100_000 + 33_333);
  assert.equal(l.actual!.reunido + l.actual!.faltan.reduce((a, g) => a + g.resta, 0), l.pozo);
  assert.equal(l.actual!.faltan.length, 9, "el que pagó de menos sigue faltando");
  assert.equal(l.actual!.faltan.find((g) => g.lugar === "l1")!.resta, 1);
  const celda = (lugar: string, turno: number) => l.matriz.find((f) => f.lugar === lugar)!.celdas[turno - 1]!;
  assert.equal(celda("l2", 1).estado, "tarde", "pagó después del día del turno");
  assert.equal(celda("l3", 1).estado, "parcial");
  assert.equal(celda("l4", 1).estado, "falta");
  assert.equal(celda("l4", 2).estado, "no_toca");
});

test("lo tuyo: lo que llevas, lo que falta, tu turno y lo que queda después de cobrar", () => {
  const ls = lugares(["Ana", "Beto", "Tú", "Dani"], 2);
  const todos = (turno: number, fecha: string) => ls.map((l) => paga(l.id, turno, fecha));
  const t = { aportacion: 100_000, frecuencia: "semanal" as const, primera_fecha: "2027-01-01" };
  const l = leerTanda(t, ls, [...todos(1, "2027-01-01"), ...todos(2, "2027-01-08")], "2027-01-09");
  assert.equal(l.turno_actual, 1);
  const mio = l.mio!;
  assert.equal(mio.pones_en_total, 400_000);
  assert.equal(mio.recibes_en_total, 400_000);
  assert.equal(mio.puesto, 200_000);
  assert.equal(mio.pagos_hechos, 2);
  assert.equal(mio.falta_por_poner, 200_000);
  assert.deepEqual(mio.siguiente_pago, { turno: 3, fecha: "2027-01-15", lugar: "l3", resta: 100_000 });
  assert.deepEqual(mio.tu_turno, { numero: 3, fecha: "2027-01-15", lugar: "l3", monto: 400_000, ya_toca: false });
  assert.deepEqual(mio.despues_de_cobrar, { pagos: 1, monto: 100_000, hasta: "2027-01-22" });
  assert.equal(mio.saldo_con_la_tanda, 200_000);
});

test("quien tiene dos números pone dos veces en cada turno y cobra dos veces", () => {
  const ls = lugares(["Ana", "Beto", "Ana"], 0).map((x, i) => ({ ...x, tuyo: i !== 1 }));
  const l = leerTanda({ aportacion: 50_000, frecuencia: "quincenal", primera_fecha: "2027-01-15" }, ls, [], "2027-01-01");
  assert.equal(l.pozo, 150_000);
  assert.equal(l.mio!.lugares.length, 2);
  assert.equal(l.mio!.pones_en_total, 300_000);
  assert.equal(l.mio!.recibes_en_total, 300_000);
  assert.equal(l.mio!.pagos_en_total, 6);
});

test("una tanda con todos los turnos entregados está terminada", () => {
  const ls = lugares(["Ana", "Beto"]).map((x) => ({ ...x, entregado: "2027-01-01" }));
  const l = leerTanda({ aportacion: 100, frecuencia: "semanal", primera_fecha: "2027-01-01" }, ls, [], "2027-02-01");
  assert.equal(l.terminada, true);
  assert.equal(l.actual, null);
  assert.equal(l.turno_actual, null);
});

test("el orden solo cambia entre turnos que no se han entregado", () => {
  const ls = lugares(["Ana", "Beto", "Cata", "Dani"]).map((x) => (x.numero === 1 ? { ...x, entregado: "2027-01-01" } : x));
  assert.equal(vecinoParaCambiar(ls, "l1", "bajar"), null, "uno entregado no se mueve");
  assert.equal(vecinoParaCambiar(ls, "l2", "subir"), null, "nadie pasa al que ya recibió");
  assert.deepEqual(vecinoParaCambiar(ls, "l2", "bajar"), { a: "l2", b: "l3" });
  assert.equal(vecinoParaCambiar(ls, "l4", "bajar"), null);
});

test("si solo participas, un turno ajeno cuenta como recibido cuando pasa su día; el tuyo, cuando lo cobras", () => {
  const ls = lugares(["Ana", "Beto", "Tú", "Dani"], 2);
  const t = { aportacion: 100_000, frecuencia: "semanal" as const, primera_fecha: "2027-01-01", rol: "participo" as const };
  const l = leerTanda(t, ls, [], "2027-01-09");
  assert.deepEqual(l.turnos.map((x) => x.estado), ["recibio", "recibio", "actual", "espera"], "tu turno sigue por cobrar aunque ya pasó el de los demás");
  assert.equal(l.turno_actual, 3);
  const cobrado = leerTanda(t, ls.map((x) => (x.tuyo ? { ...x, entregado: "2027-01-15" } : x)), [], "2027-01-16");
  assert.equal(cobrado.turno_actual, 4, "el último turno de otra persona sigue en curso hasta que pase su día");
  const cobrada = ls.map((x) => (x.tuyo ? { ...x, entregado: "2027-01-15" } : x));
  assert.equal(leerTanda(t, cobrada, [], "2027-01-23").terminada, false, "te faltan pagos tuyos: no está terminada aunque pasara el día del último turno");
  const pagos = [1, 2, 3, 4].map((turno) => paga("l3", turno, "2027-01-01"));
  assert.equal(leerTanda(t, cobrada, pagos, "2027-01-23").terminada, true);
  assert.equal(leerTanda(t, ls, pagos, "2027-01-23").terminada, false, "y sin cobrar tu turno, tampoco");
});
