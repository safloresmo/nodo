import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones as accionesNucleo } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesVer } from "@nodo/ver";

// Ver y jugar con Postgres real: el costo por hora se lee de Finanzas (los módulos no se importan entre sí), solo de lo que la persona ve;
// «Tu día» y «Tu año» lo cuentan; un juego comprado en «Por comprar» pasa aquí una sola vez.

const registro = createRegistry([...accionesNucleo, ...accionesFinanzas, ...accionesDeseados, ...accionesVer]);
const HOY = "2026-12-23";
const AHORA = new Date("2026-12-23T16:00:00Z");
const motivo = "preparo la prueba";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let finanzas = "";
let ver = "";
let aparte = "";

const correr = (actor: Actor, id: string, entrada: object = {}) => runAction(pool, registro, actor, id, entrada, AHORA) as Promise<any>;
const cargo = (colecciones: Record<string, string>, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.recurrentes!, change: { kind: "create", data: { frecuencia: "mensual", siguiente_fecha: "2027-01-05", moneda: "MXN", ...datos } }, reason: motivo, unit: "centavos" }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    aparte = (await tx.query("select app.register_user($1, 'beto', 'Beto') as ws", [beto.userId])).rows[0].ws;
  });
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo });
  finanzas = f.area;
  await cargo(f.colecciones, { nombre: "Netflix estándar", monto: 21900 });
  await cargo(f.colecciones, { nombre: "Max", monto: 9900, estado: "pausado" });
  await cargo(f.colecciones, { nombre: "Prime Video", monto: 1000, moneda: "USD" });
  ver = (await correr(ana, "ver.crear_ver", { espacio, motivo })).area;
  await correr(ana, "ver.definir_titulo", { area: ver, nombre: "Dark", tipo: "Serie", plataforma: "Netflix", estado: "Viendo", motivo });
  for (const dia of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]) await correr(ana, "ver.anotar_rato", { area: ver, titulo: "Dark", fecha: dia, motivo });
  await correr(ana, "ver.definir_titulo", { area: ver, nombre: "Zelda", tipo: "Juego", plataforma: "Nintendo", motivo });
  await correr(ana, "ver.anotar_rato", { area: ver, titulo: "Zelda", minutos: 120, fecha: "2026-12-05", motivo });
  await correr(ana, "ver.definir_titulo", { area: ver, nombre: "Pausada", tipo: "Serie", plataforma: "Max", motivo });
  await correr(ana, "ver.anotar_rato", { area: ver, titulo: "Pausada", fecha: "2026-12-06", motivo });
  await correr(ana, "ver.definir_titulo", { area: ver, titulo: "Pausada", estado: "En pausa", motivo });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el costo por hora sale del cargo fijo de Finanzas con el mismo nombre de plataforma y solo cuenta lo vigente en pesos", async () => {
  const r = await correr(ana, "ver.resumen_ver", { area: ver, hoy: HOY });
  const por = Object.fromEntries(r.por_plataforma.map((p: any) => [p.plataforma, p]));
  // 4 capítulos de 45 minutos = 3 horas; 219 pesos entre 3 horas
  assert.deepEqual([por.Netflix.costo_por_hora, por.Netflix.cargo_mes, por.Netflix.cargos], ["73.00", "219.00", ["Netflix estándar"]]);
  assert.equal(por.Nintendo.costo_por_hora, null, "sin cargo que coincida no se dice nada");
  assert.equal(por.Max.costo_por_hora, null, "un cargo en pausa no cuenta");
  assert.equal(r.costo_por_hora.frase, "Netflix te costó $73.00 cada hora este mes.");
});

test("quien no ve Finanzas no recibe el costo, y no se copió nada de Finanzas a Ver y jugar", async () => {
  const mio = (await correr(beto, "ver.crear_ver", { espacio: aparte, motivo })).area;
  await correr(beto, "ver.definir_titulo", { area: mio, nombre: "Dark", tipo: "Serie", plataforma: "Netflix", motivo });
  await correr(beto, "ver.anotar_rato", { area: mio, titulo: "Dark", motivo });
  const r = await correr(beto, "ver.resumen_ver", { area: mio, hoy: HOY });
  assert.equal(r.costo_por_hora, null);
  assert.ok(r.por_plataforma.every((p: any) => p.costo_por_hora === null));
  const admin = await base.admin();
  try {
    assert.equal((await admin.query("select count(*)::int as n from records r join collections c on c.id = r.collection_id where c.owner_module = 'ver' and r.data::text ilike '%21900%'")).rows[0].n, 0);
  } finally {
    await admin.end();
  }
});

test("«Tu día» trae un renglón de lo que está viendo y lleva más de una semana sin tocarse, no lo que está en pausa", async () => {
  const dia = await correr(ana, "nucleo.hoy");
  const r = dia.renglones.filter((x: any) => x.modulo === "ver");
  assert.deepEqual(r.map((x: any) => x.texto), ["Sigues con «Dark»", "Sigues con «Zelda»"]);
  assert.equal(r[0].urgencia, "info");
});

test("«Tu año» suma una lámina con las horas vistas y jugadas", async () => {
  const a = await correr(ana, "nucleo.anio", { anio: 2026 });
  const l = a.laminas.find((x: any) => x.modulo === "ver");
  assert.match(l.frase, /Viste 3 h 45 min y jugaste 2 h este año\./);
  assert.equal(l.dibujo.tipo, "tiras");
  assert.equal(l.dibujo.meses[11], 5.8);
});

test("un juego comprado en «Por comprar» pasa una sola vez, y uno sin comprar no pasa", async () => {
  const d = (await correr(ana, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo })).area;
  const quiero = await correr(ana, "deseados.desear", { area: d, cosa: "Hades", precio: "250", motivo });
  await assert.rejects(correr(ana, "ver.traer_juego", { area: ver, deseado: quiero.deseado, motivo }), /aún no está marcado como comprado/);
  assert.deepEqual((await correr(ana, "ver.juegos_comprados", { area: ver })).comprados, []);
  await correr(ana, "deseados.comprado", { area: d, deseado: quiero.deseado, fecha: "2026-12-20", motivo });
  const lista = (await correr(ana, "ver.juegos_comprados", { area: ver })).comprados;
  assert.deepEqual(lista.map((c: any) => c.cosa), ["Hades"]);
  const t = await correr(ana, "ver.traer_juego", { area: ver, deseado: quiero.deseado, plataforma: "Steam", motivo });
  assert.equal(t.creado, true);
  assert.equal((await correr(ana, "ver.traer_juego", { area: ver, deseado: quiero.deseado, motivo })).repetido, true);
  assert.deepEqual((await correr(ana, "ver.juegos_comprados", { area: ver })).comprados, []);
  const hades = (await correr(ana, "ver.resumen_ver", { area: ver, hoy: HOY })).titulos.find((x: any) => x.nombre === "Hades");
  assert.deepEqual([hades.tipo, hades.estado, hades.plataforma], ["Juego", "Quiero ver", "Steam"]);
});
