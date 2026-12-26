import assert from "node:assert/strict";
import { test } from "node:test";
import { objetoDeModulo, objetoDeMovimiento } from "../src/ui/objetos/nombres.ts";

test("cada área conocida tiene su objeto y una libre lleva la caja", () => {
  assert.equal(objetoDeModulo("finanzas"), "cartera");
  assert.equal(objetoDeModulo("ver"), "control");
  assert.equal(objetoDeModulo(""), "caja");
  assert.equal(objetoDeModulo(undefined), "caja");
});

test("un movimiento toma el objeto de su concepto antes que el de su categoría", () => {
  assert.equal(objetoDeMovimiento("Comida", "Súper semanal"), "carrito");
  assert.equal(objetoDeMovimiento("Comida", "Café"), "taza");
  assert.equal(objetoDeMovimiento("Comida", "Cena con amigos"), "plato");
  assert.equal(objetoDeMovimiento("Ocio", "Viaje a Puebla"), "maleta");
  assert.equal(objetoDeMovimiento("Transporte", "Viaje en Uber"), "auto");
  assert.equal(objetoDeMovimiento("Servicios", "Luz"), "foco");
  assert.equal(objetoDeMovimiento("Nómina", "Traspaso de Nómina"), "monedas");
  assert.equal(objetoDeMovimiento("Transporte", "Estacionamiento"), "auto");
  assert.equal(objetoDeMovimiento(null, "Algo raro"), "monedas");
  assert.equal(objetoDeMovimiento(null, null), "monedas");
});
