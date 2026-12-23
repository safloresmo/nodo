import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createDashboard, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction, seedModule } from "@nodo/plugin-sdk";
import { base as definicion } from "../src/acciones.ts";
import { avisosSalud } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";

// Medicinas con base real: marcar una toma baja lo que queda en la misma operación, no se duplica, se deshace, nunca baja de 0 y
// no se ve ni se escribe sin acceso. El reloj se fija al miércoles 23 de diciembre de 2026, 10:00 en México (16:00 UTC).

const registro = createRegistry(acciones);
const AHORA = new Date("2026-12-23T16:00:00Z");
const HOY = "2026-12-23";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};

const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (id: string, entrada: object, actor = ana, ahora = AHORA) => runAction(pool, registro, actor, `salud.${id}`, /^(resumen|ver_)/.test(id) ? entrada : { motivo: "preparo la prueba", ...entrada }, ahora) as Promise<any>;
const crear = (coleccion: string, data: object, actor = ana) => withActor(pool, actor, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba" }));
const registroVivo = async (id: string) => withActor(pool, ana, async (tx) => (await tx.query("select id, version, data, archived from records where id = $1", [id])).rows[0]);
const quedan = async (id: string) => (await registroVivo(id)).data.quedan as number;
const medicina = (extra: object = {}) => crear(cols.medicinas!, { nombre: "Presionil", forma: "Cápsula", color: "Azul", trae: 28, quedan: 10, por_toma: 1, horarios: ["08:00|Al despertar", "22:00|Antes de dormir"], activa: true, ...extra }).then((r) => r.recordId);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  const admin = await base.admin();
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'cleo', 'Cleo')", [cleo.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  await admin.query("update profiles set timezone = 'America/Mexico_City'");
  const hecha = await correr("crear_salud", { espacio });
  area = hecha.area;
  cols = hecha.colecciones;
  await admin.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]);
  await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, espacio, beto.userId]);
  await admin.end();
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("marcar una toma la registra y baja lo que queda; dos toques no la duplican; deshacer la devuelve y se puede marcar otra vez", async () => {
  const m = await medicina();
  const a = await correr("marcar_toma", { area, medicina: m, hora: "08:00" });
  assert.deepEqual([a.repetido, a.estado, a.quedan, a.descontada, a.corregir_cuenta], [false, "tomada", 9, 1, false]);
  assert.equal(await quedan(m), 9);
  // el segundo toque (u otro dispositivo) no cuenta de nuevo
  const b = await correr("marcar_toma", { area, medicina: m, hora: "08:00" });
  assert.deepEqual([b.repetido, b.toma, b.quedan], [true, a.toma, 9]);
  assert.equal(await quedan(m), 9);
  // dos dispositivos a la vez: una sola toma y un solo descuento
  const c = await Promise.all([correr("marcar_toma", { area, medicina: m, hora: "22:00" }), correr("marcar_toma", { area, medicina: m, hora: "22:00" })]);
  assert.equal(c.filter((x) => !x.repetido).length, 1);
  assert.equal(await quedan(m), 8);
  const n = await withActor(pool, ana, async (tx) => (await tx.query("select count(*)::int as n from records where collection_id = $1 and data ->> 'medicina' = $2 and not archived", [cols.tomas, m])).rows[0].n);
  assert.equal(n, 2);
  // deshacer devuelve lo que esa toma descontó y no más
  const d = await correr("deshacer_toma", { area, toma: a.toma });
  assert.deepEqual([d.quedan, d.devuelta], [9, 1]);
  await assert.rejects(correr("deshacer_toma", { area, toma: a.toma }), falla("no_existe"));
  const otra = await correr("marcar_toma", { area, medicina: m, hora: "08:00" });
  assert.deepEqual([otra.repetido, otra.quedan], [false, 8]);
});

