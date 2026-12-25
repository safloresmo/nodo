import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recurrente, Reg } from "../src/leer.ts";
import { suscripciones } from "../src/suscripciones.ts";

const HOY = "2026-12-23";
const f = (id: string, nombre: string, monto: number | null, frecuencia: Recurrente["frecuencia"], extra: Partial<Recurrente> = {}): Reg<Recurrente> => ({
  id,
  version: 1,
  d: { nombre, monto, moneda: "MXN", frecuencia, dia: null, siguiente_fecha: "2026-12-25", cuenta: null, categoria: null, estado: "activo", ...extra },
});
const ver = (r: Reg<Recurrente>[], subieron: { recurrente: string; antes: number; ahora: number }[] = []) => suscripciones({ recurrentes: r, categorias: [] }, HOY, subieron);

test("cada cargo trae su equivalente al mes y al año y cuántas veces cae en los próximos doce meses", () => {
  const por = Object.fromEntries(ver([f("m", "Netflix", 20_000, "mensual"), f("a", "Dominio", 24_000, "anual", { siguiente_fecha: "2027-03-10" }), f("q", "Gimnasio", 10_000, "quincenal", { siguiente_fecha: "2026-12-15" })]).map((x) => [x.registro, x]));
  assert.deepEqual([por.q!.al_anio, por.q!.al_mes], [240_000, 20_000]);
  assert.deepEqual([por.a!.al_anio, por.a!.al_mes], [24_000, 2_000]);
  assert.deepEqual([por.m!.al_anio, por.m!.al_mes], [240_000, 20_000]);
  // quincenal: el 15 y el 31 de diciembre, luego el 15 y el último de cada mes: 24 al año
  assert.equal(por.q!.cobros.reduce((s, x) => s + x, 0), 24);
  const mensual = ver([f("m", "Netflix", 20_000, "mensual")])[0]!;
  assert.deepEqual(mensual.cobros, Array(12).fill(1));
  const anual = ver([f("a", "Dominio", 24_000, "anual", { siguiente_fecha: "2027-03-10" })])[0]!;
  assert.deepEqual(anual.cobros, [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test("un cargo que termina deja de caer y uno terminado no sale; la subida de precio se copia", () => {
  const r = ver([f("t", "Revista", 10_000, "mensual", { termina: "2027-02-28" }), f("x", "Viejo", 10_000, "mensual", { termina: "2026-12-01" }), f("s", "Spotify", 12_900, "mensual")], [{ recurrente: "s", antes: 11_900, ahora: 12_900 }]);
  assert.deepEqual(r.map((x) => x.nombre).sort(), ["Revista", "Spotify"]);
  assert.deepEqual(r.find((x) => x.registro === "t")!.cobros, [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(r.find((x) => x.registro === "s")!.subio, { antes: 11_900, ahora: 12_900 });
});

test("lo de la casa (luz, renta) no cuenta como suscripción, lo demás sí; sin monto no suma", () => {
  const r = ver([f("l", "Luz CFE", 50_000, "mensual"), f("r", "Renta", 700_000, "mensual"), f("n", "Netflix", 20_000, "mensual"), f("v", "Algo", null, "mensual")]);
  assert.deepEqual(r.filter((x) => x.es_suscripcion).map((x) => x.nombre), ["Netflix", "Algo"]);
  assert.equal(r.find((x) => x.registro === "v")!.al_anio, 0);
});

const total = (c: { cobros: number[] }) => c.cobros.reduce((a, x) => a + x, 0);

test("lo que se paga en doce meses es la suma real de los cobros: lo que termina a mitad suma menos que un año", () => {
  // Netflix termina el 28 de febrero: caen el 28 de dic, el 28 de ene y el 28 de feb
  const r = ver([f("n", "Netflix", 30_000, "mensual", { siguiente_fecha: "2026-12-28", termina: "2027-02-28" })])[0]!;
  assert.deepEqual(r.cobros, [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(r.en_12_meses, 90_000);
  // el equivalente mensual de hoy no cambia: es lo que cuesta ahora, no lo que costará todo el año
  assert.equal(r.al_mes, 30_000);
});

test("anual, semanal y quincenal cuentan las caídas reales del calendario", () => {
  const anual = ver([f("a", "Dominio", 24_000, "anual", { siguiente_fecha: "2027-03-10" })])[0]!;
  assert.equal(anual.en_12_meses, 24_000);
  // la semana de verdad: del 25 de dic de 2026 al 30 de nov de 2027, un viernes tras otro
  let n = 0;
  for (let t = Date.parse("2026-12-25T00:00:00Z"); t <= Date.parse("2027-11-30T00:00:00Z"); t += 7 * 86_400_000) n++;
  const semanal = ver([f("s", "Semanal", 1_000, "semanal", { siguiente_fecha: "2026-12-25" })])[0]!;
  assert.equal(total(semanal), n);
  assert.equal(n, 49); // la ventana no es un año completo: empieza el 25 de diciembre
  assert.equal(semanal.en_12_meses, n * 1_000);
  const quincenal = ver([f("q", "Quincena", 5_000, "quincenal", { siguiente_fecha: "2026-12-15" })])[0]!;
  assert.equal(total(quincenal), 24);
  assert.equal(quincenal.en_12_meses, 120_000);
});

test("un cobro atrasado cuenta este mes y otra moneda trae su propio total", () => {
  const atrasada = ver([f("t", "Atrasada", 10_000, "mensual", { siguiente_fecha: "2026-11-20" })])[0]!;
  // el de noviembre sigue pendiente y cae ahora; luego uno por mes hasta noviembre de 2027
  assert.deepEqual(atrasada.cobros, [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(atrasada.en_12_meses, 130_000);
  const dolares = ver([f("d", "Cloud", 1_000, "mensual", { moneda: "USD", siguiente_fecha: "2026-12-28" })])[0]!;
  assert.equal(dolares.moneda, "USD");
  assert.equal(dolares.en_12_meses, 12_000);
});

test("cada cobro trae su día exacto: el 31 cae al último día de los meses cortos y un atraso de meses atrás cuenta como de hoy", () => {
  const m = ver([f("m", "Gimnasio", 10_000, "mensual", { siguiente_fecha: "2026-12-31", dia: 31 })])[0]!;
  assert.deepEqual(m.fechas.slice(0, 3), ["2026-12-31", "2027-01-31", "2027-02-28"]);
  assert.equal(m.fechas.length, 12);
  const a = ver([f("a", "Dominio", 24_000, "anual", { siguiente_fecha: "2027-03-10" })])[0]!;
  assert.deepEqual(a.fechas, ["2027-03-10"]);
  const atrasado = ver([f("t", "Atrasado", 10_000, "mensual", { siguiente_fecha: "2026-11-20" })])[0]!;
  assert.equal(atrasado.fechas[0], HOY);
  assert.equal(atrasado.fechas[1], "2026-12-20");
});
