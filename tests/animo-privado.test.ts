import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesNucleo } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";

// «Cómo te sientes» es lo más sensible que guarda Nodo. Aquí se prueba, vía por vía, que lo que Ana anotó en una Salud compartida con
// Beto no lo ve nadie más: la acción, la base, el tablero, el widget y el enlace público, la búsqueda, el libro, la lectura de
// registros, «Hoy», los avisos y el conector de otra persona. El reloj se fija al martes 22 de diciembre de 2026, 10:00 en México.

const registro = createRegistry([...accionesNucleo, ...accionesSalud]);
const AHORA = new Date("2026-12-22T16:00:00Z");
const NOTA = "NOTA-SECRETA-ANA-7741";
const SINTOMA = "Migraña-secreta-7741";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let tablero = "";
let llaveWidget: Actor;
let llaveEnlace: Actor;
let llaveDeBeto: Actor;
const correr = (actor: Actor, id: string, entrada: object = {}) => runAction(pool, registro, actor, id, entrada, AHORA) as Promise<any>;
const sql = async (texto: string, params: unknown[] = []) => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const sinRastro = (x: unknown, que: string) => assert.ok(!JSON.stringify(x).includes("7741") && !JSON.stringify(x).includes(SINTOMA), `${que} deja ver lo de Ana`);
const llave = (dueno: Actor, tipo: string, nivel: string) =>
  withActor(pool, dueno, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, $3, $4, 'nodo_xxxxx') returning id", [dueno.userId, `k-${randomUUID().slice(0, 8)}`, tipo, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: dueno.userId, keyId: k as string };
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  await sql("update profiles set timezone = 'America/Mexico_City'");
  const s = await correr(ana, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "preparo la prueba" });
  area = s.area;
  tablero = s.tableros[0];
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  const sintoma = (await correr(ana, "salud.elegir_sintoma", { area, nombre: SINTOMA, motivo: "m" })).sintoma;
  await correr(ana, "salud.anotar_animo", { area, fecha: "2026-12-21", animo: 1, nota: NOTA, motivo: "m" });
  await correr(ana, "salud.anotar_sintomas", { area, fecha: "2026-12-21", sintomas: [{ sintoma, fuerza: 3 }], motivo: "m" });
  await correr(ana, "salud.recordar_animo", { area, activo: true, motivo: "m" });
  llaveWidget = await llave(ana, "widget", "read");
  llaveEnlace = await llave(ana, "enlace", "read");
  llaveDeBeto = await llave(beto, "llave", "write");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("acción: Beto, que comparte el área con escritura, no ve ánimo, síntomas ni notas de Ana", async () => {
  const v = await correr(beto, "salud.ver_animo", { area, dias: 180 });
  sinRastro(v, "ver_animo");
  assert.deepEqual([v.sintomas, v.dias, v.anotados], [[], [], 0]);
  sinRastro(await correr(beto, "salud.resumen_para_cita", { area, dias: 180, animo: true, coincidencias: true, notas: true }), "la cita");
});

test("base: ni con SQL propio de Beto, ni con su llave, ni con la llave de un widget o de un enlace de la propia Ana", async () => {
  const tablas = ["mood_days", "symptoms", "symptom_days", "mood_settings"];
  for (const t of tablas) {
    assert.equal((await withActor(pool, beto, async (tx) => (await tx.query(`select * from ${t}`)).rows)).length, 0, `${t} de Beto`);
    assert.equal((await withActor(pool, llaveDeBeto, async (tx) => (await tx.query(`select * from ${t}`)).rows)).length, 0, `${t} con la llave de Beto`);
    assert.equal((await withActor(pool, llaveWidget, async (tx) => (await tx.query(`select * from ${t}`)).rows)).length, 0, `${t} con un widget de Ana`);
    assert.equal((await withActor(pool, llaveEnlace, async (tx) => (await tx.query(`select * from ${t}`)).rows)).length, 0, `${t} con un enlace de Ana`);
    assert.ok((await withActor(pool, ana, async (tx) => (await tx.query(`select * from ${t}`)).rows)).length > 0, `${t} de Ana`);
  }
  await assert.rejects(withActor(pool, llaveWidget, (tx) => tx.query("insert into mood_days (user_id, area_id, day, mood) values ($1, $2, '2026-12-21', 3)", [ana.userId, area])), /row-level security/);
});

