import assert from "node:assert/strict";
import { test } from "node:test";
import { cuentaPorNombreDeTarjeta, leerAvisoDeTelefono } from "../src/aviso-telefono.ts";

test("lee monto, comercio y terminación de notificaciones de pago", () => {
  assert.deepEqual(leerAvisoDeTelefono("Google Wallet", "Compraste $1,234.50 en OXXO Centro con tu tarjeta ••4242"), { monto: "1234.50", moneda: "MXN", comercio: "OXXO Centro", terminacion: "4242" });
  assert.deepEqual(leerAvisoDeTelefono("Starbucks", "$89.00 con Visa ••1234"), { monto: "89.00", moneda: "MXN", comercio: "Starbucks", terminacion: "1234" });
  assert.deepEqual(leerAvisoDeTelefono("Nu", "Compra aprobada por US$12.99 en Netflix"), { monto: "12.99", moneda: "USD", comercio: "Netflix", terminacion: null });
  assert.equal(leerAvisoDeTelefono("Wallet", "Tu tarjeta se agregó").monto, null);
  assert.equal(leerAvisoDeTelefono("$45.00", undefined).comercio, null);
});

test("la tarjeta de la Cartera sugiere una cuenta solo si coincide con una", () => {
  const cuentas = [{ d: { nombre: "Nu" } }, { d: { nombre: "BBVA Azul" } }, { d: { nombre: "BBVA Oro" } }];
  assert.equal(cuentaPorNombreDeTarjeta(cuentas, "Nu")?.d.nombre, "Nu");
  assert.equal(cuentaPorNombreDeTarjeta(cuentas, "bbva azul")?.d.nombre, "BBVA Azul");
  assert.equal(cuentaPorNombreDeTarjeta(cuentas, "BBVA"), null);
  assert.equal(cuentaPorNombreDeTarjeta(cuentas, ""), null);
});