test("dos tomas de la misma medicina a la vez no chocan de versión, y deshacer una no toca a la otra", async () => {
  const m = await medicina({ quedan: 10, horarios: ["08:00|Al despertar", "14:00|Con la comida", "22:00|Antes de dormir"] });
  const [x, y] = await Promise.all([correr("marcar_toma", { area, medicina: m, hora: "08:00" }), correr("marcar_toma", { area, medicina: m, hora: "14:00" })]);
  assert.equal(await quedan(m), 8);
  await correr("marcar_toma", { area, medicina: m, hora: "22:00" });
  assert.equal(await quedan(m), 7);
  await correr("deshacer_toma", { area, toma: x.toma });
  assert.equal(await quedan(m), 8, "el comienzo menos lo de las otras dos tomas");
  assert.ok(y.toma);
});

test("lo que queda nunca baja de 0: se marca igual y pide corregir la cuenta; omitir no descuenta", async () => {
  const m = await medicina({ quedan: 0.5, por_toma: 1, horarios: ["08:00|Al despertar", "14:00|Con la comida", "22:00|Antes de dormir"] });
  const a = await correr("marcar_toma", { area, medicina: m, hora: "08:00" });
  assert.deepEqual([a.quedan, a.descontada, a.corregir_cuenta], [0, 0.5, true]);
  const b = await correr("marcar_toma", { area, medicina: m, hora: "14:00" });
  assert.deepEqual([b.quedan, b.descontada, b.corregir_cuenta], [0, 0, true]);
  assert.equal(await quedan(m), 0);
  // deshacer la segunda no suma nada que no se descontó
  assert.deepEqual((await correr("deshacer_toma", { area, toma: b.toma })).quedan, 0);
  assert.equal((await correr("deshacer_toma", { area, toma: a.toma })).quedan, 0.5);
  const o = await correr("marcar_toma", { area, medicina: m, hora: "22:00", omitida: true });
  assert.deepEqual([o.estado, o.quedan, o.descontada, o.corregir_cuenta], ["omitida", 0.5, 0, false]);
  // marcar otra vez una hora ya omitida no la cambia: primero se quita la omisión
  const otra = await correr("marcar_toma", { area, medicina: m, hora: "22:00" });
  assert.deepEqual([otra.repetido, otra.estado, otra.quedan], [true, "omitida", 0.5]);
});

test("las medias descuentan media: dos al día de media pastilla", async () => {
  const m = await medicina({ quedan: 5, por_toma: 0.5 });
  assert.equal((await correr("marcar_toma", { area, medicina: m, hora: "08:00" })).quedan, 4.5);
});

test("una toma de ayer se marca hasta 48 horas después; antes de su día y fuera de su horario, no", async () => {
  const m = await medicina({ quedan: 10, dias: ["lun", "mar", "mié", "jue", "vie"] });
  // ayer martes 22, 8:00 de México: aún no pasan 48 horas
  assert.equal((await correr("marcar_toma", { area, medicina: m, hora: "08:00", fecha: "2026-12-22" })).repetido, false);
  // el lunes 21 a las 8:00 pasaron más de 48 horas (son las 10:00 del miércoles)
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "08:00", fecha: "2026-12-21" }), falla("invalido", /48 horas/));
  // el lunes 21 a las 22:00 todavía cabe: 36 horas
  assert.equal((await correr("marcar_toma", { area, medicina: m, hora: "22:00", fecha: "2026-12-21" })).repetido, false);
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "08:00", fecha: "2026-12-24" }), falla("invalido", /aún no/));
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "09:00" }), falla("invalido", /no tiene una toma/));
  // sábado 26: no toca
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "08:00", fecha: "2026-12-26" }), falla("invalido"));
  // la medianoche: a las 23:30 de México del 23 ya es 24 en UTC, pero hoy sigue siendo 23 para quien toma
  const tarde = new Date("2026-12-24T05:30:00Z");
  assert.equal((await correr("marcar_toma", { area, medicina: m, hora: "22:00" }, ana, tarde)).repetido, false);
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "08:00", fecha: "2026-12-24" }, ana, tarde), falla("invalido", /aún no/));
  const r = await correr("resumen_medicinas", { area }, ana, tarde);
  assert.equal(r.hoy, HOY);
});

