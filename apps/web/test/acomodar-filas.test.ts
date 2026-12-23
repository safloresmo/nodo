import assert from "node:assert/strict";
import { test } from "node:test";
import { type Peso, acomodar, pesoDe } from "../src/tablero/filas.ts";

const p = (ancho: number, peso: Peso) => ({ ancho, peso });
const filas = (r: { orden: number[]; anchos: number[] }) => {
  const salida: number[][] = [];
  let suma = 0;
  r.orden.forEach((id, i) => {
    if (suma === 0) salida.push([]);
    salida.at(-1)!.push(id);
    suma += r.anchos[i]!;
    if (suma === 12) suma = 0;
    assert.ok(suma < 12, "una fila nunca pasa de 12");
  });
  assert.equal(suma, 0, "todas las filas suman 12");
  return salida;
};

test("un ligero no comparte fila con un calendario: queda en una fila propia debajo", () => {
  const r = acomodar([p(6, "alto"), p(6, "ligero")]);
  assert.deepEqual(filas(r), [[0], [1]]);
});

test("dos ligeros apartados de filas mezcladas seguidas se emparejan", () => {
  const r = acomodar([p(6, "alto"), p(6, "ligero"), p(6, "alto"), p(6, "ligero")]);
  assert.deepEqual(filas(r), [[0], [2], [1, 3]]);
});

test("lo que ya está bien no cambia y la hoja fija no se mueve", () => {
  const entrada = [p(12, "fijo"), p(6, "ligero"), p(6, "ligero"), p(6, "alto"), p(6, "alto"), p(12, "normal")];
  const r = acomodar(entrada);
  assert.deepEqual(r.orden, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(acomodar(entrada), r);
});

test("no pierde ni repite bloques y las filas suman 12", () => {
  let semilla = 7;
  const azar = (n: number) => (semilla = (semilla * 48271) % 2147483647) % n;
  const pesos: Peso[] = ["ligero", "alto", "normal", "fijo"];
  for (let vuelta = 0; vuelta < 300; vuelta++) {
    const n = 1 + azar(14);
    const r = acomodar(Array.from({ length: n }, () => p([3, 4, 6, 8, 12][azar(5)]!, pesos[azar(4)]!)));
    assert.deepEqual([...r.orden].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
    filas(r);
  }
});

test("el peso sale de lo que el bloque trae", () => {
  const lista = (n: number) => ({ estado: "ok", tipo: "lista", columnas: [], filas: Array.from({ length: n }), total: n }) as never;
  assert.equal(pesoDe(false, lista(1)), "ligero");
  assert.equal(pesoDe(false, lista(7)), "alto");
  assert.equal(pesoDe(false, { estado: "ok", tipo: "calendario", eventos: [] } as never), "alto");
  assert.equal(pesoDe(true, lista(1)), "fijo");
  assert.equal(pesoDe(false, { estado: "cargando" } as never), "fijo");
});
