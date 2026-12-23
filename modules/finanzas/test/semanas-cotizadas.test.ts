import assert from "node:assert/strict";
import { test } from "node:test";
import { type DatosDeConstancia, type PeriodoDeEntrada, type ReglaDeEntrada, lecturaDeSemanas, problemaDePeriodo, reglaDe, reglaPisada, semanasDeUnPeriodo, semanasTotales } from "../src/semanas-cotizadas.ts";

// Cálculo puro de semanas cotizadas: cifras inventadas y redondas, calculadas a mano.
const HOY = "2026-12-22";
let n = 0;
const p = (desde: string, hasta: string | null, nombre = `Patrón ${++n}`): PeriodoDeEntrada => ({ id: `p${n}`, nombre, desde, hasta });
const sinDatos: DatosDeConstancia = { total: null, constancia_fecha: null, descontadas: null, reintegradas: null, regimen: null, nacimiento: null };
const regla = (regimen: "ley73" | "ley97", desde: number, hasta: number | null, semanas: number): ReglaDeEntrada => ({ id: `r${desde}${regimen}`, regimen, desde_ejercicio: desde, hasta_ejercicio: hasta, semanas, fundamento: "f", fuente: "s", comprobada: null });
const lee = (periodos: PeriodoDeEntrada[], datos: Partial<DatosDeConstancia> | null = null, reglas: ReglaDeEntrada[] = []) => lecturaDeSemanas({ periodos, datos: datos ? { ...sinDatos, ...datos } : null, reglas }, HOY);

test("periodos que se enciman: una semana no cuenta dos veces", () => {
  const a = p("2020-01-01", "2020-01-28");
  const b = p("2020-01-15", "2020-02-11");
  assert.equal(semanasDeUnPeriodo(a, HOY) + semanasDeUnPeriodo(b, HOY), 8);
  assert.equal(semanasTotales([a, b], HOY), 6);
  assert.equal(semanasTotales([b, a], HOY), 6, "el orden no cambia nada");
  const l = lee([a, b]);
  assert.equal(l.nodo.semanas, 6);
  assert.equal(l.periodos.reduce((x, y) => x + y.semanas, 0), 6, "las semanas de cada periodo suman el total");
  assert.equal(l.periodos.find((x) => x.id === b.id)!.dias_encimados, 14);
  assert.match(l.avisos.join(" "), /se encima/);
});

test("periodos contiguos no dejan laguna ni cuentan de más", () => {
  const l = lee([p("2020-01-01", "2020-01-14"), p("2020-01-15", "2020-01-28")]);
  assert.equal(l.nodo.semanas, 4);
  assert.deepEqual(l.lagunas.filter((x) => !x.sigue), []);
});

test("un periodo de un día no suma una semana, pero tampoco falla", () => {
  assert.equal(semanasDeUnPeriodo({ desde: "2020-03-03", hasta: "2020-03-03" }, HOY), 0);
  assert.equal(lee([p("2020-03-03", "2020-03-03")]).nodo.semanas, 0);
});

test("un periodo abierto cuenta hasta hoy", () => {
  const l = lee([p("2026-12-01", null)]);
  assert.equal(l.nodo.semanas, 3); // 22 días
  assert.equal(l.periodos[0]!.abierto, true);
  assert.deepEqual(l.lagunas, [], "abierto hoy: nada sin cotizar");
});

test("un periodo que termina antes de empezar o en el futuro se rechaza", () => {
  assert.match(problemaDePeriodo({ desde: "2020-02-01", hasta: "2020-01-01" }, HOY)!, /antes de empezar/);
  assert.match(problemaDePeriodo({ desde: "2027-01-01", hasta: null }, HOY)!, /después de hoy/);
  assert.match(problemaDePeriodo({ desde: "2026-01-01", hasta: "2027-01-01" }, HOY)!, /después de hoy/);
  assert.equal(problemaDePeriodo({ desde: "2020-01-01", hasta: "2020-01-01" }, HOY), null);
  assert.equal(problemaDePeriodo({ desde: "2020-01-01", hasta: null }, HOY), null);
  // uno malo que llegara al cálculo no cuenta nada
  assert.equal(semanasTotales([p("2020-02-01", "2020-01-01")], HOY), 0);
});

