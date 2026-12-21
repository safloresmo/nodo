import assert from "node:assert/strict";
import { test } from "node:test";
import { type Condicion, type Dia, porcientoAMillonesimas, simular, sumar, tramoATexto, tramosDeTexto, validarTramos, vigente } from "../src/rendimientos.ts";

// El motor del rendimiento, con los ejemplos calculados a mano (E1 a E9): cifras inventadas, en centavos.
// Cuenta por tramos: 13 % hasta $25,000, 7 % hasta $1,000,000 y 4.50 % arriba; base 360; retención 0.90 % en 2026 y 0.68 % en 2027.

const cond = (extra: Partial<Condicion> = {}): Condicion => ({ desde: "2026-12-01", tramos: tramosDeTexto(["2500000:13", "100000000:7", ":4.5"]), base_dias: 360, tope_aportacion: null, retiene: true, exento_hasta: null, ...extra });
const reglas = [
  { desde: "2026-01-01", tasa: porcientoAMillonesimas("0.9") },
  { desde: "2027-01-01", tasa: porcientoAMillonesimas("0.68") },
];
const deposito = (fecha: string, importe: number) => ({ fecha, importe });
const pesos = (c: number) => (c / 100).toFixed(2);
/** El saldo al cerrar un día: con lo que se pagó y retuvo ese día. */
const cierre = (d: Dia) => d.saldo + d.interes - d.retencion;
const dia = (d: Dia) => `${pesos(d.interes)}/${pesos(d.retencion)}/${pesos(cierre(d))}`;

test("E1 a E3: un día debajo del tramo, justo en él y arriba, con el interés truncado y la retención sobre el capital", () => {
  const un = (saldo: number) => simular({ flujos: [deposito("2026-12-14", saldo)], condiciones: [cond()], reglas, hasta: "2026-12-14" })[0]!;
  // 2,000,000 × 0.13 / 360 = 722.2222 c; 2,000,000 × 0.009 / 365 = 49.3151 c
  assert.deepEqual([un(2000000).interes, un(2000000).retencion], [722, 49]);
  // 902.7778 c y 61.6438 c
  assert.deepEqual([un(2500000).interes, un(2500000).retencion], [902, 61]);
  // 25,000 al 13 % + 75,000 al 7 % = 2,361.1111 c (se trunca la suma, no cada tramo) y 246.5753 c
  assert.deepEqual([un(10000000).interes, un(10000000).retencion], [2361, 246]);
});

test("E3 en 2027: la retención baja a 0.68 % (186.3014 c)", () => {
  const d = simular({ flujos: [deposito("2027-01-10", 10000000)], condiciones: [cond()], reglas, hasta: "2027-01-10" })[0]!;
  assert.deepEqual([d.interes, d.retencion], [2361, 186]);
});

test("E4: diciembre completo con $100,000.00, día a día con residuos", () => {
  const d = simular({ flujos: [deposito("2026-12-01", 10000000)], condiciones: [cond()], reglas, hasta: "2026-12-31" });
  const t = sumar(d, "2026-12-01", "2026-12-31");
  assert.equal(d.length, 31);
  assert.deepEqual([pesos(t.bruto), pesos(t.retencion), pesos(cierre(d.at(-1)!))], ["733.85", "76.68", "100657.17"]);
});

test("E5: cuenta con tope de aportación: $25,000 al 13 % sin retención llegan a $26,669.03 y lo generado sigue rindiendo", () => {
  const conTope = cond({ tramos: tramosDeTexto([":13"]), tope_aportacion: 2500000, retiene: false });
  const d = simular({ flujos: [deposito("2026-12-01", 2500000)], condiciones: [conTope], reglas, hasta: "2028-11-30" });
  assert.equal(pesos(cierre(d[178]!)), "26669.03");
  assert.equal(pesos(cierre(d[364]!)), "28521.48");
  assert.equal(pesos(cierre(d[729]!)), "32538.99");
  assert.ok(d.every((x) => x.retencion === 0));
});

test("E6: un cambio de tasa a mitad de mes capturado tarde rige desde su fecha y el pasado no cambia", () => {
  const c13 = cond();
  const c11 = cond({ desde: "2026-12-16", tramos: tramosDeTexto(["2500000:11", "100000000:7", ":4.5"]) });
  const corre = (condiciones: Condicion[]) => simular({ flujos: [deposito("2026-12-14", 2000000)], condiciones, reglas, hasta: "2026-12-19" });
  const antes = corre([c13]);
  const despues = corre([c13, c11]);
  assert.deepEqual(antes.map(dia), ["7.22/0.49/20006.73", "7.22/0.49/20013.46", "7.23/0.49/20020.20", "7.23/0.50/20026.93", "7.23/0.49/20033.67", "7.23/0.50/20040.40"]);
  assert.deepEqual(despues.map(dia), ["7.22/0.49/20006.73", "7.22/0.49/20013.46", "6.12/0.49/20019.09", "6.11/0.50/20024.70", "6.12/0.49/20030.33", "6.12/0.50/20035.95"]);
  assert.equal(pesos(sumar(antes, "2026-12-14", "2026-12-19").neto), "40.40");
  assert.equal(pesos(sumar(despues, "2026-12-14", "2026-12-19").neto), "35.95");
  // «Desde el 16 de diciembre el estimado baja $4.45»
  assert.equal(pesos(sumar(antes, "2026-12-16", "2026-12-19").neto - sumar(despues, "2026-12-16", "2026-12-19").neto), "4.45");
});

