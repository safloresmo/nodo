import assert from "node:assert/strict";
import { test } from "node:test";
import { razaDe } from "../src/mascotas/raza.ts";
import { especieDe, luzTexto, riegoTexto } from "../src/casa/plantas/especie.ts";

test("razaDe toma la primera raza con nombre y descarta lo que no es una lista", () => {
  assert.equal(razaDe([{ name: "Siamese", origin: "Thailand" }, { name: "Otra" }])?.name, "Siamese");
  assert.equal(razaDe([]), null);
  assert.equal(razaDe({ name: "x" }), null);
  assert.equal(razaDe([{ origin: "sin nombre" }]), null);
  assert.equal(razaDe(null), null);
});

test("especieDe y los textos de riego y luz", () => {
  const e = especieDe({ data: [{ common_name: "monstera", watering: "Average", sunlight: ["part shade", "full_sun", "rara"] }] })!;
  assert.equal(riegoTexto(e), "riego moderado");
  assert.equal(luzTexto(e), "media sombra, pleno sol, rara");
  assert.equal(especieDe({ data: [] }), null);
  assert.equal(especieDe("x"), null);
  assert.equal(riegoTexto({}), null);
});