test("el resumen simula las tomas: no cuenta dos veces lo de hoy y dice si el tratamiento termina antes", async () => {
  const area = (await correr("crear_salud", { espacio })).area as string;
  const cols: Record<string, string> = (await withActor(pool, ana, (tx) => tx.query("select key, id from collections where area_id = $1", [area]))).rows.reduce((o: Record<string, string>, r: { key: string; id: string }) => ({ ...o, [r.key]: r.id }), {});
  const medicina = (extra: object = {}) => crear(cols.medicinas!, { nombre: "Presionil", forma: "Cápsula", color: "Azul", trae: 28, quedan: 10, por_toma: 1, horarios: ["08:00|Al despertar", "22:00|Antes de dormir"], activa: true, ...extra }).then((r) => r.recordId);
  const dos = await medicina({ nombre: "Magnesio", quedan: 20, avisar_dias: 5 });
  const solo = await medicina({ nombre: "Alergol", forma: "Redonda", color: "Blanco", quedan: 4, por_toma: 1, horarios: ["08:00|Al despertar"], avisar_dias: 5 });
  const corto = await medicina({ nombre: "Antibiótico", quedan: 30, hasta: "2026-12-26", horarios: ["08:00|Al despertar"] });
  const r = await correr("resumen_medicinas", { area });
  assert.equal(r.disponible, true);
  const de = (id: string) => r.medicinas.find((x: any) => x.registro === id);
  assert.deepEqual([de(dos).alcance.dias, de(dos).alcance.se_acaba], [10, "2027-01-02"]);
  assert.deepEqual([de(solo).alcance.dias, de(solo).alcance.hasta], [4, "2026-12-26"]);
  assert.deepEqual([de(corto).alcance.termina_antes, de(corto).alcance.sobran], [true, 26]);
  assert.equal(de(solo).toca_surtir, true);
  assert.equal(de(dos).toca_surtir, false);
  assert.equal(de(corto).toca_surtir, false, "el tratamiento termina antes: no hay nada que surtir");
  assert.equal(r.surtir.medicina, solo);
  assert.equal(r.surtir.despues.nombre, "Magnesio");
  // tomar hoy la de las 8:00 de Alergol: quedan 3, y sigue alcanzando hasta el sábado 26
  await correr("marcar_toma", { area, medicina: solo, hora: "08:00" });
  const s = (await correr("resumen_medicinas", { area })).medicinas.find((x: any) => x.registro === solo);
  assert.deepEqual([s.quedan, s.alcance.dias, s.alcance.hasta], [3, 3, "2026-12-26"]);
  const hoy = (await correr("resumen_medicinas", { area })).tomas_hoy.filter((t: any) => t.medicina === solo);
  assert.deepEqual(hoy.map((t: any) => t.estado), ["tomada"]);
});

test("ya la surtí suma una caja o lo que se diga", async () => {
  const m = await medicina({ quedan: 2, trae: 28 });
  assert.deepEqual(await correr("surtir_medicina", { area, medicina: m }), { quedan: 30, sumadas: 28 });
  assert.equal((await correr("surtir_medicina", { area, medicina: m, cantidad: 3.5 })).quedan, 33.5);
  await assert.rejects(correr("surtir_medicina", { area, medicina: m, cantidad: 1000 }), falla("invalido"));
});

test("quien no tiene acceso no ve ni marca; quien solo lee ve y no marca", async () => {
  const m = await medicina();
  await assert.rejects(correr("resumen_medicinas", { area }, cleo), (e) => e instanceof DomainError);
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "08:00" }, cleo), (e) => e instanceof DomainError);
  assert.equal((await correr("resumen_medicinas", { area }, beto)).disponible, true);
  await assert.rejects(correr("marcar_toma", { area, medicina: m, hora: "08:00" }, beto), falla("sin_permiso"));
  await assert.rejects(correr("surtir_medicina", { area, medicina: m }, beto), falla("sin_permiso"));
  assert.equal(await quedan(m), 10);
});

