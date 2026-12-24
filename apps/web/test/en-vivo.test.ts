import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { crearRefresco } from "../src/lib/enVivo.ts";

const armar = (propia = () => false) => {
  let veces = 0;
  return { r: crearRefresco({ releer: () => void veces++, propia }), veces: () => veces };
};

test("una ráfaga de avisos se lee una sola vez, pasada la espera", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { r, veces } = armar();
  r.aviso();
  mock.timers.tick(1_000);
  r.aviso();
  mock.timers.tick(1_000);
  assert.equal(veces(), 0, "cada aviso reinicia la espera");
  mock.timers.tick(300);
  assert.equal(veces(), 1);
  mock.timers.reset();
});

test("lo escrito desde esta pestaña no la vuelve a leer", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let propia = true;
  const { r, veces } = armar(() => propia);
  r.aviso();
  mock.timers.tick(1_300);
  assert.equal(veces(), 0);
  propia = false;
  r.aviso();
  mock.timers.tick(1_300);
  assert.equal(veces(), 1);
  mock.timers.reset();
});

test("no se lee más seguido que cada 4 segundos", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { r, veces } = armar();
  r.aviso();
  mock.timers.tick(1_300);
  r.aviso();
  mock.timers.tick(1_300);
  assert.equal(veces(), 1);
  mock.timers.tick(2_700);
  assert.equal(veces(), 2);
  mock.timers.reset();
});

test("una relectura en segundo plano que falla deja los datos que ya se veían", async () => {
  const { estadoTrasRespuesta, ErrorDeAccion } = await import("../src/lib/api.ts");
  const error = new ErrorDeAccion("no_disponible", "Nodo no respondió.");
  const previo = { clave: "k", datos: [1] };
  assert.equal(estadoTrasRespuesta(previo, "k", { error }, true), previo);
  assert.deepEqual(estadoTrasRespuesta(previo, "k", { error }, false), { clave: "k", error }, "la que pidió la persona sí muestra el error");
  assert.deepEqual(estadoTrasRespuesta(previo, "k", { datos: [2] }, true), { clave: "k", datos: [2] });
  assert.deepEqual(estadoTrasRespuesta({ clave: null }, "k", { error }, true), { clave: "k", error }, "sin datos previos no hay qué conservar");
});