test("E7: un retiro: solo rinde lo que queda al final del día", () => {
  const d = simular({ flujos: [deposito("2026-12-14", 10000000), deposito("2026-12-15", -8000000)], condiciones: [cond()], reglas, hasta: "2026-12-15" });
  assert.deepEqual(d.map(dia), ["23.61/2.46/100021.15", "7.23/0.49/20027.89"]);
});

test("E8: año bisiesto: 366 días de interés (base 360) y de retención (base 365)", () => {
  const c = cond({ desde: "2027-01-01" });
  const rs = [{ desde: "2026-01-01", tasa: porcientoAMillonesimas("0.68") }];
  const anio = (inicio: string, fin: string) => {
    const d = simular({ flujos: [deposito(inicio, 2500000)], condiciones: [c], reglas: rs, hasta: fin });
    const t = sumar(d, inicio, fin);
    return [d.length, pesos(t.bruto), pesos(t.retencion), pesos(cierre(d.at(-1)!))];
  };
  assert.deepEqual(anio("2027-01-01", "2027-12-31"), [365, "3408.12", "180.82", "28227.30"]);
  assert.deepEqual(anio("2028-01-01", "2028-12-31"), [366, "3417.78", "181.35", "28236.43"]);
});

test("E9: la exención: el capital exento no se retiene (5 UMA = $213,973.20)", () => {
  const exenta = cond({ desde: "2026-01-01", tramos: tramosDeTexto([":6.25"]), exento_hasta: 21397320 });
  const d = simular({ flujos: [deposito("2026-12-14", 25000000)], condiciones: [exenta], reglas, hasta: "2026-12-14" })[0]!;
  // 25,000,000 × 0.0625 / 360 = 4,340.2778 c; (25,000,000 − 21,397,320) × 0.009 / 365 = 88.8332 c
  assert.deepEqual([d.interes, d.retencion], [4340, 88]);
});

test("el residuo acumulado: con un saldo de $1.00 al 13 %, el primer centavo se paga el día 28", () => {
  // 100 × 0.13 / 360 = 0.03611 c por día: 27 días suman 0.975 c y 28 suman 1.011 c
  const d = simular({ flujos: [deposito("2026-12-01", 100)], condiciones: [cond({ retiene: false })], reglas, hasta: "2026-12-31" });
  assert.deepEqual(d.filter((x) => x.interes > 0).map((x) => x.fecha), ["2026-12-28"]);
  assert.ok(d.slice(0, 27).every((x) => x.interes === 0));
});

test("la retención nunca pasa del interés: con una tasa de 0.5 % y retención de 0.9 %, el neto es cero y no negativo", () => {
  const c = cond({ tramos: tramosDeTexto([":0.5"]) });
  const d = simular({ flujos: [deposito("2026-12-01", 10000000)], condiciones: [c], reglas, hasta: "2026-12-30" });
  assert.ok(d.every((x) => x.retencion <= x.interes));
  assert.ok(d.some((x) => x.retencion > 0));
  const t = sumar(d, "2026-12-01", "2026-12-30");
  assert.ok(t.neto >= 0 && t.retencion <= t.bruto);
});

test("sin condiciones o sin saldo no hay rendimiento; antes de la primera condición solo se acumula el saldo", () => {
  assert.deepEqual(simular({ flujos: [deposito("2026-12-01", 1000)], condiciones: [], reglas, hasta: "2026-12-31" }), []);
  assert.deepEqual(simular({ flujos: [], condiciones: [cond()], reglas, hasta: "2026-12-31" }), []);
  const d = simular({ flujos: [deposito("2026-11-01", 2000000)], condiciones: [cond()], reglas, hasta: "2026-12-02" });
  assert.equal(d[0]!.fecha, "2026-12-01");
  assert.equal(d[0]!.saldo, 2000000);
});

test("una condición futura no rige hoy y una pasada rige desde su día", () => {
  const lista = [{ desde: "2026-12-01" }, { desde: "2027-01-01" }, { desde: "2026-06-01" }];
  assert.equal(vigente(lista, "2026-05-31"), undefined);
  assert.equal(vigente(lista, "2026-12-14")?.desde, "2026-12-01");
  assert.equal(vigente(lista, "2027-01-01")?.desde, "2027-01-01");
});

test("tasas y tramos: porcentajes exactos, tramos ordenados y solo el último abierto", () => {
  assert.equal(porcientoAMillonesimas("13"), 130000);
  assert.equal(porcientoAMillonesimas(0.9), 9000);
  assert.equal(porcientoAMillonesimas("7.2525"), 72525);
  assert.equal(porcientoAMillonesimas(100), 1000000);
  for (const mala of ["100.0001", "-1", "abc", "1e-7", "13.12345", ""]) assert.throws(() => porcientoAMillonesimas(mala), /tasa/, mala);
  assert.deepEqual(tramosDeTexto(["2500000:13", ":4.5"]).map(tramoATexto), ["2500000:13", ":4.5"]);
  assert.throws(() => validarTramos([]), /al menos un tramo/);
  assert.throws(() => tramosDeTexto([":13", "100:7"]), /último/);
  assert.throws(() => tramosDeTexto(["500:13", "500:7"]), /ordenados/);
  assert.throws(() => tramosDeTexto(["500:13", "100:7"]), /ordenados/);
  assert.throws(() => tramosDeTexto(["500-13"]), /centavos:porcentaje/);
});

test("un tramo cerrado al final: lo que pasa de su tope no rinde", () => {
  const d = simular({ flujos: [deposito("2026-12-14", 10000000)], condiciones: [cond({ tramos: tramosDeTexto(["2500000:13"]), retiene: false })], reglas, hasta: "2026-12-14" });
  assert.equal(d[0]!.interes, 902);
});