test("la base impone sus reglas por la vía cruda, sin pasar por ninguna acción", async () => {
  const crudo = (clave: string, data: object, huella: string | null = null) => withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, fingerprint, created_by) values ($1, $2, $3, $4, $5, app.user_id())", [espacio, area, cols[clave], JSON.stringify(data), huella]));
  const buena = { nombre: "Cruda", forma: "Perla", color: "Rojo", trae: 10, quedan: 5, por_toma: 0.5, horarios: ["08:00|Al despertar"] };
  const NI001 = (re: RegExp) => falla("invalido", re);
  await assert.rejects(crudo("medicinas", { ...buena, forma: "Cubo" }), NI001(/forma/));
  await assert.rejects(crudo("medicinas", { ...buena, color: "Morado" }), NI001(/color/));
  await assert.rejects(crudo("medicinas", { ...buena, quedan: -1 }), NI001(/piezas/));
  await assert.rejects(crudo("medicinas", { ...buena, por_toma: 0.3 }), NI001(/piezas/));
  await assert.rejects(crudo("medicinas", { ...buena, horarios: ["8:00|Mañana"] }), NI001(/HH:MM/));
  await assert.rejects(crudo("medicinas", { ...buena, horarios: ["08:00|A", "08:00|B"] }), NI001(/dos horarios/));
  await assert.rejects(crudo("medicinas", { ...buena, horarios: ["01:00|a", "02:00|a", "03:00|a", "04:00|a", "05:00|a", "06:00|a", "07:00|a"] }), NI001(/uno a seis/));
  await assert.rejects(crudo("medicinas", { ...buena, dias: ["lunes"] }), NI001(/día/));
  await assert.rejects(crudo("medicinas", { ...buena, desde: "2026-12-10", hasta: "2026-12-01" }), NI001(/termina antes/));
  await crudo("medicinas", buena);
  const m = await medicina();
  const toma = { medicina: m, fecha: HOY, hora: "08:00", cantidad: 1, descontada: 1, omitida: false };
  await assert.rejects(crudo("tomas", { ...toma, medicina: randomUUID() }), NI001(/no existe/));
  await assert.rejects(crudo("tomas", { ...toma, hora: "8:00" }), NI001(/HH:MM/));
  await assert.rejects(crudo("tomas", { ...toma, descontada: 2 }), NI001(/descuenta más/));
  await assert.rejects(crudo("tomas", { ...toma, omitida: true }), NI001(/omitida/));
  await crudo("tomas", toma);
  await assert.rejects(crudo("tomas", toma), NI001(/ya está registrada/));
  // una medicina de otra área no sirve
  const otra = await correr("crear_salud", { espacio });
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [espacio, otra.area, otra.colecciones.tomas, JSON.stringify({ ...toma, hora: "09:00" })])), NI001(/otra área|no existe/));
});

