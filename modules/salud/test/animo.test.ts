import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosSalud } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";

// «Cómo te sientes» con base real: lo anotado es solo de quien lo escribe, también en un área compartida, y por todas las vías
// de este módulo (acción, base, tablero, resumen, cita, avisos, llaves). El reloj se fija al martes 22 de diciembre de 2026, 10:00 en México.

const registro = createRegistry(acciones);
const AHORA = new Date("2026-12-22T16:00:00Z");
const HOY = "2026-12-22";
const d = (n: number) => new Date(Date.parse(`${HOY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const NOTA_ANA = "NOTA-SECRETA-DE-ANA-5521";
const NOTA_BETO = "NOTA-SECRETA-DE-BETO-8830";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
let llaveDeBeto: Actor;
let llaveDeAna: Actor;

const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (id: string, entrada: object, actor = ana, ahora = AHORA) => runAction(pool, registro, actor, `salud.${id}`, /^(resumen|ver_)/.test(id) ? entrada : { motivo: "preparo la prueba", ...entrada }, ahora) as Promise<any>;
const sql = async (texto: string, params: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const llave = (dueno: Actor, nivel: "read" | "write") =>
  withActor(pool, dueno, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $3, 'llave', $2, 'nodo_zzzzz') returning id", [dueno.userId, randomUUID(), `llave ${randomUUID().slice(0, 6)}`])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: dueno.userId, keyId: k as string };
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'cleo', 'Cleo')", [cleo.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  await sql("update profiles set timezone = 'America/Mexico_City'");
  const hecha = await correr("crear_salud", { espacio });
  area = hecha.area;
  cols = hecha.colecciones;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  llaveDeBeto = await llave(beto, "write");
  llaveDeAna = await llave(ana, "write");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

const elegir = async (actor: Actor, nombre: string) => (await correr("elegir_sintoma", { area, nombre }, actor)).sintoma as string;

test("primer día: sin síntomas ni días, la lectura sale vacía y sin nada que comparar", async () => {
  const r = await correr("ver_animo", { area }, cleo).catch((e) => e);
  assert.ok(r instanceof DomainError, "Cleo no tiene acceso al área");
  const v = await correr("ver_animo", { area });
  assert.deepEqual([v.hoy, v.sintomas, v.dias, v.anotados, v.coincidencias, v.aun_no_alcanza, v.recordatorio], [HOY, [], [], 0, [], null, false]);
  assert.deepEqual(v.de_hoy, { fecha: HOY, animo: null, nota: null, sintomas: [] });
});

test("anotar el día, corregirlo, quitar partes y borrar de verdad", async () => {
  const cabeza = await elegir(ana, "Dolor de cabeza");
  assert.equal(await elegir(ana, "dolor de CABEZA"), cabeza, "el mismo nombre no se repite");
  await correr("anotar_animo", { area, animo: 4, nota: NOTA_ANA });
  await correr("anotar_sintomas", { area, sintomas: [{ sintoma: cabeza, fuerza: 2 }] });
  let v = await correr("ver_animo", { area });
  assert.deepEqual([v.de_hoy.animo, v.de_hoy.nota, v.de_hoy.sintomas], [4, NOTA_ANA, [{ sintoma: cabeza, fuerza: 2 }]]);
  assert.deepEqual([v.anotados, v.bien_o_muy_bien], [1, 1]);
  // corregir un día pasado (hasta 30 días) y no más allá
  await correr("anotar_animo", { area, fecha: d(30), animo: 2 });
  await assert.rejects(correr("anotar_animo", { area, fecha: d(31), animo: 2 }), falla("invalido", /30 días/));
  await assert.rejects(correr("anotar_animo", { area, fecha: d(-1), animo: 2 }), falla("invalido", /aún no llega/));
  await assert.rejects(correr("anotar_sintomas", { area, fecha: d(40), sintomas: [{ sintoma: cabeza, fuerza: 1 }] }), falla("invalido"));
  // quitar la nota deja el ánimo; quitar el ánimo sin nota borra el día
  await correr("anotar_animo", { area, nota: null });
  assert.equal((await correr("ver_animo", { area })).de_hoy.nota, null);
  assert.deepEqual(await sql("select 1 from mood_days where note = $1", [NOTA_ANA]), []);
  await correr("anotar_animo", { area, fecha: d(30), animo: null });
  assert.deepEqual(await sql("select 1 from mood_days where day = $1", [d(30)]), []);
  // un día sin anotar es un día sin renglón, no un día «malo»
  v = await correr("ver_animo", { area });
  assert.deepEqual(v.dias.map((x: any) => x.fecha), [HOY]);
  await correr("quitar_dia_de_animo", { area, fecha: HOY });
  assert.deepEqual(await sql("select (select count(*) from mood_days) + (select count(*) from symptom_days) as n"), [{ n: "0" }]);
});

test("quitar un síntoma conserva su historia y volver a elegirlo la recupera", async () => {
  const [cansancio] = await Promise.all([elegir(ana, "Cansancio")]);
  await correr("anotar_sintomas", { area, fecha: d(3), sintomas: [{ sintoma: cansancio, fuerza: 1 }] });
  await correr("quitar_sintoma", { area, sintoma: cansancio });
  let v = await correr("ver_animo", { area });
  assert.ok(!v.sintomas.some((s: any) => s.id === cansancio), "ya no sale para anotar");
  assert.deepEqual(v.por_sintoma.map((s: any) => [s.nombre, s.archivado, s.dias, s.leves]), [["Cansancio", true, 1, 1]], "su historia se sigue viendo");
  await assert.rejects(correr("anotar_sintomas", { area, sintomas: [{ sintoma: cansancio, fuerza: 1 }] }), falla("no_existe"));
  const otra = await correr("elegir_sintoma", { area, nombre: "cansancio" });
  assert.deepEqual([otra.sintoma, otra.recuperado], [cansancio, true]);
  v = await correr("ver_animo", { area });
  assert.equal(v.por_sintoma[0].dias, 1);
});

test("hasta 12 síntomas a la vez,", async () => {
  for (let i = 1; i <= 12; i++) await elegir(beto, `Síntoma ${i}`);
  await assert.rejects(correr("elegir_sintoma", { area, nombre: "Uno más" }, beto), (e) => e instanceof DomainError);
  const libre = (await sql("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa') returning id", [espacio]))[0].id;
  await assert.rejects(correr("ver_animo", { area: libre }), falla("invalido", /no es de Salud/));
  await sql("delete from symptoms where user_id = $1", [beto.userId]);
});

test("en una Salud compartida cada quien ve solo lo suyo, por la acción y por la base", async () => {
  await correr("quitar_dia_de_animo", { area, fecha: d(3) });
  const ca = await elegir(ana, "Dolor de cabeza");
  const cb = await elegir(beto, "Migraña");
  await correr("anotar_animo", { area, animo: 5, nota: NOTA_ANA });
  await correr("anotar_sintomas", { area, sintomas: [{ sintoma: ca, fuerza: 3 }] });
  await correr("anotar_animo", { area, animo: 1, nota: NOTA_BETO }, beto);
  await correr("anotar_sintomas", { area, sintomas: [{ sintoma: cb, fuerza: 1 }] }, beto);
  const deAna = await correr("ver_animo", { area });
  const deBeto = await correr("ver_animo", { area }, beto);
  assert.equal(deAna.de_hoy.animo, 5);
  assert.equal(deBeto.de_hoy.animo, 1);
  assert.ok(!JSON.stringify(deAna).includes(NOTA_BETO) && !JSON.stringify(deAna).includes("Migraña"), "ni la nota ni el síntoma de Beto");
  assert.ok(!JSON.stringify(deBeto).includes(NOTA_ANA) && !JSON.stringify(deBeto).includes("Dolor de cabeza"));
  // Beto no puede usar un síntoma de Ana ni escribir a nombre de ella
  await assert.rejects(correr("anotar_sintomas", { area, sintomas: [{ sintoma: ca, fuerza: 1 }] }, beto), falla("no_existe"));
  await assert.rejects(correr("quitar_sintoma", { area, sintoma: ca }, beto), falla("no_existe"));
  // la base: con la sesión de cada quien, solo su fila; la dueña del espacio tampoco ve las de Beto
  for (const [actor, tabla] of [[ana, "mood_days"], [beto, "mood_days"], [ana, "symptoms"], [beto, "symptom_days"]] as const) {
    const filas = await withActor(pool, actor, async (tx) => (await tx.query(`select user_id from ${tabla}`)).rows);
    assert.ok(filas.length > 0 && filas.every((f) => f.user_id === actor.userId), `${tabla} de ${actor === ana ? "Ana" : "Beto"}`);
  }
  await assert.rejects(withActor(pool, beto, (tx) => tx.query("insert into mood_days (user_id, area_id, day, mood) values ($1, $2, $3, 3)", [ana.userId, area, d(5)])));
  const fila = await withActor(pool, beto, async (tx) => (await tx.query("update mood_days set mood = 3 where user_id = $1 returning id", [ana.userId])).rowCount);
  assert.equal(fila, 0, "no cambia lo de otra persona");
  const borrado = await withActor(pool, beto, async (tx) => (await tx.query("delete from mood_days where user_id = $1", [ana.userId])).rowCount);
  assert.equal(borrado, 0, "no borra lo de otra persona");
  assert.equal((await sql("select count(*)::int as n from mood_days"))[0].n, 2);
});

test("una persona sin acceso al área no ve nada aunque conozca los ids, y quien pierde el acceso deja de verlo", async () => {
  assert.deepEqual(await withActor(pool, cleo, async (tx) => (await tx.query("select 1 from mood_days union all select 1 from symptoms union all select 1 from symptom_days")).rows), []);
  await sql("update area_grants set level = 'read' where user_id = $1 and area_id = $2", [beto.userId, area]);
  assert.equal((await correr("ver_animo", { area }, beto)).de_hoy.animo, 1, "con acceso de lectura aún ve lo suyo");
  await assert.rejects(correr("anotar_animo", { area, animo: 3 }, beto), falla("sin_permiso"));
  await sql("delete from area_grants where user_id = $1 and area_id = $2", [beto.userId, area]);
  assert.deepEqual(await withActor(pool, beto, async (tx) => (await tx.query("select 1 from mood_days")).rows), []);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
});

test("una llave de la persona ve y anota lo de su dueña como en Medicinas, nunca el texto de la nota, y el de otra persona no ve lo de ella", async () => {
  const v = await correr("ver_animo", { area }, llaveDeAna);
  assert.equal(v.de_hoy.animo, 5);
  assert.ok(!JSON.stringify(v).includes(NOTA_ANA) && !("nota" in v.de_hoy), "sin el texto de la nota");
  assert.ok(!JSON.stringify(v).includes(NOTA_BETO));
  const vb = await correr("ver_animo", { area }, llaveDeBeto);
  assert.equal(vb.de_hoy.animo, 1);
  assert.ok(!JSON.stringify(vb).includes(NOTA_ANA) && !JSON.stringify(vb).includes("Dolor de cabeza"), "la llave de Beto no alcanza lo de Ana");
  const lectora = await llave(ana, "read");
  await assert.rejects(correr("anotar_animo", { area, animo: 2 }, lectora), falla("sin_permiso"));
  const cita = await correr("resumen_para_cita", { area, animo: true, notas: true, dias: 30 }, llaveDeAna);
  assert.ok(!JSON.stringify(cita).includes(NOTA_ANA), "con llave la nota nunca sale en la cita, aunque se pida");
});

test("ninguna otra vía de Salud lo muestra: resumen, tablero, cita sin pedirlo y avisos", async () => {
  const [resumen, cita, hoy] = await Promise.all([correr("resumen_salud", { area }), correr("resumen_para_cita", { area, dias: 30 }), correr("resumen_para_cita", { area, dias: 30, animo: false, coincidencias: false, notas: true })]);
  for (const x of [resumen, cita, hoy]) {
    const t = JSON.stringify(x);
    assert.ok(!t.includes(NOTA_ANA) && !t.includes(NOTA_BETO) && !/animo|sintoma|Dolor de cabeza/i.test(t), "nada de ánimo si no se pidió");
  }
  const tablero = (await sql("select id from dashboards where area_id = $1", [area])).map((r) => r.id as string);
  for (const t of tablero) {
    const r = await correr("ver_tablero_salud", { tablero: t });
    assert.ok(!JSON.stringify(r).includes(NOTA_ANA));
  }
  const registros = await sql("select data::text as t from records where area_id = $1", [area]);
  assert.ok(registros.every((r) => !r.t.includes("NOTA-SECRETA")));
  const avisos = await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area, hoy: HOY, ahora: AHORA, completo: true }));
  assert.ok(!JSON.stringify(avisos).includes("NOTA-SECRETA"));
  assert.ok(!avisos.some((a) => a.tipo === "nota_del_dia"), "el recordatorio empieza apagado");
});

test("la cita pide el ánimo y las coincidencias por separado; la nota solo si se elige", async () => {
  const sin = await correr("resumen_para_cita", { area, animo: true, dias: 30 });
  assert.deepEqual(sin.animo.reparto.map((r: any) => r.dias), [1, 0, 0, 0, 0]);
  assert.equal(sin.animo.dias_anotados, 1);
  assert.ok(!("notas" in sin) && !("coincidencias" in sin));
  assert.ok(!JSON.stringify(sin).includes(NOTA_ANA));
  const con = await correr("resumen_para_cita", { area, animo: true, notas: true, coincidencias: true, dias: 30 });
  assert.deepEqual(con.notas.map((n: any) => n.nota), [NOTA_ANA]);
  assert.deepEqual(con.sintomas.map((s: any) => [s.nombre, s.fuertes]), [["Dolor de cabeza", 1]]);
  assert.deepEqual(con.coincidencias, []);
  // Beto no recibe nada de Ana por la cita
  const deBeto = await correr("resumen_para_cita", { area, animo: true, notas: true, coincidencias: true, dias: 30 }, beto);
  assert.ok(!JSON.stringify(deBeto).includes(NOTA_ANA) && !JSON.stringify(deBeto).includes("Dolor de cabeza"));
});

test("el recordatorio es de cada quien, empieza apagado, no dice nada de lo anotado y se calla si ya anotó", async () => {
  const hoyDe = (actor: Actor) => withActor(pool, actor, (tx) => avisosSalud.hoy({ tx, userId: actor.userId, area, hoy: HOY, ahora: AHORA }));
  await correr("quitar_dia_de_animo", { area, fecha: HOY });
  await correr("recordar_animo", { area, activo: true });
  const a = (await hoyDe(ana)).filter((p) => p.tipo === "nota_del_dia");
  assert.deepEqual(a.map((p) => p.texto), ["Tu nota del día"]);
  assert.equal((await hoyDe(beto)).some((p) => p.tipo === "nota_del_dia"), false, "el de Ana no es de Beto");
  assert.ok(avisosSalud.compartidos?.includes("nota_del_dia"));
  await correr("anotar_animo", { area, animo: 3 });
  assert.equal((await hoyDe(ana)).some((p) => p.tipo === "nota_del_dia"), false, "si ya anotó, no avisa");
  await correr("recordar_animo", { area, activo: false });
});

test("coincidencias: cuentas de días, con los dos lados; sin 10 días anotados de las dos cosas aún no alcanza", async () => {
  await correr("borrar_animo_y_sintomas", { area });
  const cabeza = await elegir(ana, "Dolor de cabeza");
  const sueno = async (dia: string, minutos: number) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.metricas!, change: { kind: "create", data: { fecha: dia, sueno_min: minutos, origen: "manual" } }, reason: "preparo la prueba" }));
  const dia = async (n: number, dolor: number, minutos: number | null) => {
    if (minutos !== null) await sueno(d(n), minutos);
    await correr("anotar_sintomas", { area, fecha: d(n), sintomas: [{ sintoma: cabeza, fuerza: dolor }] });
  };
  // 9 días con las dos cosas: aún no alcanza
  for (let n = 0; n < 9; n++) await dia(n, n < 4 ? 2 : 0, n < 4 ? 300 : 450);
  let v = await correr("ver_animo", { area });
  assert.deepEqual(v.coincidencias, []);
  assert.deepEqual(v.aun_no_alcanza, { titulo: "Dolor de cabeza y poco sueño", anotados: 9 });
  // un décimo día con dolor y poco sueño; 4 días sin dato de sueño no cuentan como «no»
  await dia(9, 1, 330);
  for (let n = 10; n < 14; n++) await dia(n, 3, null);
  v = await correr("ver_animo", { area });
  assert.equal(v.coincidencias.length, 1);
  const c = v.coincidencias[0];
  assert.deepEqual([c.titulo, c.con_frase, c.con, c.sin_frase, c.sin, c.anotados], ["Dolor de cabeza y poco sueño", "Dormiste menos de 6 horas", "5 de 5 días", "Los demás días", "0 de 5 días", 10]);
  assert.ok(!/por |provoca|causa/i.test(JSON.stringify(c)));
  // si los dos lados salen casi iguales no se muestra
  for (let n = 0; n < 10; n++) await correr("anotar_sintomas", { area, fecha: d(n), sintomas: [{ sintoma: cabeza, fuerza: n % 2 }] });
  v = await correr("ver_animo", { area });
  assert.deepEqual(v.coincidencias, []);
});

test("ninguna tabla guarda la nota fuera de la suya: ni el libro ni nada más", async () => {
  await correr("anotar_animo", { area, animo: 2, nota: NOTA_BETO }, beto);
  const tablas = (await sql("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'mood_days'")).map((r) => r.table_name as string);
  for (const t of tablas) {
    const hay = await sql(`select 1 from ${t} x where to_jsonb(x)::text like '%NOTA-SECRETA%' limit 1`).catch(() => []);
    assert.deepEqual(hay, [], `la nota apareció en ${t}`);
  }
  await correr("quitar_dia_de_animo", { area, fecha: HOY }, beto);
  assert.deepEqual(await sql("select 1 from mood_days where note like '%NOTA-SECRETA%'"), [], "quitar borra de verdad");
});
