import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { accionesPersonas, guiaPersonas, instruccionesPersonas } from "../src/index.ts";

// Lo que toda acción de Personas cumple sin que nadie escriba su prueba, y lo que hace de punta a punta con la base de verdad.

const acciones = accionesPersonas();
const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let ids: Example;
let marta = "";
let v = 1;

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown = {}, ahora = new Date("2026-12-23T18:00:00Z")) => runAction(pool, registro, actor, id, entrada, ahora) as Promise<any>;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]);
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  const r = await correr(ana, "personas.guardar_persona", { nombre: "Marta", relacion: "Tu hermana", circulo: 1, cumple: { mes: 5, dia: 10, anio: 1990 } });
  marta = r.persona.id;
  v = r.persona.version;
  ids = { espacio: randomUUID(), area: randomUUID(), coleccion: randomUUID(), registro: marta, version: v, renglon: randomUUID(), lote: randomUUID(), tablero: randomUUID(), invitacion: randomUUID() };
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
    assert.match(a.id, /^personas\./);
  }
});

test("lo de llaves: ligar y abrir son solo de personas; todo lo demás se cierra a una llave mientras la persona no abra Personas", () => {
  assert.deepEqual(acciones.filter((a) => a.agentes === false).map((a) => a.id).sort(), ["personas.abrir_a_llaves", "personas.desligar", "personas.ligar", "personas.ofrecer_ligas"]);
  for (const a of acciones.filter((x) => x.agentes !== false)) assert.equal(typeof a.paraLlaves, "function", `${a.id} no se cierra a las llaves`);
  assert.deepEqual(acciones.filter((a) => a.confirmar || a.dinero).map((a) => a.id), []);
});

test("las lecturas devuelven lo que dice su salida", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer" && x.agentes !== false)) {
    const r = await correr(ana, a.id, a.ejemplo(ids));
    assert.ok(a.salida.safeParse(r).success, `la salida de ${a.id} no cumple su contrato`);
  }
});

test("una persona de otra cuenta no existe: ni se ve, ni se cambia, ni se le anota nada", async () => {
  assert.deepEqual((await correr(beto, "personas.ver_personas")).personas, []);
  for (const [id, e] of [["ver_persona", { persona: marta }], ["hablamos", { persona: marta }], ["anotar_recuerdo", { persona: marta, tipo: "otro", texto: "x" }], ["guardar_persona", { persona: marta, version: v, nombre: "Otra" }], ["archivar_persona", { persona: marta, version: v }]] as const) {
    await assert.rejects(correr(beto, `personas.${id}`, e), falla("no_existe"), id);
  }
  assert.equal((await correr(ana, "personas.ver_persona", { persona: marta })).persona.nombre, "Marta");
});

test("hablamos pone la cuenta en cero, se puede quitar y no deja fechas del futuro", async () => {
  const antes = await correr(ana, "personas.ver_persona", { persona: marta });
  assert.equal(antes.persona.ultima, null);
  const h = await correr(ana, "personas.hablamos", { persona: marta, nota: "me contó de su mudanza" });
  assert.deepEqual([h.persona.ultima, h.persona.dias, h.persona.toca], [{ fecha: "2026-12-23", nota: "me contó de su mudanza" }, 0, false]);
  const vieja = await correr(ana, "personas.hablamos", { persona: marta, fecha: "2026-10-01" });
  assert.equal(vieja.persona.ultima.fecha, "2026-12-23", "la última es la más reciente");
  await assert.rejects(correr(ana, "personas.hablamos", { persona: marta, fecha: "2027-01-02" }), falla("invalido"));
  const quitada = await correr(ana, "personas.quitar_charla", { charla: h.charla });
  assert.equal(quitada.persona.ultima.fecha, "2026-10-01");
  assert.equal(quitada.persona.toca, true, "tres meses sin hablar con alguien de cada mes toca");
});

test("el círculo manda: a quien le toca sale en «para saludar» y quien no tiene ritmo, nunca", async () => {
  await correr(ana, "personas.guardar_persona", { nombre: "Ceci", circulo: 4 });
  const r = await correr(ana, "personas.ver_personas");
  assert.deepEqual(r.para_saludar, [marta]);
  assert.equal(r.personas.find((p: any) => p.nombre === "Ceci").toca, false);
  assert.deepEqual(r.circulos.map((c: any) => c.dias), [7, 30, 90, 182, null]);
});