test("un área de antes no tiene Medicinas hasta que quien la administra la pone al día; hacerlo no toca nada más y repetirlo no hace nada", async () => {
  const { colecciones: todas, ...resto } = definicion;
  const vieja = await withActor(pool, ana, async (tx) => {
    const { createArea } = await import("@nodo/db");
    const a = await createArea(tx, { workspaceId: espacio, name: "Salud vieja", module: "salud", reason: "preparo la prueba" });
    const sembrado = await seedModule(tx, { ...resto, colecciones: Object.fromEntries(Object.entries(todas).filter(([k]) => k !== "medicinas" && k !== "tomas" && k !== "botiquin")) }, a.id, "preparo la prueba");
    return { area: a.id, cols: sembrado.colecciones };
  });
  assert.equal(vieja.cols.medicinas, undefined);
  const agenda = (await crear(vieja.cols.agenda!, { fecha: HOY, que: "Vitamina D", tipo: "Medicamento", hora: "14:00", hecho: false, cada_dias: 1 })).recordId;
  assert.deepEqual((await correr("resumen_medicinas", { area: vieja.area })).disponible, false);
  await assert.rejects(correr("marcar_toma", { area: vieja.area, medicina: randomUUID(), hora: "08:00" }), falla("invalido", /actualizar_salud/));
  // las demás lecturas del área siguen igual
  assert.ok((await correr("resumen_salud", { area: vieja.area })).hoy);
  await assert.rejects(correr("actualizar_salud", { area: vieja.area }, beto), (e) => e instanceof DomainError);
  const puesta = await correr("actualizar_salud", { area: vieja.area });
  assert.deepEqual(puesta.colecciones_creadas, ["medicinas", "tomas", "botiquin"]);
  assert.deepEqual((await correr("actualizar_salud", { area: vieja.area })).colecciones_creadas, []);
  assert.equal((await correr("resumen_medicinas", { area: vieja.area })).disponible, true);
  const vivo = await registroVivo(agenda);
  assert.deepEqual([vivo.version, vivo.archived, vivo.data.hecho], [1, false, false]);
  const { rows } = await withActor(pool, ana, (tx) => tx.query("select key, module_writes_only from collections where area_id = $1 and key in ('medicinas', 'tomas') order by key", [vieja.area]));
  assert.deepEqual(rows.map((r) => [r.key, r.module_writes_only]), [["medicinas", false], ["tomas", true]]);
});

test("avisos: las tomas de hoy y lo que toca surtir salen una vez; el medicamento de la agenda que pasó a Medicinas deja de avisar sin borrarse", async () => {
  const a = await correr("crear_salud", { espacio });
  const agenda = (await crear(a.colecciones.agenda, { fecha: HOY, que: "Vitamina D", tipo: "Medicamento", hora: "14:00", hecho: false, cada_dias: 1 })).recordId;
  const hoy = () => withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy: HOY, ahora: AHORA }));
  const antes = await hoy();
  assert.deepEqual(antes.filter((p) => p.tipo === "cita").map((p) => p.texto), ["Vitamina D a las 14:00"]);
  const vit = (await crear(a.colecciones.medicinas, { nombre: "Vitamina D", forma: "Perla", color: "Ámbar", trae: 30, quedan: 3, por_toma: 1, horarios: ["14:00|Con la comida"], avisar_dias: 5, activa: true, de_agenda: agenda })).recordId;
  const despues = await hoy();
  assert.deepEqual(despues.filter((p) => p.tipo === "cita"), [], "no se avisa dos veces");
  assert.deepEqual(despues.filter((p) => p.tipo === "toma").map((p) => [p.texto, p.hora, p.fecha]), [["Vitamina D, con la comida", "14:00", HOY]]);
  assert.deepEqual(despues.filter((p) => p.tipo === "surtir").map((p) => p.texto), ["Vitamina D toca surtir"]);
  assert.equal(new Set(despues.map((p) => p.clave)).size, despues.length);
  assert.equal((await registroVivo(agenda)).archived, false, "la agenda sigue ahí");
  // marcada la toma, ya no avisa de ella
  await runAction(pool, registro, ana, "salud.marcar_toma", { area: a.area, medicina: vit, hora: "14:00", motivo: "prueba" }, AHORA);
  assert.deepEqual((await hoy()).filter((p) => p.tipo === "toma"), []);
  // una pausada no avisa
  const version = (await registroVivo(vit)).version;
  await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.colecciones.medicinas, recordId: vit, change: { kind: "update", patch: { activa: false }, version }, reason: "pausa" }));
  assert.deepEqual((await hoy()).filter((p) => p.tipo === "surtir"), []);
});

test("ningún tablero lee medicinas ni tomas: tampoco un enlace público ni un widget", async () => {
  const a = await correr("crear_salud", { espacio });
  await crear(a.colecciones.medicinas, { nombre: "Secreta", forma: "Redonda", color: "Blanco", trae: 10, quedan: 10, por_toma: 1, horarios: ["08:00|Al despertar"] });
  const t = await withActor(pool, ana, (tx) => createDashboard(tx, { areaId: a.area, name: "Espía", definition: { bloques: [{ id: "x", tipo: "lista", ancho: 6, opciones: { titulo: "Medicinas", coleccion: a.colecciones.medicinas, campos: ["nombre"] } }] }, reason: "prueba" }));
  const v = await correr("ver_tablero_salud", { tablero: t.id });
  assert.doesNotMatch(JSON.stringify(v.datos), /Secreta/);
});

