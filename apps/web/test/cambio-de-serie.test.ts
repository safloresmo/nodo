import assert from "node:assert/strict";
import { test } from "node:test";
import { cambioDeSerie, numero } from "../src/lib/formato.ts";

test("cambioDeSerie: parte del primer punto distinto de cero y pone el año de otro año", () => {
  const s = [{ fecha: "2020-07-01", valor: 0 }, { fecha: "2020-08-01", valor: 10000 }, { fecha: "2020-09-01", valor: 13000 }];
  assert.equal(cambioDeSerie(s, "dinero", "MXN"), "Subió $30.00 MXN desde el sáb 1 ago 2020");
  assert.equal(cambioDeSerie([{ fecha: "2020-07-01", valor: 0 }, { fecha: "2020-08-01", valor: 0 }], "dinero"), null);
  assert.equal(cambioDeSerie([{ fecha: "2020-07-01", valor: 5 }, { fecha: "2020-08-01", valor: 5 }], "numero"), "Sin cambio desde el mié 1 jul 2020");
});

test("numero: el negativo lleva el signo menos", () => {
  assert.equal(numero(-0.29), "−0.29");
  assert.equal(numero(4.8), "4.8");
});
