import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Semanas cotizadas con base real: periodos y constancia inventados. Lo que se prueba: las fechas malas se rechazan, una semana no cuenta
// dos veces, las reglas de cada año son datos que con una llave solo se proponen, y otra persona no ve nada.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let llaves = 0;
const f = (n: string) => `finanzas.${n}`;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const HOY = "2026-12-22";

async function areaNueva() {
  const { area, colecciones } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  const lee = async (clave: string) => (await withActor(pool, ana, (tx) => tx.query("select id, version, data from records where collection_id = $1 and not archived order by created_at", [colecciones[clave]]))).rows as { id: string; version: number; data: any }[];
  const llave = (nivel: string): Promise<Actor> =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${++llaves}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  const semanas = () => correr(ana, f("semanas_cotizadas"), { area, hoy: HOY });
  return { area: area as string, colecciones: colecciones as Record<string, string>, lee, llave, semanas };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("periodos: se anotan, no se encima ninguna semana, las fechas malas se rechazan y todo se deshace", async () => {
  const a = await areaNueva();
  assert.equal((await a.semanas()).vacio, true);
  const uno = await correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "Papelería de ejemplo", desde: "2020-01-01", hasta: "2020-01-28", motivo: "anoto" });
  assert.equal(uno.semanas_en_total, 4);
  const dos = await correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "Taller de ejemplo", desde: "2020-01-15", hasta: "2020-02-11", motivo: "anoto" });
  assert.equal(dos.semanas_en_total, 6, "dos semanas se enciman y cuentan una vez");
  assert.match(dos.avisos.join(" "), /se encima/);

  await assert.rejects(correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "Mal", desde: "2020-03-01", hasta: "2020-02-01", motivo: "x" }), falla("invalido", /antes de empezar/));
  await assert.rejects(correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "Futuro", desde: "2999-01-01", motivo: "x" }), falla("invalido", /después de hoy/));
  assert.equal((await a.lee("semanas_periodos")).length, 2);

  const cambio = await correr(ana, f("cambiar_periodo_de_semanas"), { area: a.area, periodo: uno.periodo, version: uno.version, hasta: "2020-01-14", motivo: "corrijo" });
  assert.equal(cambio.semanas_en_total, 6 - 0, "queda de 01-01 a 01-14 y 01-15 a 02-11: 42 días");
  await assert.rejects(correr(ana, f("cambiar_periodo_de_semanas"), { area: a.area, periodo: uno.periodo, version: cambio.version, hasta: "2019-01-01", motivo: "x" }), falla("invalido", /antes de empezar/));
  await assert.rejects(correr(ana, f("cambiar_periodo_de_semanas"), { area: a.area, periodo: uno.periodo, version: 1, nombre: "Otro", motivo: "x" }), (e) => e instanceof DomainError);

  const q = await correr(ana, f("quitar_periodo_de_semanas"), { area: a.area, periodo: dos.periodo, version: dos.version, motivo: "no era" });
  assert.equal(q.semanas_en_total, 2);
  await correr(ana, f("deshacer_operacion"), { lote: q.lote, motivo: "sí era" });
  assert.equal((await a.semanas()).nodo.semanas, 6);
});

test("constancia: lo que no cuadra se dice con su mensaje; descuentos mayores que el total y régimen mal puesto se rechazan", async () => {
  const a = await areaNueva();
  await correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "Imprenta de ejemplo", desde: "2020-01-06", hasta: "2021-01-03", motivo: "anoto" });
  const c = await correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, total: 40, fecha: "2021-01-31", regimen: "ley97", nacimiento: 1990, motivo: "mi constancia" });
  assert.equal(c.cuadra, false);
  const l = await a.semanas();
  assert.equal(l.comparacion.diferencia, -12);
  assert.match(l.mensaje_para_el_imss, /reconoce 40 semanas/);
  assert.equal(l.regimen, "ley97");
  assert.equal(l.anio_de_los_60, 2050);
  assert.match(l.falta.join(" "), /2050/, "sin regla de ese año, se dice");

  await assert.rejects(correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, reintegradas: 5, motivo: "x" }), falla("invalido", /reintegradas/));
  // el total de la constancia ya es neto: descontar más que el total no se rechaza
  await correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, descontadas: 41, reintegradas: 0, motivo: "desempleo" });
  assert.equal((await a.semanas()).llevas, 40);
  await assert.rejects(correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, fecha: null, motivo: "x" }), falla("invalido", /juntas/));
  await assert.rejects(correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, regimen: "ley1", motivo: "x" }), (e) => e instanceof DomainError);
  await assert.rejects(correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, fecha: "2999-01-01", total: 50, motivo: "x" }), falla("invalido", /después de hoy/));
  // un solo registro vivo, y lo que no se manda no se toca
  await correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, descontadas: 10, reintegradas: 4, motivo: "desempleo" });
  const vivos = await a.lee("semanas_datos");
  assert.equal(vivos.length, 1);
  assert.deepEqual([vivos[0]!.data.total, vivos[0]!.data.descontadas, vivos[0]!.data.regimen], [40, 10, "ley97"]);
  const quitada = await correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, regimen: null, motivo: "no sé" });
  assert.equal((await a.semanas()).regimen, null);
  assert.ok(quitada.lote);
});