test("el resumen para tu cita lleva Medicinas solo si se pide: horarios y tomas marcadas de las programadas", async () => {
  const a = await correr("crear_salud", { espacio });
  const m = (await crear(a.colecciones.medicinas, { nombre: "Presionil", forma: "Cápsula", color: "Azul", trae: 28, quedan: 20, por_toma: 1, horarios: ["08:00|Al despertar", "22:00|Antes de dormir"], desde: "2026-12-20", activa: true })).recordId;
  for (const [h, f] of [["08:00", "2026-12-20"], ["22:00", "2026-12-20"], ["08:00", "2026-12-21"]]) await runAction(pool, registro, ana, "salud.marcar_toma", { area: a.area, medicina: m, hora: h, fecha: f, motivo: "prueba" }, new Date("2026-12-21T20:00:00Z"));
  await runAction(pool, registro, ana, "salud.marcar_toma", { area: a.area, medicina: m, hora: "22:00", fecha: "2026-12-21", omitida: true, motivo: "prueba" }, new Date("2026-12-21T20:00:00Z"));
  const sin = await correr("resumen_para_cita", { area: a.area, dias: 30, hoy: HOY });
  assert.equal("medicinas" in sin, false);
  const con = await correr("resumen_para_cita", { area: a.area, dias: 30, hoy: HOY, medicinas: true });
  // del 20 al 23 tocaban 8 tomas: 3 tomadas y 1 omitida
  assert.deepEqual(con.medicinas, [{ nombre: "Presionil", horarios: ["8:00", "22:00"], desde: "2026-12-20", programadas: 8, tomadas: 3, omitidas: 1 }]);
});

test("actualizar_salud automática: reemplaza dos veces sin copia, respeta lo editado y lo archivado, y no la hace quien solo lee", async () => {
  const a = await correr("crear_salud", { espacio });
  const filas = () => withActor(pool, ana, async (tx) => (await tx.query("select id, name, version, factory_version, visible from dashboards where area_id = $1 order by name, id", [a.area])).rows);
  const tocar = (id: string, set: string) => withActor(pool, ana, (tx) => tx.query(`update dashboards set ${set} where id = $1`, [id]));
  const automatica = (entrada: object = {}) => correr("actualizar_salud", { area: a.area, automatico: true, ...entrada });
  const total = (await filas()).length;
  const [uno] = await filas();

  await tocar(uno!.id, "definition = jsonb_set(definition, '{bloques}', '[]')");
  assert.deepEqual((await automatica()).tableros_cambiados, [uno!.name]);
  await tocar(uno!.id, "definition = jsonb_set(definition, '{bloques}', '[]')");
  assert.deepEqual((await automatica()).tableros_cambiados, [uno!.name]);
  assert.equal((await filas()).length, total);
  assert.deepEqual((await filas()).find((t) => t.id === uno!.id)!.version, 3);

  await tocar(uno!.id, "definition = jsonb_set(definition, '{bloques}', '[]'), version = version + 1");
  assert.deepEqual((await automatica()).tableros_cambiados, []);
  assert.equal((await filas()).length, total);

  await tocar(uno!.id, "visible = false, name = 'Mío', version = version + 1");
  assert.deepEqual((await automatica()).tableros_cambiados, []);
  assert.equal((await filas()).length, total);
  // sin «automatico» es como siempre: lo que falta se crea
  assert.deepEqual((await correr("actualizar_salud", { area: a.area })).tableros_cambiados, [uno!.name]);

  await assert.rejects(correr("actualizar_salud", { area: a.area, automatico: true }, beto), (e) => e instanceof DomainError);
});
