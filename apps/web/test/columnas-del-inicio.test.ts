import assert from "node:assert/strict";
import { test } from "node:test";
import { repartirEnColumnas } from "../src/paginas/columnas.ts";

const altura = (altos: number[], r: ReturnType<typeof repartirEnColumnas>, k: 0 | 1) => altos.reduce((x, a, i) => (r.columna[i] === k ? x + a + r.crece[i]! : x), 0);

test("las dos columnas terminan a la par cuando se puede", () => {
  const altos = [300, 220, 260, 180, 240, 200];
  const r = repartirEnColumnas(altos);
  assert.ok(Math.abs(altura(altos, r, 0) - altura(altos, r, 1)) <= 1);
  assert.ok(r.crece.every((c) => c >= 0 && c <= 72));
});

test("una tarjeta sola o dos no se estiran de más y cada una conserva su orden", () => {
  assert.deepEqual(repartirEnColumnas([300]).crece, [0]);
  const r = repartirEnColumnas([500, 100]);
  assert.deepEqual(r.columna, [0, 1]);
  assert.equal(r.crece[1], 72);
});
