import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { conActor, crearServidorMcp } from "@nodo/mcp";
import { acciones as accionesNucleo, instrucciones, temas } from "@nodo/nucleo";
import { accionesPersonas } from "@nodo/personas";
import { createRegistry, runAction, tiposDeAviso } from "@nodo/plugin-sdk";
import { pendientesDe } from "@nodo/worker";

// Personas con Postgres real: es solo de quien lo escribe y se abre a las llaves únicamente si su dueño lo pide; las ligas con
// «Para regalar», Casa y cuentas entre amigos solo existen si él las hace y no duplican a nadie; los avisos no culpan.

const registro = createRegistry([...accionesNucleo, ...accionesCasa, ...accionesFinanzas, ...accionesPersonas([...accionesNucleo, ...accionesCasa, ...accionesFinanzas])]);
const AHORA = new Date("2026-12-23T16:00:00Z");
const NOMBRE_SECRETO = "Secreta-Marta-7741";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let casa = "";
let finanzas = "";
let llave: Actor;
let llaveWidget: Actor;
let llaveEnlace: Actor;
let marta = "";

const correr = (actor: Actor, id: string, entrada: object = {}) => runAction(pool, registro, actor, id, entrada, AHORA) as Promise<any>;
const falla = (codigo: string) => (e: any) => e?.code === codigo;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const comoActor = async <T>(actor: Actor, texto: string, params: unknown[] = []): Promise<T[]> => withActor(pool, actor, async (tx) => (await tx.query(texto, params)).rows);
const nuevaLlave = async (kind: string): Promise<Actor> => {
  const k = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, $3, $4, 'nodo_xxxxx') returning id", [ana.userId, kind, kind, randomUUID()]))[0].id as string;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, casa, espacio]);
  return { userId: ana.userId, keyId: k };
};
const TABLAS = ["people", "people_talks", "people_notes", "people_links", "people_settings"];
const cliente = async (actor: Actor) => {
  const handler = crearServidorMcp({ pool, registry: registro, instrucciones, temas });
  const transport = new StreamableHTTPClientTransport(new URL("http://nodo.test/mcp"), { fetch: (url, init) => handler.fetch(new Request(url, init), { authInfo: conActor(actor) }) });
  const c = new Client({ name: "prueba", version: "1" });
  await c.connect(transport);
  return c;
};
const herramientas = async (actor: Actor) => {
  const c = await cliente(actor);
  try {
    return (await c.listTools()).tools.map((t) => t.name).filter((n) => /persona|hablamos|recuerdo|charla/.test(n));
  } finally {
    await c.close();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  casa = (await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "preparo la prueba" })).area;
  finanzas = (await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: "preparo la prueba" })).area;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [casa, espacio, beto.userId]);
  llave = await nuevaLlave("llave");
  llaveWidget = await nuevaLlave("widget");
  llaveEnlace = await nuevaLlave("enlace");
  marta = (await correr(ana, "personas.guardar_persona", { nombre: NOMBRE_SECRETO, relacion: "Tu hermana", circulo: 1 })).persona.id;
  await correr(ana, "personas.anotar_recuerdo", { persona: marta, tipo: "no_come", texto: "RECUERDO-SECRETO" });
  await correr(ana, "personas.hablamos", { persona: marta, nota: "NOTA-SECRETA" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("cerrada (por omisión), una llave no ve ni cambia nada de Personas por ninguna vía", async () => {
  for (const t of TABLAS) assert.deepEqual(await comoActor(llave, `select * from ${t}`), [], `${t} con llave`);
  const intentos: [string, object][] = [["ver_personas", {}], ["ver_persona", { persona: marta }], ["hablamos", { persona: marta }], ["guardar_persona", { nombre: "Intrusa" }], ["anotar_recuerdo", { persona: marta, tipo: "otro", texto: "x" }], ["archivar_persona", { persona: marta, version: 1 }], ["quitar_charla", { charla: randomUUID() }], ["quitar_recuerdo", { recuerdo: randomUUID() }]];
  for (const [id, e] of intentos) await assert.rejects(correr(llave, `personas.${id}`, e), falla("sin_permiso"), id);
  await assert.rejects(comoActor(llave, "insert into people (user_id, name) values ($1, 'Intrusa')", [ana.userId]), /row-level security|violates/);
  assert.deepEqual(await herramientas(llave), [], "ni sus nombres salen en la lista de herramientas");
  const c = await cliente(llave);
  const cap = JSON.stringify(await c.callTool({ name: "capacidades", arguments: {} }));
  await c.close();
  assert.ok(!/ver_personas|hablamos/.test(cap), "ni en «capacidades»");
  assert.ok(!JSON.stringify(await sql("select * from ledger")).includes(NOMBRE_SECRETO), "el libro no lo guarda");
});

test("ningún otro usuario lo ve, tampoco con su cuenta ni con sus llaves", async () => {
  for (const t of TABLAS) assert.deepEqual(await comoActor(beto, `select * from ${t}`), [], t);
  assert.deepEqual((await correr(beto, "personas.ver_personas")).personas, []);
  await assert.rejects(correr(beto, "personas.hablamos", { persona: marta }), falla("no_existe"));
});

test("una llave no puede abrir Personas por sí misma: ni la acción ni la fila", async () => {
  await assert.rejects(correr(llave, "personas.abrir_a_llaves", { abierta: true }), falla("sin_permiso"));
  await assert.rejects(comoActor(llave, "insert into people_settings (user_id, open_to_keys) values ($1, true)", [ana.userId]), /row-level security|violates/);
  assert.deepEqual(await sql("select * from people_settings"), []);
  assert.deepEqual(await herramientas(llave), []);
});

test("abierta por su dueño, una llave de la persona la ve y la usa; un widget o un enlace, nunca", async () => {
  assert.equal((await correr(ana, "personas.abrir_a_llaves", { abierta: true })).abierta, true);
  assert.equal((await correr(ana, "personas.ver_personas")).abierta_a_llaves, true);
  const r = await correr(llave, "personas.ver_personas");
  assert.equal(r.abierta_a_llaves, true);
  assert.deepEqual(r.personas.map((p: any) => p.nombre), [NOMBRE_SECRETO]);
  assert.equal((await correr(llave, "personas.hablamos", { persona: marta, nota: "desde la llave" })).persona.ultima.nota, "desde la llave");
  const nombres = await herramientas(llave);
  assert.ok(nombres.includes("ver_personas") && nombres.includes("hablamos"));
  for (const cerrada of ["abrir_a_llaves", "ligar", "desligar", "ofrecer_ligas"]) assert.ok(!nombres.includes(cerrada), `${cerrada} es solo de la persona`);
  for (const t of TABLAS.filter((x) => x !== "people_settings" && x !== "people_links")) assert.ok((await comoActor(llave, `select * from ${t}`)).length > 0 || t === "people_notes" || t === "people_talks", t);
  assert.deepEqual(await comoActor(llave, "select * from people_links"), [], "lo ligado no lo ve ninguna llave");
  assert.deepEqual(await comoActor(llave, "select * from people_settings"), [], "ni el ajuste");
  // no puede cerrarlo ni abrirlo de otro modo
  assert.equal((await comoActor(llave, "update people_settings set open_to_keys = false")).length, 0);
  assert.equal((await sql("select open_to_keys from people_settings"))[0].open_to_keys, true);
  for (const k of [llaveWidget, llaveEnlace]) {
    for (const t of TABLAS) assert.deepEqual(await comoActor(k, `select * from ${t}`), [], `${t} con una llave de widget o enlace`);
    await assert.rejects(correr(k, "personas.ver_personas"), (e: any) => ["sin_permiso", "no_existe"].includes(e.code));
  }
  assert.deepEqual(await comoActor(beto, "select * from people"), []);
});

test("al cerrarla otra vez, la llave vuelve a no ver nada", async () => {
  await correr(ana, "personas.abrir_a_llaves", { abierta: false });
  assert.deepEqual(await comoActor(llave, "select * from people"), []);
  await assert.rejects(correr(llave, "personas.ver_personas"), falla("sin_permiso"));
  assert.deepEqual(await herramientas(llave), []);
});

test("Para regalar: se liga solo si ella lo pide, sin duplicar, y el cumpleaños sale de allá", async () => {
  const gift = (await correr(ana, "nucleo.guardar_persona_de_regalos", { nombre: "Marta R.", relacion: "Tu hermana", fechas: [{ tipo: "cumple", mes: 1, dia: 6, anio: 1995 }] })).persona.id;
  // sin ligar, Personas no sabe nada de ella
  assert.equal((await correr(ana, "personas.ver_persona", { persona: marta })).persona.cumple, null);
  const op = await correr(ana, "personas.ofrecer_ligas", { persona: marta });
  const oferta = op.opciones.find((o: any) => o.tipo === "regalos");
  assert.deepEqual([oferta.nombre, oferta.ref], ["Marta R.", { persona: gift }]);
  await assert.rejects(correr(ana, "personas.ligar", { persona: marta, tipo: "regalos", ref: { persona: randomUUID() } }), falla("no_existe"));
  const l = await correr(ana, "personas.ligar", { persona: marta, tipo: "regalos", ref: { persona: gift } });
  assert.deepEqual(l.persona.ligas, ["regalos"]);
  assert.deepEqual(l.persona.cumple, { mes: 1, dia: 6, anio: 1995, proxima: "2027-01-06", dias: 14, texto: "cumple 32", de: "regalos" });
  const ver = await correr(ana, "personas.ver_persona", { persona: marta });
  assert.deepEqual(ver.ligas, [{ tipo: "regalos", nombre: "Marta R.", detalle: "En Para regalar", ir: `/regalos/${gift}` }]);
  // la misma persona de Regalos no se liga a otra
  const otra = (await correr(ana, "personas.guardar_persona", { nombre: "Otra Marta" })).persona.id;
  assert.ok(!(await correr(ana, "personas.ofrecer_ligas", { persona: otra })).opciones.some((o: any) => o.tipo === "regalos"));
  await assert.rejects(correr(ana, "personas.ligar", { persona: otra, tipo: "regalos", ref: { persona: gift } }), falla("no_existe"));
  // y nada se copió a Regalos
  assert.equal((await correr(ana, "nucleo.leer_regalos")).personas.length, 1);
  // desligar no borra allá
  assert.deepEqual((await correr(ana, "personas.desligar", { persona: marta, tipo: "regalos" })).persona.ligas, []);
  assert.equal((await correr(ana, "nucleo.leer_regalos")).personas.length, 1);
  // otra persona no ve lo de Regalos de Ana ni por Personas
  assert.deepEqual((await correr(beto, "personas.ofrecer_ligas", { persona: marta }).catch((e) => ({ error: e.code }))), { error: "no_existe" });
  await correr(ana, "personas.ligar", { persona: marta, tipo: "regalos", ref: { persona: gift } });
});

test("Casa: se ofrece quien vive en casa (no tú) y se liga; sale como «vive en tu casa»", async () => {
  const op = await correr(ana, "personas.ofrecer_ligas", { persona: marta });
  const c = op.opciones.filter((o: any) => o.tipo === "casa");
  assert.deepEqual(c.map((o: any) => o.nombre), ["Beto"]);
  const l = await correr(ana, "personas.ligar", { persona: marta, tipo: "casa", ref: c[0].ref });
  assert.deepEqual(l.persona.ligas.sort(), ["casa", "regalos"]);
  const ligas = (await correr(ana, "personas.ver_persona", { persona: marta })).ligas;
  assert.deepEqual(ligas.find((x: any) => x.tipo === "casa"), { tipo: "casa", nombre: "Beto", detalle: "Vive en tu casa", ir: `/a/${casa}` });
});

test("Cuentas entre amigos: se ofrece cada amigo de cada cuenta y la liga dice quién debe a quién", async () => {
  await correr(ana, "finanzas.crear_cuenta_de_amigos", { area: finanzas, nombre: "Playa", tu_nombre: "Ana", amigos: ["Bruno"], motivo: "preparo la prueba" });
  await correr(ana, "finanzas.anotar_gasto_de_amigos", { area: finanzas, grupo: "Playa", concepto: "Súper", monto: "200", division: "igual", pago: "Bruno", motivo: "preparo la prueba" });
  const op = await correr(ana, "personas.ofrecer_ligas", { persona: marta });
  const a = op.opciones.find((o: any) => o.tipo === "amigos");
  assert.deepEqual([a.nombre, a.detalle], ["Bruno", "En «Playa»"]);
  await correr(ana, "personas.ligar", { persona: marta, tipo: "amigos", ref: a.ref });
  const l = (await correr(ana, "personas.ver_persona", { persona: marta })).ligas.find((x: any) => x.tipo === "amigos");
  assert.equal(l.nombre, "Bruno");
  assert.match(l.detalle, /^En «Playa»: le debes \$100/);
  assert.equal(l.ir, `/a/${finanzas}/finanzas/amigos`);
});

test("una llave abierta ve a la persona pero nunca lo ligado ni lo de otras apps", async () => {
  await correr(ana, "personas.abrir_a_llaves", { abierta: true });
  const ver = await correr(llave, "personas.ver_persona", { persona: marta });
  assert.deepEqual(ver.ligas, []);
  assert.deepEqual(ver.persona.ligas, [], "ni siquiera los tipos");
  await assert.rejects(correr(llave, "personas.ligar", { persona: marta, tipo: "casa", ref: {} }), falla("sin_permiso"));
  await correr(ana, "personas.abrir_a_llaves", { abierta: false });
});

test("los avisos: el cumpleaños de hoy avisa, el de Regalos no se repite y lo de saludar es solo informativo y se puede apagar", async () => {
  const ceci = (await correr(ana, "personas.guardar_persona", { nombre: "Ceci", circulo: 0, cumple: { mes: 12, dia: 23 } })).persona.id;
  const luis = (await correr(ana, "personas.guardar_persona", { nombre: "Luis", circulo: 1, cumple: { mes: 12, dia: 28 } })).persona.id;
  await sql("update people set created_at = '2026-01-01' where id = any ($1)", [[ceci, luis]]);
  const hoy = "2026-12-23";
  const dia = await withActor(pool, ana, (tx) => pendientesDe(tx, ana.userId, hoy, [], [], AHORA));
  const textos = JSON.stringify(dia);
  assert.match(textos, /Hoy cumple Ceci/);
  assert.ok(!/Luis/.test(textos), "el de dentro de cinco días no avisa por la mañana");
  assert.ok(!/saludar/i.test(textos), "lo de saludar no se manda");
  // «Hoy» (completo) suma lo de la semana y a quienes quizá se quiera saludar, sin urgencia ni cuenta de días de culpa
  const tipos = tiposDeAviso().map((t) => t.id);
  assert.ok(tipos.includes("persona_cumple") && tipos.includes("persona_saludar"));
  const hoyCompleto = ((await correr(ana, "nucleo.hoy")).renglones as any[]).filter((r) => r.modulo === "personas");
  const cumplesHoy = hoyCompleto.filter((r: any) => r.tipo === "persona_cumple").map((r: any) => r.texto);
  assert.deepEqual(cumplesHoy.sort(), ["Cumpleaños de Luis", "Hoy cumple Ceci"]);
  const saludar = hoyCompleto.filter((r: any) => r.tipo === "persona_saludar");
  assert.ok(saludar.length >= 1 && saludar.length <= 3);
  for (const s of saludar) assert.equal(s.urgencia, "info", "sin urgencia");
  assert.ok(saludar.every((s: any) => /^Quizá quieras saludar a /.test(s.texto) && s.ir.startsWith("/personas/")));
  // Marta está ligada a Regalos: su cumpleaños no se avisa dos veces aquí
  assert.ok(!hoyCompleto.some((r: any) => /Marta/.test(r.texto) && r.tipo === "persona_cumple"));
});
