import assert from "node:assert/strict";
import { test } from "node:test";
import { MARCAS } from "@nodo/core";
import { colorDeCuenta, legibleConBlanco, porBanco } from "../src/finanzas/color-de-cuenta.ts";

const contraste = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
};

test("el color de la tarjeta es el de su marca, por id o por dominio; una marca sin color conocido no se inventa", () => {
  assert.equal(colorDeCuenta({ nombre: "HSBC crédito", clase: "credito", logo: "hsbc" }), "DB0011");
  assert.equal(colorDeCuenta({ nombre: "HSBC Préstamo", clase: "prestamo", logo: "hsbc.com.mx" }), "DB0011");
  assert.equal(colorDeCuenta({ nombre: "American Express Gold", clase: "credito", logo: "americanexpress.com" }), "B08D3E");
  assert.equal(colorDeCuenta({ nombre: "Amex", clase: "credito", logo: "americanexpress" }), "2E77BC");
  assert.equal(colorDeCuenta({ nombre: "Profuturo", clase: "retiro", logo: "profuturo.mx" }), null);
  assert.equal(colorDeCuenta({ nombre: "Mi cochinito", clase: "ahorro", logo: null }), null);
  assert.ok(colorDeCuenta({ nombre: "Efectivo", clase: "efectivo", logo: null }));
});

test("el texto blanco se lee sobre cualquier color del catálogo", () => {
  for (const m of MARCAS) if (m.color) assert.ok(contraste(legibleConBlanco(m.color)) >= 4.5, m.id);
  for (const c of ["FFFFFF", "B08D3E", "7C8791"]) assert.ok(contraste(legibleConBlanco(c)) >= 4.5, c);
});

test("una tarjeta por banco: suma lo que tienes y, aparte, lo que debes; sin banco o en otra moneda van solas", () => {
  const c = (cuenta: string, clase: string, saldo: string, logo: string | null, moneda = "MXN", valor = saldo) => ({ cuenta, version: 1, nombre: cuenta, clase, moneda, saldo, valor, logo });
  const g = porBanco([
    c("HSBC", "corriente", "500.00", "hsbc"), c("Ahorro Meta", "ahorro", "20000.00", "hsbc"), c("HSBC crédito", "credito", "-8000.00", "hsbc"), c("HSBC Préstamo", "prestamo", "0.00", "hsbc.com.mx"), c("HSBC dólares", "ahorro", "5.00", "hsbc", "USD"),
    c("Efectivo", "efectivo", "10000.00", null), c("Cochinito", "ahorro", "1.00", null), c("Afore", "retiro", "50.00", "profuturo.mx", "MXN", "80.00"), c("A favor", "credito", "20.00", "klar"),
  ]);
  assert.deepEqual(g.map((x) => [x.nombre, x.cuentas.length, x.tiene, x.debe]), [["HSBC", 4, 2_050_000, 800_000], ["Efectivo", 1, 1_000_000, 0], ["Afore", 1, 8_000, 0], ["A favor", 1, 2_000, 0], ["HSBC dólares", 1, 500, 0], ["Cochinito", 1, 100, 0]]);
  assert.deepEqual(g[0]!.cuentas.map((x) => x.cuenta), ["Ahorro Meta", "HSBC crédito", "HSBC", "HSBC Préstamo"]);
});