test("reglas por año: datos con fuente que no se pisan; con una llave solo se proponen y una persona las aprueba", async () => {
  const a = await areaNueva();
  const regla = { area: a.area, regimen: "ley97", desde_ejercicio: 2098, hasta_ejercicio: 2098, semanas: 100, fundamento: "de ejemplo", fuente: "de ejemplo", comprobada: "2026-12-22", motivo: "la anoto" };
  const hecha = await correr(ana, f("fijar_semanas_requeridas"), regla);
  assert.equal(hecha.semanas, 100);
  await assert.rejects(correr(ana, f("fijar_semanas_requeridas"), { ...regla, hasta_ejercicio: null }), falla("invalido", /no se pisan/));
  await assert.rejects(correr(ana, f("fijar_semanas_requeridas"), { ...regla, desde_ejercicio: 2099, hasta_ejercicio: 2098 }), falla("invalido", /hasta_ejercicio/));
  await correr(ana, f("fijar_semanas_requeridas"), { ...regla, regimen: "ley73", desde_ejercicio: 2090, hasta_ejercicio: null, semanas: 50 });
  assert.equal((await a.semanas()).reglas.length, 2);

  const agente = await a.llave("write");
  const nueva = { ...regla, desde_ejercicio: 2099, hasta_ejercicio: 2099, semanas: 110, motivo: "propongo" };
  const pedida = await correr(agente, f("fijar_semanas_requeridas"), nueva).catch((e) => e);
  assert.ok(pedida instanceof DomainError && (pedida.detail as any)?.solicitud);
  assert.equal((await a.lee("semanas_reglas")).length, 2);
  assert.equal(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, (pedida.detail as any).solicitud)), true);
  assert.equal((await correr(agente, f("fijar_semanas_requeridas"), nueva)).semanas, 110);
  // con «prueba» no pide nada y no deja nada
  const ensayo = await correr(agente, f("fijar_semanas_requeridas"), { ...nueva, desde_ejercicio: 2100, hasta_ejercicio: 2100, prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await a.lee("semanas_reglas")).length, 3);
  // un lector lee pero no escribe
  const lector = await a.llave("read");
  assert.ok((await correr(lector, f("semanas_cotizadas"), { area: a.area, hoy: HOY })).estimado);
  await assert.rejects(correr(lector, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "X", desde: "2020-01-01", motivo: "x" }), falla("sin_permiso"));
});

test("otra persona no ve nada, ni por la acción ni por la base; un área anterior se pone al día", async () => {
  const a = await areaNueva();
  await correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "Privado", desde: "2020-01-01", hasta: "2020-06-30", motivo: "anoto" });
  await correr(ana, f("capturar_constancia_de_semanas"), { area: a.area, nacimiento: 1980, motivo: "anoto" });
  await assert.rejects(correr(beto, f("semanas_cotizadas"), { area: a.area }), (e) => e instanceof DomainError);
  await assert.rejects(correr(beto, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "X", desde: "2020-01-01", motivo: "x" }), (e) => e instanceof DomainError);
  const vistos = await withActor(pool, beto, (tx) => tx.query("select count(*)::int as n from records where area_id = $1", [a.area]));
  assert.equal(vistos.rows[0].n, 0);

  const admin = await base.admin();
  try {
    await admin.query("alter table collections disable trigger user");
    const ids = [a.colecciones.semanas_periodos, a.colecciones.semanas_datos, a.colecciones.semanas_reglas];
    await admin.query("delete from records where collection_id = any($1::uuid[])", [ids]);
    await admin.query("delete from collections where id = any($1::uuid[])", [ids]);
    await admin.query("alter table collections enable trigger user");
  } finally {
    await admin.end();
  }
  assert.equal((await a.semanas()).area_al_dia, false);
  await assert.rejects(correr(ana, f("anotar_periodo_de_semanas"), { area: a.area, nombre: "X", desde: "2020-01-01", motivo: "x" }), falla("invalido", /actualizar_area/));
  const u = await correr(ana, f("actualizar_area"), { area: a.area, motivo: "al día" });
  assert.deepEqual(u.creadas.sort(), ["semanas_datos", "semanas_periodos", "semanas_reglas"]);
  assert.equal((await a.semanas()).area_al_dia, true);
});
