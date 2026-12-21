import assert from "node:assert/strict";
import { test } from "node:test";
import { arranca, bloqueado, fijarEje, pasa, resistir, vecino } from "../src/lib/gestos.ts";

test("solo el dedo arranca, y el de atrás solo desde el borde", () => {
  assert.equal(arranca("mouse", 5, true), false);
  assert.equal(arranca("touch", 24, true), true);
  assert.equal(arranca("touch", 25, true), false);
  assert.equal(arranca("touch", 200, false), true);
});

test("la dirección se fija tras 10 px", () => {
  assert.equal(fijarEje(6, 8), null);
  assert.equal(fijarEje(12, 3), "x");
  assert.equal(fijarEje(3, -12), "y");
});

test("pasa del umbral o va rápido", () => {
  assert.equal(pasa(100, 390, 600), false);
  assert.equal(pasa(137, 390, 600), true);
  assert.equal(pasa(60, 390, 100), true);
  assert.equal(pasa(20, 390, 10), false);
});

test("la resistencia sigue al dedo con menos distancia y no va hacia atrás", () => {
  assert.equal(resistir(100), 60);
  assert.equal(resistir(-30), 0);
});

test("no arranca en campos, en lo marcado ni en lo que se desplaza en horizontal", () => {
  assert.equal(bloqueado([{ tag: "DIV" }, { tag: "MAIN" }]), false);
  assert.equal(bloqueado([{ tag: "TEXTAREA" }]), true);
  assert.equal(bloqueado([{ tag: "SPAN" }, { tag: "DIV", sinGestos: true }]), true);
  assert.equal(bloqueado([{ tag: "P", editable: true }]), true);
  assert.equal(bloqueado([{ tag: "DIV", desplazaEnX: true }]), true);
});

test("el vecino es el siguiente a la izquierda, el anterior a la derecha y nada en los extremos", () => {
  const ids = ["a", "b", "c"];
  assert.equal(vecino(ids, "b", -50), "c");
  assert.equal(vecino(ids, "b", 50), "a");
  assert.equal(vecino(ids, "c", -50), null);
  assert.equal(vecino(ids, "a", 50), null);
  assert.equal(vecino(ids, "z", 50), null);
});
