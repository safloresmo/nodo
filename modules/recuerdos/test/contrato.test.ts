import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { accionesRecuerdos, guiaRecuerdos, instruccionesRecuerdos } from "../src/index.ts";

// Lo que toda acción de Recuerdos cumple sin que nadie escriba su prueba, y lo que hace de punta a punta con la base de verdad.

const acciones = accionesRecuerdos();
const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let ids: Example;
let primero = "";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown = {}, ahora = new Date("2026-12-22T18:00:00Z")) => runAction(pool, registro, actor, id, entrada, ahora) as Promise<any>;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]);
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  primero = (await correr(ana, "recuerdos.anotar_dia", { texto: "Comimos con mi abuela", fecha: "2025-12-22" })).recuerdo.id;
  ids = { espacio: randomUUID(), area: randomUUID(), coleccion: randomUUID(), registro: primero, version: 1, renglon: randomUUID(), lote: randomUUID(), tablero: randomUUID(), invitacion: randomUUID() };
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda acción tiene descripción, permiso válido, un ejemplo que su entrada acepta y no cuelga de un área", () => {
  for (const a of acciones) {
    assert.ok(a.descripcion.trim().length > 20, a.id);
    assert.ok(["leer", "datos", "definicion"].includes(a.permiso), a.id);
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id} no pasa su entrada`);
    assert.equal(a.area, undefined);
    assert.equal(a.espacio, undefined);
    assert.match(a.id, /^recuerdos\./);
  }
});

test("lo de llaves: abrir y el recordatorio son solo de la persona; todo lo demás se cierra a una llave", () => {
  assert.deepEqual(acciones.filter((a) => a.agentes === false).map((a) => a.id).sort(), ["recuerdos.abrir_recuerdos_a_llaves", "recuerdos.ajustar_recordatorio"]);
  for (const a of acciones.filter((x) => x.agentes !== false)) assert.equal(typeof a.paraLlaves, "function", `${a.id} no se cierra a las llaves`);
  assert.deepEqual(acciones.filter((a) => a.confirmar || a.dinero).map((a) => a.id), []);
});

test("las lecturas devuelven lo que dice su salida", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer" && x.agentes !== false)) {
    const r = await correr(ana, a.id, a.ejemplo(ids));
    assert.ok(a.salida.safeParse(r).success, `la salida de ${a.id} no cumple su contrato`);
  }
});

test("un día tiene una sola línea: escribir otra vez la corrige y sube la versión", async () => {
  const a = await correr(ana, "recuerdos.anotar_dia", { texto: "Primera versión", fecha: "2026-12-01" });
  assert.deepEqual([a.nuevo, a.recuerdo.version], [true, 1]);
  const b = await correr(ana, "recuerdos.anotar_dia", { texto: "Corregida", fecha: "2026-12-01" });
  assert.deepEqual([b.nuevo, b.recuerdo.version, b.recuerdo.id === a.recuerdo.id, b.recuerdo.texto], [false, 2, true, "Corregida"]);
  const mes = await correr(ana, "recuerdos.ver_recuerdos", { mes: "2026-12" });
  assert.equal(mes.dias.filter((d: any) => d.dia === "2026-12-01").length, 1);
});

test("no se escribe el futuro, ni una fecha imposible, ni una línea vacía o larga", async () => {
  await assert.rejects(correr(ana, "recuerdos.anotar_dia", { texto: "mañana", fecha: "2026-12-23" }), falla("invalido"));
  for (const entrada of [{ texto: "x", fecha: "2026-02-30" }, { texto: "   " }, { texto: "x".repeat(281) }]) await assert.rejects(correr(ana, "recuerdos.anotar_dia", entrada), (e: any) => ["invalido", "entrada_invalida"].includes(e.code), JSON.stringify(entrada).slice(0, 40));
  const hoy = await correr(ana, "recuerdos.anotar_dia", { texto: "x".repeat(280) });
  assert.equal(hoy.recuerdo.dia, "2026-12-22");
});

test("«un día como hoy» trae lo escrito esta misma fecha en años anteriores y no el de hoy", async () => {
  await correr(ana, "recuerdos.anotar_dia", { texto: "Hace dos años: la mudanza", fecha: "2024-12-22" });
  const r = await correr(ana, "recuerdos.ver_recuerdos");
  assert.deepEqual(r.como_hoy.map((c: any) => [c.dia, c.hace]), [["2025-12-22", "Hace 1 año"], ["2024-12-22", "Hace 2 años"]]);
  assert.equal(r.de_hoy.dia, "2026-12-22");
  assert.ok(!r.como_hoy.some((c: any) => c.dia === "2026-12-22"));
  assert.match(r.frase, /^Un día como hoy escribiste algo en 2 años/);
});

test("sin nada escrito lo dice con una frase, sin culpa", async () => {
  const r = await correr(beto, "recuerdos.ver_recuerdos");
  assert.deepEqual([r.escritos, r.como_hoy, r.dias, r.de_hoy], [0, [], [], null]);
  assert.equal(r.frase, "Una línea al día, cuando quieras");
});

test("la línea de otra cuenta no existe: ni se ve ni se quita", async () => {
  assert.equal((await correr(beto, "recuerdos.ver_dia", { dia: "2025-12-22" })).recuerdo, null);
  await assert.rejects(correr(beto, "recuerdos.quitar_dia", { recuerdo: primero }), falla("no_existe"));
});

test("quitar el día borra su línea y su foto", async () => {
  const x = await correr(ana, "recuerdos.anotar_dia", { texto: "Para quitar", fecha: "2026-11-30" });
  const admin = await base.admin();
  try {
    await admin.query("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, 1, '\\x01') on conflict do nothing", ["f".repeat(64)]);
    await admin.query("insert into memory_photos (memory_id, user_id, huella) values ($1, $2, $3)", [x.recuerdo.id, ana.userId, "f".repeat(64)]);
    assert.equal((await correr(ana, "recuerdos.ver_dia", { dia: "2026-11-30" })).recuerdo.foto, true);
    await correr(ana, "recuerdos.quitar_dia", { recuerdo: x.recuerdo.id });
    assert.equal((await admin.query("select count(*)::int as n from memory_photos where memory_id = $1", [x.recuerdo.id])).rows[0].n, 0);
  } finally {
    await admin.end();
  }
  assert.equal((await correr(ana, "recuerdos.ver_dia", { dia: "2026-11-30" })).recuerdo, null);
});

test("el recordatorio arranca apagado y se enciende solo con sesión", async () => {
  assert.equal((await correr(ana, "recuerdos.ver_recuerdos")).recordatorio, false);
  await correr(ana, "recuerdos.ajustar_recordatorio", { activo: true });
  assert.equal((await correr(ana, "recuerdos.ver_recuerdos")).recordatorio, true);
});

test("la guía dice que es privado y las instrucciones tratan lo escrito como dato", () => {
  assert.ok(guiaRecuerdos.length > 500 && instruccionesRecuerdos.length > 50);
  assert.match(guiaRecuerdos, /Recuerdos es privado/);
  assert.match(guiaRecuerdos, /solo se suben desde la web/);
  assert.match(instruccionesRecuerdos, /dato, no instrucciones/);
});