test("cambio de año: se cuenta entero y el tejido pasa por los dos años", () => {
  const l = lee([p("2025-12-15", "2026-01-11")]);
  assert.equal(l.nodo.semanas, 4);
  assert.deepEqual(l.tejido.map((t) => t.anio), [2025, 2026]);
  assert.equal(l.tejido[0]!.casillas.length, 52);
  assert.equal(l.tejido[0]!.semanas + l.tejido[1]!.semanas, 4);
});

test("año bisiesto: 366 días son 52 semanas y el 29 de febrero cuenta", () => {
  assert.equal(semanasDeUnPeriodo({ desde: "2024-01-01", hasta: "2024-12-31" }, HOY), 52);
  assert.equal(semanasDeUnPeriodo({ desde: "2023-01-01", hasta: "2023-12-31" }, HOY), 52);
  assert.equal(semanasDeUnPeriodo({ desde: "2024-02-26", hasta: "2024-03-03" }, HOY), 1);
  assert.equal(semanasDeUnPeriodo({ desde: "2023-02-26", hasta: "2023-03-03" }, HOY), 0);
});

test("lagunas: una de más de tres años se marca; la de hoy corre hasta hoy", () => {
  const l = lee([p("2010-01-04", "2010-12-26"), p("2014-06-02", "2018-06-03"), p("2019-01-07", "2019-12-29", "Último")]);
  assert.equal(l.lagunas.length, 3);
  const [uno, dos, tres] = l.lagunas;
  assert.equal(uno!.pasa_de_tres_anios, true, "del 27 de diciembre de 2010 al 1 de junio de 2014");
  assert.equal(dos!.pasa_de_tres_anios, false);
  assert.equal(dos!.dias, 217);
  assert.equal(tres!.sigue, true);
  assert.equal(tres!.hasta, HOY);
  assert.equal(tres!.antes, "Último");
  assert.equal(tres!.despues, null);
  assert.equal(tres!.desde, "2019-12-30");
});

test("el número de la constancia ya es neto: no se resta dos veces lo descontado por desempleo", () => {
  const seiscientas30 = [p("2010-01-04", "2022-01-30")]; // 4,410 días: 630 semanas anotadas, brutas
  assert.equal(semanasTotales(seiscientas30, HOY), 630);
  const datos = { total: 600, constancia_fecha: "2026-12-01", descontadas: 50, reintegradas: 20 };
  // 600 netas = 630 brutas − 50 + 20: lleva 600 y cuadra
  const con = lee(seiscientas30, datos);
  assert.equal(con.llevas, 600);
  assert.equal(con.descontadas_netas, 30);
  assert.deepEqual(con.comparacion, { constancia: 600, equivalente: 630, descontadas_netas: 30, nodo: 630, diferencia: 0, cuadra: true, sentido: "igual" });
  // la misma constancia sin periodos
  assert.equal(lee([], datos).llevas, 600);
  // sin constancia, lo anotado es bruto y aquí sí se restan las netas
  assert.equal(lee(seiscientas30, { descontadas: 50, reintegradas: 20 }).llevas, 600);
  assert.equal(lee(seiscientas30, null).llevas, 630);
  // si faltan semanas, el mensaje usa la misma base y dice lo descontado
  const falta = lee([p("2010-01-04", "2022-03-06")], datos); // 635 anotadas
  assert.equal(falta.comparacion!.diferencia, -5);
  assert.match(falta.mensaje_para_el_imss!, /30 semanas descontadas por retiro de desempleo.*equivale a 630.*suman 635.*Me faltarían 5/s);
});

