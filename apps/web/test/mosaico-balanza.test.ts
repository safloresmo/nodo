import assert from "node:assert/strict";
import { test } from "node:test";
import { mosaico } from "../src/bloques/mosaico.ts";
import { inclinacion } from "../src/impuestos/balanza.ts";

test("el mosaico reparte el rectángulo con áreas proporcionales y sin salirse", () => {
  const valores = [50, 25, 15, 10];
  const cajas = mosaico(valores, 100, 100);
  assert.equal(cajas.length, 4);
  cajas.forEach((c, i) => {
    assert.ok(Math.abs((c.w * c.h) / 100 - valores[i]!) < 0.001, `área de la caja ${i}`);
    assert.ok(c.x >= -1e-9 && c.y >= -1e-9 && c.x + c.w <= 100 + 1e-9 && c.y + c.h <= 100 + 1e-9, `la caja ${i} cabe`);
  });
});
test("el mosaico sin valores o con todo en cero no inventa cajas", () => {
  assert.deepEqual(mosaico([], 100, 100), []);
  assert.deepEqual(mosaico([0, 0], 100, 100), [{ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 0, h: 0 }]);
  assert.deepEqual(mosaico([7], 100, 60), [{ x: 0, y: 0, w: 100, h: 60 }]);
});

test("la balanza baja del lado que más pesa y se queda quieta sin datos", () => {
  assert.equal(inclinacion(1000, 1000), 0);
  assert.equal(inclinacion(0, 0), 0);
  assert.equal(inclinacion(0, 1000), 16);
  assert.equal(inclinacion(1000, 0), -16);
  assert.ok(inclinacion(900, 1000) > 0 && inclinacion(900, 1000) < 4);
  assert.ok(inclinacion(1000, 900) < 0);
});
