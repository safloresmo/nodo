import assert from "node:assert/strict";
import { test } from "node:test";
import { cuadro, duracion, ENTRADA, VUELTA } from "../src/marco/trazos.ts";

const CUADRO_MS = 1000 / 60;
const visibles = (s: typeof ENTRADA, ms: number) => cuadro(s, ms).filter((t) => t.d);

test("acaba en la marca de nodo.svg, y la vuelta empieza y acaba en ella", () => {
  for (const s of [ENTRADA, VUELTA]) assert.deepEqual(visibles(s, duracion(s)).map((t) => [t.d, t.grosor]), [["M16.5 50V14M16.5 28a14 14 0 0 1 28 0v18", 9], ["M44.5 47.5h.01", 15]]);
  assert.deepEqual(cuadro(VUELTA, 0), cuadro(VUELTA, duracion(VUELTA)));
});

test("la entrada dura 5.5 s o menos", () => assert.ok(duracion(ENTRADA) <= 5500));

test("siempre hay algo dibujado, sin números rotos ni nada fuera del cuadro", () => {
  for (const s of [ENTRADA, VUELTA])
    for (let ms = 0; ms <= duracion(s); ms += CUADRO_MS) {
      const t = visibles(s, ms);
      assert.ok(t.length, `${Math.round(ms)} ms: vacío`);
      for (const { d, grosor } of t) {
        assert.doesNotMatch(d, /NaN|undefined|Infinity/);
        for (const m of d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) for (const v of [Number(m[1]), Number(m[2])]) assert.ok(v - grosor / 2 >= -0.6 && v + grosor / 2 <= 64.6, `${Math.round(ms)} ms: ${v}`);
      }
    }
});

test("cada gráfica se queda quieta el tiempo de reconocerla", () => {
  // tramos de al menos 250 ms en que casi nada cambia: barras, línea, dona y la marca
  const numeros = (ms: number) => cuadro(ENTRADA, ms).map((t) => t.d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []).flat();
  let quietas = 0;
  let racha = 0;
  for (let ms = 300; ms < duracion(ENTRADA); ms += CUADRO_MS) {
    const [a, b] = [numeros(ms - CUADRO_MS), numeros(ms)];
    racha = a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 0.15) ? racha + 1 : 0;
    if (racha === 15) quietas++;
  }
  assert.equal(quietas, 4);
});