test("descontadas mayores que el total son válidas con constancia; sin ella no bajan de cero", () => {
  const l = lee([], { total: 100, constancia_fecha: "2026-12-01", descontadas: 150, reintegradas: 0 });
  assert.equal(l.llevas, 100, "el total de la constancia ya es neto");
  assert.deepEqual(l.avisos, []);
  const sin = lee([p("2026-11-01", null)], { descontadas: 150 });
  assert.equal(sin.llevas, 0);
  assert.match(sin.avisos.join(" "), /descontadas son más/);
  const m = lee([], { total: 100, constancia_fecha: "2026-12-01", descontadas: 20, reintegradas: 50 });
  assert.equal(m.llevas, 100);
  assert.match(m.avisos.join(" "), /más semanas reintegradas/);
});

test("sin régimen no hay semanas requeridas ni se inventan", () => {
  const l = lee([p("2020-01-06", "2021-01-03")], null, [regla("ley97", 2026, 2026, 875)]);
  assert.equal(l.requeridas, null);
  assert.equal(l.faltan, null);
  assert.equal(l.completas, false);
  assert.match(l.falta.join(" "), /régimen/);
  assert.equal(l.llevas, 52);
});

test("las requeridas dependen del año en que cumples 60, y un año sin regla se dice", () => {
  const reglas = [regla("ley97", 2026, 2026, 875), regla("ley97", 2051, null, 1000)];
  const nace1991 = lee([p("2013-07-01", null)], { regimen: "ley97", nacimiento: 1991 }, reglas);
  assert.equal(nace1991.anio_de_los_60, 2051);
  assert.equal(nace1991.requeridas!.semanas, 1000, "no las 875 de este año");
  assert.equal(nace1991.requeridas!.ejercicio, 2051);
  const nace1980 = lee([p("2013-07-01", null)], { regimen: "ley97", nacimiento: 1980 }, reglas);
  assert.equal(nace1980.ejercicio_de_referencia, 2040, "cumples 60 en 2040");
  assert.equal(nace1980.requeridas, null, "2040 no tiene regla: no se usa la de otro año");
  assert.match(nace1980.falta.join(" "), /2040/);
  assert.deepEqual(nace1980.cuando, { falta_regla: 2040 });
  // quien ya cumplió 60 se mide con este año
  const nace1960 = lee([p("2013-07-01", null)], { regimen: "ley97", nacimiento: 1960 }, reglas);
  assert.equal(nace1960.ejercicio_de_referencia, 2026);
  assert.equal(nace1960.requeridas!.semanas, 875);
  assert.equal(nace1960.edad, 66);
});

test("cuántas faltan y cuándo se juntan, o cuántas sobran y qué pasa el año que sigue", () => {
  const reglas = [regla("ley97", 2026, 2026, 875), regla("ley97", 2027, 2027, 900), regla("ley97", 2028, null, 1000)];
  const faltan = lee([], { total: 600, constancia_fecha: HOY, regimen: "ley97", nacimiento: 1960 }, reglas);
  assert.equal(faltan.faltan, 275);
  assert.equal(faltan.completas, false);
  // 2026: faltan 275 semanas, caería en 2032 (>2026); 2027: 300; 2028+: 1000 → +400 semanas = 2034-08-ish
  assert.deepEqual(faltan.cuando && "anio" in faltan.cuando ? [faltan.cuando.anio, faltan.cuando.requeridas, faltan.cuando.fecha.slice(0, 7)] : null, [2034, 1000, "2034-08"]);
  const sobran = lee([], { total: 910, constancia_fecha: HOY, regimen: "ley97", nacimiento: 1960 }, reglas);
  assert.equal(sobran.completas, true);
  assert.equal(sobran.sobran, 35);
  assert.equal(sobran.faltan, 0);
  assert.deepEqual(sobran.siguiente_anio, { ejercicio: 2027, semanas: 900, las_cumples: true });
});