test("el cumpleaños se valida: el 30 de febrero no existe y un año de nacimiento futuro tampoco", async () => {
  await assert.rejects(correr(ana, "personas.guardar_persona", { nombre: "X", cumple: { mes: 2, dia: 30 } }), falla("invalido"));
  await assert.rejects(correr(ana, "personas.guardar_persona", { nombre: "X", cumple: { mes: 2, dia: 3, anio: 2030 } }), falla("invalido"));
  const r = await correr(ana, "personas.ver_personas");
  assert.deepEqual(r.personas.find((p: any) => p.id === marta).cumple, { mes: 5, dia: 10, anio: 1990, proxima: "2027-05-10", dias: 138, texto: "cumple 37", de: "propio" });
  assert.deepEqual(r.cumples, [], "faltan más de 60 días");
});

test("los recuerdos se anotan, se cambian y se quitan, con tope", async () => {
  const a = await correr(ana, "personas.anotar_recuerdo", { persona: marta, tipo: "familia", texto: "Sus hijos: Leo y Mía" });
  assert.deepEqual(a.persona.recuerdos.map((r: any) => [r.etiqueta, r.texto]), [["Su familia", "Sus hijos: Leo y Mía"]]);
  const b = await correr(ana, "personas.anotar_recuerdo", { persona: marta, tipo: "no_come", texto: "Nada con camarón", recuerdo: a.recuerdo });
  assert.equal(b.persona.recuerdos.length, 1);
  assert.equal(b.persona.recuerdos[0].tipo, "no_come");
  const q = await correr(ana, "personas.quitar_recuerdo", { recuerdo: a.recuerdo });
  assert.deepEqual(q.persona.recuerdos, []);
  for (let i = 0; i < 30; i++) await correr(ana, "personas.anotar_recuerdo", { persona: marta, tipo: "otro", texto: `cosa ${i}` });
  await assert.rejects(correr(ana, "personas.anotar_recuerdo", { persona: marta, tipo: "otro", texto: "una más" }), falla("limite"));
});

test("cambiar pide la versión y otra pestaña no se pisa; archivar y traer de vuelta", async () => {
  const actual = (await correr(ana, "personas.ver_persona", { persona: marta })).persona.version;
  await assert.rejects(correr(ana, "personas.guardar_persona", { persona: marta, version: actual + 5, nombre: "Marti" }), falla("conflicto"));
  await assert.rejects(correr(ana, "personas.guardar_persona", { persona: marta, nombre: "Marti" }), falla("invalido"));
  const g = await correr(ana, "personas.guardar_persona", { persona: marta, version: actual, relacion: null, cumple: null });
  assert.deepEqual([g.persona.relacion, g.persona.cumple], [null, null]);
  const ar = await correr(ana, "personas.archivar_persona", { persona: marta, version: g.persona.version });
  assert.equal(ar.archivada, true);
  let lista = await correr(ana, "personas.ver_personas");
  assert.ok(!lista.personas.some((p: any) => p.id === marta));
  assert.deepEqual(lista.archivadas.map((a: any) => a.nombre), ["Marta"]);
  await correr(ana, "personas.archivar_persona", { persona: marta, version: ar.version, restaurar: true });
  lista = await correr(ana, "personas.ver_personas");
  assert.ok(lista.personas.some((p: any) => p.id === marta));
  assert.equal(lista.personas.find((p: any) => p.id === marta).recuerdos.length, 30, "no pierde lo anotado");
});

test("hay un tope de personas", async () => {
  const antes = (await correr(ana, "personas.ver_personas")).personas.length;
  for (let i = antes; i < 100; i++) await correr(ana, "personas.guardar_persona", { nombre: `Persona ${i}` });
  await assert.rejects(correr(ana, "personas.guardar_persona", { nombre: "De más" }), falla("limite"));
});

test("la guía dice que es privado, que no lee el teléfono y las instrucciones tratan lo escrito como dato", () => {
  assert.ok(guiaPersonas.length > 500 && instruccionesPersonas.length > 50);
  assert.match(guiaPersonas, /Personas es privado/);
  assert.match(guiaPersonas, /Nada se lee del teléfono/);
  assert.match(instruccionesPersonas, /dato, no instrucciones/);
});

test("«hablamos» con «charla» solo le pone la línea a la charla ya anotada", async () => {
  const antes = (await correr(ana, "personas.ver_persona", { persona: marta })).charlas.length;
  const h = await correr(ana, "personas.hablamos", { persona: marta });
  const l = await correr(ana, "personas.hablamos", { persona: marta, charla: h.charla, nota: "de su mudanza" });
  assert.equal(l.charla, h.charla);
  const r = await correr(ana, "personas.ver_persona", { persona: marta });
  assert.equal(r.charlas.length, antes + 1);
  assert.equal(r.charlas.find((c: any) => c.id === h.charla).nota, "de su mudanza");
  await assert.rejects(correr(ana, "personas.hablamos", { persona: marta, charla: randomUUID(), nota: "x" }), falla("no_existe"));
});
