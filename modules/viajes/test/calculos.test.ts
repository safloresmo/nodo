import assert from "node:assert/strict";
import { test } from "node:test";
import { avisosDeDocumentos, diasDelViaje, faseDe, listaSugerida, presupuestoDe, sumarMeses } from "../src/calculos.ts";

const v = { id: "v", destino: "Oaxaca", pais: null, salida: "2027-02-10", regreso: "2027-02-15", estado: "Planeando", tipo_destino: null, moneda: "MXN", presupuesto: 100000, nota: null };

test("la fase sale de las fechas y del estado", () => {
  assert.equal(faseDe({ ...v, salida: null, regreso: null, estado: "Soñado" }, "2027-02-01"), "sonado");
  assert.equal(faseDe(v, "2027-02-09"), "por_venir");
  assert.equal(faseDe(v, "2027-02-10"), "en_curso");
  assert.equal(faseDe(v, "2027-02-15"), "en_curso");
  assert.equal(faseDe(v, "2027-02-16"), "pasado");
  assert.equal(faseDe({ ...v, estado: "Hecho" }, "2027-02-01"), "pasado");
  assert.equal(diasDelViaje(v), 6);
});

test("sumar meses respeta el fin de mes", () => {
  assert.equal(sumarMeses("2027-02-15", 6), "2027-08-15");
  assert.equal(sumarMeses("2027-08-31", 6), "2028-02-29");
});

test("la vigencia: antes del regreso, menos de 6 meses, de sobra, y sin fechas no hay nada que decir", () => {
  const doc = (vence: string) => [{ tipo: "pasaporte" as const, nombre: "P", vence }];
  assert.deepEqual(avisosDeDocumentos(v, doc("2027-02-14")).map((a) => a.cuando), ["antes_del_regreso"]);
  assert.deepEqual(avisosDeDocumentos(v, doc("2027-08-14")).map((a) => a.cuando), ["menos_de_6_meses"]);
  assert.deepEqual(avisosDeDocumentos(v, doc("2027-08-15")), []);
  assert.deepEqual(avisosDeDocumentos({ salida: null, regreso: null }, doc("2020-01-01")), []);
  assert.deepEqual(avisosDeDocumentos({ ...v, pais: "México" }, doc("2020-01-01")), [], "dentro de México no hace falta");
  assert.equal(avisosDeDocumentos({ ...v, pais: "Portugal" }, doc("2027-02-14"))[0]!.texto, "Tu pasaporte vence el 14 de febrero de 2027, antes de que regreses.");
});

test("el presupuesto no mezcla monedas y la lista sugerida es corta y sin repetidos", () => {
  const g = (monto: number, moneda: string) => ({ id: String(monto), viaje: "v", concepto: "x", categoria: "Comida", monto, moneda, fecha: "2027-02-10" });
  const p = presupuestoDe(v, [g(30000, "MXN"), g(5000, "USD"), g(20000, "MXN")]);
  assert.deepEqual([p.gastado, p.queda, p.otras_monedas], [50000, 50000, [{ moneda: "USD", monto: 5000 }]]);
  assert.equal(presupuestoDe({ ...v, presupuesto: null }, []).queda, null);
  const l = listaSugerida(6, "Nieve");
  assert.ok(l.length <= 14 && new Set(l.map((x) => x.cosa)).size === l.length);
  assert.equal(l.find((x) => x.cosa === "Camisetas")?.cantidad, 6);
  assert.ok(listaSugerida(null, null).length >= 8);
});
