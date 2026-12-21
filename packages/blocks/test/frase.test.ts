import assert from "node:assert/strict";
import { test } from "node:test";
import type { BlockData } from "../src/data.ts";
import { resolverFrase } from "../src/frase.ts";

const lista = (filas: Record<string, unknown>[], total = filas.length): BlockData => ({
  estado: "ok",
  tipo: "lista",
  columnas: [
    { campo: "tarea", etiqueta: "Quehacer", tipo: "texto" },
    { campo: "proxima", etiqueta: "Toca el", tipo: "fecha" },
    { campo: "hecho", etiqueta: "Hecho", tipo: "booleano" },
  ],
  filas: filas.map((valores, i) => ({ registro: `r${i}`, version: 1, valores })),
  total,
});

const base = { hoy: "2026-12-13", formato: (v: number | null) => String(v), fecha: (f: string) => f };

test("llena los huecos con la cifra propia y con otros bloques", () => {
  const datos = { q: lista([{ tarea: "Sacar la basura", proxima: "2026-12-13", hecho: false }, { tarea: "Regar", proxima: "2026-12-14", hecho: false }], 7) };
  assert.equal(resolverFrase("Toca {q.primero} ({q.cuando}), y luego {q.segundo}. Faltan {valor}.", { ...base, valor: "7", datos }), "Toca Sacar la basura (hoy), y luego Regar. Faltan 7.");
});

test("dice mañana, una fecha futura o hace cuánto se debe", () => {
  const una = (f: string) => ({ q: lista([{ tarea: "X", proxima: f, hecho: false }]) });
  assert.equal(resolverFrase("{q.cuando}", { ...base, valor: null, datos: una("2026-12-14") }), "mañana");
  assert.equal(resolverFrase("{q.cuando}", { ...base, valor: null, datos: una("2026-12-20") }), "el 2026-12-20");
  assert.equal(resolverFrase("{q.cuando}", { ...base, valor: null, datos: una("2026-12-10") }), "hace 3 días");
});

test("elige la palabra por el número", () => {
  const frase = "{q.total} {q.total?vence|vencen}";
  assert.equal(resolverFrase(frase, { ...base, valor: null, datos: { q: lista([{ tarea: "A" }], 1) } }), "1 vence");
  assert.equal(resolverFrase(frase, { ...base, valor: null, datos: { q: lista([{ tarea: "A" }], 3) } }), "3 vencen");
  assert.equal(resolverFrase(frase, { ...base, valor: null, datos: { q: lista([], 0) } }), "0 vencen");
});

test("sin dato en un hueco no hay frase", () => {
  assert.equal(resolverFrase("Te toca {q.primero}", { ...base, valor: null, datos: { q: lista([]) } }), null);
  assert.equal(resolverFrase("Te toca {q.primero}", { ...base, valor: null, datos: {} }), null);
  assert.equal(resolverFrase("Van {valor}", { ...base, valor: null, datos: {} }), null);
  assert.equal(resolverFrase("Sin huecos", { ...base, valor: null, datos: {} }), "Sin huecos");
});

test("una cifra de otro bloque sale con su formato", () => {
  const datos: Record<string, BlockData> = { c: { estado: "ok", tipo: "cifra", valor: 1600000, formato: "dinero" } };
  assert.equal(resolverFrase("Suman {c.valor}", { ...base, valor: null, formato: (v) => `$${(v ?? 0) / 100}`, datos }), "Suman $16000");
});

test("una tira da sus cifras como primero, segundo y tercero", () => {
  const tira: BlockData = { estado: "ok", tipo: "tira", cifras: [{ titulo: "Tienes", valor: 10, formato: "dinero" }, { titulo: "Debes", valor: 4, formato: "dinero" }] };
  assert.equal(resolverFrase("Tienes {t.primero} y debes {t.segundo}", { ...base, valor: null, datos: { t: tira } }), "Tienes 10 y debes 4");
  assert.equal(resolverFrase("{t.tercero}", { ...base, valor: null, datos: { t: tira } }), null);
});
