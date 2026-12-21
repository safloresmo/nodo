import assert from "node:assert/strict";
import { test } from "node:test";
import { centsToPesos, formatMoney, isCents, pesosToCents } from "../src/money.ts";

test("pesos a centavos acepta números y textos con símbolo y separadores", () => {
  assert.equal(pesosToCents("$1,234.56"), 123456);
  assert.equal(pesosToCents(" MXN 10 "), 1000);
  assert.equal(pesosToCents("10 USD"), 1000);
  assert.equal(pesosToCents("1.234,56"), 123456);
  assert.equal(pesosToCents("1 234,50"), 123450);
  assert.equal(pesosToCents("10,000,000"), 1000000000);
  assert.equal(pesosToCents(0.5), 50);
  assert.equal(pesosToCents(161), 16100);
  assert.equal(pesosToCents("120.5"), 12050);
  assert.equal(pesosToCents("0"), 0);
});

test("tres cifras tras un solo separador son millares; con dos son decimales", () => {
  assert.equal(pesosToCents("1.234"), 123400);
  assert.equal(pesosToCents("1,234"), 123400);
  assert.equal(pesosToCents("1,50"), 150);
});

test("el signo se acepta antes o después del símbolo y -0 no existe", () => {
  assert.equal(pesosToCents("-5"), -500);
  assert.equal(pesosToCents("$-5.25"), -525);
  assert.equal(pesosToCents("-$5.25"), -525);
  assert.equal(pesosToCents(-0.01), -1);
  assert.equal(Object.is(pesosToCents("-0"), 0), true);
});

test("el dinero con más de 2 decimales o sin sentido se rechaza", () => {
  const malos: unknown[] = [10.005, 0.001, 1 / 3, 0.1 + 0.2, 1.005, NaN, Infinity, -Infinity, "abc", "NaN", "Infinity", "-Infinity", "1e2", "1e999", "10.5.5", "$abc", "--5", "$", "", "  ", null, undefined, {}, [10], true, 1e21, "1,2345", "12,34,567"];
  for (const malo of malos) assert.equal(pesosToCents(malo), null, String(malo));
});

test("un monto que no cabe en un entero seguro se rechaza", () => {
  assert.equal(pesosToCents("90071992547409.92"), null);
  assert.equal(pesosToCents("1" + "0".repeat(30)), null);
  assert.equal(pesosToCents("90071992547409.91"), 9007199254740991);
});

test("centavos a pesos es exacto, sin flotantes", () => {
  assert.equal(centsToPesos(123456), "1234.56");
  assert.equal(centsToPesos(5), "0.05");
  assert.equal(centsToPesos(-150), "-1.50");
  assert.equal(centsToPesos(0), "0.00");
  for (const malo of [1.5, NaN, Infinity, 1e21]) assert.throws(() => centsToPesos(malo), RangeError);
});

test("los centavos son un entero seguro", () => {
  for (const malo of [0.5, NaN, Infinity, "10", null, 2 ** 53]) assert.equal(isCents(malo), false, String(malo));
  assert.equal(isCents(-300), true);
});

test("formatear para mostrar", () => {
  assert.equal(formatMoney(123456, "MXN"), "$1,234.56 MXN");
  assert.equal(formatMoney(100000000, "USD"), "$1,000,000.00 USD");
  assert.equal(formatMoney(-5, "MXN"), "-$0.05 MXN");
  assert.equal(formatMoney(0, "MXN"), "$0.00 MXN");
});