test("tablero y widget: el tablero de Salud (que es lo que leen un widget y un enlace público) no trae nada", async () => {
  sinRastro(await correr(beto, "salud.ver_tablero_salud", { tablero }), "el tablero de Beto");
  sinRastro(await correr(ana, "salud.ver_tablero_salud", { tablero }), "el tablero de la propia Ana");
  sinRastro(await correr(llaveWidget, "salud.ver_tablero_salud", { tablero }), "el tablero con la llave del widget");
  sinRastro(await correr(ana, "nucleo.ver_tablero", { tablero }), "ver_tablero");
  sinRastro(await correr(ana, "salud.resumen_salud", { area }), "el resumen de Salud");
});

test("enlace público y widget: no pueden apuntar a nada de esto, porque no es una colección", async () => {
  const colecciones = await sql("select key from collections where area_id = $1", [area]);
  assert.ok(!colecciones.some((c) => /animo|sintoma|mood|symptom/.test(c.key)));
  const rastro = await sql("select count(*)::int as n from records where data::text like '%7741%'");
  assert.equal(rastro[0].n, 0);
});

test("búsqueda, libro y lectura de registros: ni la nota ni el síntoma aparecen, ni para Ana", async () => {
  for (const actor of [ana, beto]) {
    sinRastro(await correr(actor, "nucleo.buscar", { texto: "7741" }), "la búsqueda");
    sinRastro(await correr(actor, "nucleo.buscar", { texto: "secreta" }), "la búsqueda");
    sinRastro(await correr(actor, "nucleo.ver_libro", {}), "el libro");
  }
  const ledger = await sql("select count(*)::int as n from ledger where (before::text || after::text || coalesce(reason, '')) like '%7741%'");
  assert.equal(ledger[0].n, 0, "el libro de cambios no guarda nada de esto");
  const cols = await sql("select id from collections where area_id = $1", [area]);
  for (const c of cols) sinRastro(await correr(beto, "nucleo.leer_registros", { coleccion: c.id }), "leer_registros");
});

test("ninguna otra tabla de la base guarda la nota ni el síntoma", async () => {
  const nombres = (await sql("select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'")).map((r) => r.table_name as string).filter((t) => !["mood_days", "symptoms", "schema_migrations"].includes(t)); // schema_migrations solo guarda nombres y fechas: sus microsegundos pueden traer «7741»
  for (const t of nombres) assert.deepEqual(await sql(`select 1 from ${t} x where to_jsonb(x)::text like '%7741%' limit 1`).catch(() => []), [], `${t} guarda algo de esto`);
});

test("«Hoy» y los avisos: el recordatorio es de Ana, solo dice «Tu nota del día» y no llega a Beto", async () => {
  const deAna = await correr(ana, "nucleo.hoy");
  const t = deAna.renglones.filter((r: any) => r.tipo === "nota_del_dia");
  assert.deepEqual(t.map((r: any) => r.texto), ["Tu nota del día"]);
  sinRastro(deAna, "Hoy");
  const deBeto = await correr(beto, "nucleo.hoy");
  assert.equal(deBeto.renglones.some((r: any) => r.tipo === "nota_del_dia"), false);
  sinRastro(deBeto, "Hoy de Beto");
});

test("«Hoy» no pide consultas de más por tener el recordatorio", async () => {
  let consultas = 0;
  const vistos = new WeakSet<object>();
  const contado = {
    connect: async () => {
      const c = await pool.connect();
      if (!vistos.has(c)) {
        vistos.add(c);
        const original = c.query.bind(c) as (...a: unknown[]) => unknown;
        (c as { query: unknown }).query = (...a: unknown[]) => (consultas++, original(...a));
      }
      return c;
    },
  } as unknown as Pool;
  await runAction(contado, registro, ana, "nucleo.hoy", {}, AHORA);
  assert.ok(consultas <= 30, `${consultas} consultas para un área de Salud`);
});
