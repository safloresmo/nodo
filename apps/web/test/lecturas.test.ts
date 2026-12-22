import assert from "node:assert/strict";
import { test } from "node:test";
import { almacenEnMemoria } from "../src/sinconexion/almacen.ts";
import { CADUCIDAD_MS, compactar, guardarLectura, hace, leerGuardada, sePintaAntes, seGuarda, soltarLecturasAjenas } from "../src/sinconexion/lecturas.ts";

test("solo se guardan las lecturas de la lista cerrada", () => {
  assert.equal(seGuarda("nucleo.ver_tablero", { tablero: "t" }), true);
  assert.equal(seGuarda("nucleo.hoy", {}), true);
  assert.equal(seGuarda("finanzas.resumen", {}), true);
  assert.equal(seGuarda("salud.resumen_para_cita", { area: "a", dias: 90 }), true);
  assert.equal(seGuarda("salud.propuesta_de_meta", { area: "a" }), true);
  assert.equal(seGuarda("nucleo.listar_llaves", {}), false, "las llaves no se copian al teléfono");
  assert.equal(seGuarda("nucleo.leer_registros", { coleccion: "c", limite: 100 }), true);
  assert.equal(seGuarda("nucleo.leer_registros", { coleccion: "c" }), false, "sin límite podría ser la colección entera");
  assert.equal(seGuarda("nucleo.leer_registros", { coleccion: "c", limite: 100, siguiente: "x" }), false);
});

test("lo guardado lleva a la persona: otra no lo lee", async () => {
  const alm = almacenEnMemoria();
  assert.equal(await guardarLectura(alm, "ana", "nucleo.listar_areas", {}, { areas: ["Finanzas"] }, 1000), true);
  assert.deepEqual(await leerGuardada(alm, "ana", "nucleo.listar_areas", {}, 2000), { datos: { areas: ["Finanzas"] }, guardado: 1000 });
  assert.equal(await leerGuardada(alm, "beto", "nucleo.listar_areas", {}, 2000), undefined);
  assert.equal(await guardarLectura(alm, "ana", "nucleo.listar_llaves", {}, {}, 1000), false);
});

test("caduca a los 30 días", async () => {
  const alm = almacenEnMemoria();
  await guardarLectura(alm, "ana", "nucleo.listar_areas", {}, [1], 0);
  assert.ok(await leerGuardada(alm, "ana", "nucleo.listar_areas", {}, CADUCIDAD_MS));
  assert.equal(await leerGuardada(alm, "ana", "nucleo.listar_areas", {}, CADUCIDAD_MS + 1), undefined);
  assert.deepEqual(await alm.todos("lecturas"), []);
});

test("pasado el tope se quita lo más viejo; lo ajeno y lo caducado también", async () => {
  const alm = almacenEnMemoria();
  const grande = "x".repeat(1000);
  for (let i = 0; i < 5; i++) await guardarLectura(alm, "ana", "nucleo.ver_tablero", { tablero: `t${i}` }, grande, 1000 + i);
  await guardarLectura(alm, "beto", "nucleo.ver_tablero", { tablero: "b" }, grande, 1000);
  const quitadas = await compactar(alm, "ana", 5000, 2500);
  assert.equal(quitadas, 1 + 3, "la de Beto y las tres más viejas de Ana");
  const quedan = (await alm.todos<{ persona: string; guardado: number }>("lecturas")).map((t) => `${t.valor.persona}:${t.valor.guardado}`).sort();
  assert.deepEqual(quedan, ["ana:1003", "ana:1004"]);
});

test("quien entra con otra cuenta no encuentra lo de la anterior: ni lecturas ni el detalle de un aviso", async () => {
  const alm = almacenEnMemoria();
  assert.equal(await soltarLecturasAjenas(alm, "ana"), true, "la primera vez también cambia la persona");
  await guardarLectura(alm, "ana", "nucleo.listar_areas", {}, [1], 1);
  await alm.poner("avisos", "ultimo", { tag: "t", detalle: "Luz $540.00", ruta: "/", persona: "ana", cuando: 1 });
  assert.equal(await soltarLecturasAjenas(alm, "ana"), false);
  assert.equal((await alm.todos("lecturas")).length, 1);
  assert.ok(await alm.ver("avisos", "ultimo"), "la misma persona conserva su aviso");
  assert.equal(await soltarLecturasAjenas(alm, "beto"), true);
  assert.equal((await alm.todos("lecturas")).length, 0);
  assert.equal(await alm.ver("avisos", "ultimo"), undefined, "el detalle de la persona anterior se borra al cambiar de cuenta");
});

test("la edad se dice en palabras", () => {
  assert.equal(hace(10_000), "hace un momento");
  assert.equal(hace(5 * 60_000), "hace 5 min");
  assert.equal(hace(2 * 3_600_000), "hace 2 h");
  assert.equal(hace(86_400_000), "hace 1 día");
  assert.equal(hace(3 * 86_400_000), "hace 3 días");
});

test("se pinta antes de la respuesta lo que solo se mira, no lo que llena un formulario", () => {
  assert.equal(sePintaAntes("nucleo.listar_areas", {}), true);
  assert.equal(sePintaAntes("finanzas.resumen", { campos: ["cuentas", "vence"] }), true);
  assert.equal(sePintaAntes("finanzas.resumen", { campos: ["cuentas", "categorias_disponibles"] }), false);
  assert.equal(sePintaAntes("nucleo.leer_registros", { coleccion: "c", limite: 100 }), false);
  assert.equal(sePintaAntes("nucleo.describir_coleccion", { coleccion: "c" }), false);
  assert.equal(sePintaAntes("nucleo.listar_llaves", {}), false);
  assert.equal(seGuarda("nucleo.leer_dia", {}), true, "tu día se ve sin señal");
  assert.equal(seGuarda("nucleo.planear_dia", { cosas: [], version: 0 }), false, "escribir no se guarda");
  assert.equal(sePintaAntes("nucleo.leer_dia", {}), false, "lo guardado de otro día no se pinta como si fuera de hoy");
  assert.equal(sePintaAntes("nucleo.estado_del_dia", {}), false);
});