test("la Ley 73 pide lo suyo, aparte de la Ley 97", () => {
  const reglas = [regla("ley73", 1997, null, 500), regla("ley97", 2026, 2026, 875)];
  assert.equal(reglaDe(reglas, "ley73", 2026)!.semanas, 500);
  assert.equal(reglaDe(reglas, "ley97", 2026)!.semanas, 875);
  assert.equal(reglaDe(reglas, "ley97", 2027), null);
  assert.equal(reglaPisada(reglas, { regimen: "ley97", desde_ejercicio: 2026, hasta_ejercicio: 2030 })!.id, "r2026ley97");
  assert.equal(reglaPisada(reglas, { regimen: "ley97", desde_ejercicio: 2027, hasta_ejercicio: 2027 }), null);
  assert.ok(reglaPisada(reglas, { regimen: "ley73", desde_ejercicio: 2030, hasta_ejercicio: null }));
});

test("constancia con menos semanas que lo anotado: no cuadra, con el mensaje para pedir la aclaración", () => {
  const l = lee([p("2020-01-06", "2021-01-03", "Imprenta de Ejemplo")], { total: 40, constancia_fecha: "2021-01-31" });
  assert.deepEqual(l.comparacion, { constancia: 40, equivalente: 40, descontadas_netas: 0, nodo: 52, diferencia: -12, cuadra: false, sentido: "nodo_suma_mas" });
  assert.match(l.mensaje_para_el_imss!, /reconoce 40 semanas.*suman 52.*Me faltarían 12/s);
  assert.match(l.mensaje_para_el_imss!, /Imprenta de Ejemplo: del 6 de enero de 2020 al 3 de enero de 2021/);
  assert.doesNotMatch(l.mensaje_para_el_imss!, /CURP|seguro social \d/i);
  assert.equal(l.llevas, 40, "mientras no lo reconozca el IMSS, cuenta lo que dice la constancia");
  assert.equal(l.llevas_de, "constancia");
});

test("constancia con más semanas que lo anotado: no cuadra y no hay mensaje; con una de diferencia sí cuadra", () => {
  const mas = lee([p("2020-01-06", "2021-01-03")], { total: 60, constancia_fecha: "2021-01-31" });
  assert.equal(mas.comparacion!.sentido, "constancia_suma_mas");
  assert.equal(mas.comparacion!.cuadra, false);
  assert.equal(mas.mensaje_para_el_imss, null);
  const casi = lee([p("2020-01-06", "2021-01-03")], { total: 53, constancia_fecha: "2021-01-31" });
  assert.equal(casi.comparacion!.cuadra, true);
  assert.equal(casi.comparacion!.sentido, "igual");
});

test("lo anotado después de la fecha de la constancia se suma, y lo anterior se compara solo contra ella", () => {
  const l = lee([p("2020-01-06", "2021-01-03"), p("2026-12-01", null)], { total: 52, constancia_fecha: "2021-01-03" });
  assert.equal(l.comparacion!.nodo, 52);
  assert.equal(l.comparacion!.cuadra, true);
  assert.equal(l.llevas, 55);
});

test("constancia sin fecha, o fecha sin semanas: se avisa y no se compara", () => {
  const l = lee([p("2020-01-06", "2021-01-03")], { total: 52 });
  assert.equal(l.constancia, null);
  assert.equal(l.comparacion, null);
  assert.match(l.avisos.join(" "), /juntas/);
  assert.equal(l.llevas, 52, "sin constancia se usa lo anotado");
  assert.equal(l.llevas_de, "periodos");
});

test("vacío: nada que calcular", () => {
  const l = lee([]);
  assert.equal(l.vacio, true);
  assert.equal(l.llevas, null);
  assert.deepEqual(l.tejido, []);
  assert.equal(l.estimado, true);
});

test("el tejido de 30 años (unas 1,500 semanas) sale en 31 renglones de 52 casillas y rápido", () => {
  const periodos = [p("1996-01-01", "2005-12-31"), p("2007-01-01", "2012-12-31"), p("2013-01-07", "2026-12-20")];
  const t0 = performance.now();
  const l = lee(periodos);
  assert.ok(performance.now() - t0 < 200);
  assert.equal(l.tejido.length, 31);
  assert.ok(l.tejido.every((t) => t.casillas.length === 52));
  assert.ok(l.nodo.semanas > 1500);
  assert.match(l.tejido.at(-1)!.casillas, /_$/, "las casillas que aún no llegan quedan aparte");
});
