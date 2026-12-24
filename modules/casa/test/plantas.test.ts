import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { avisosCasa } from "../src/avisos.ts";
import { sumarDias } from "../src/calculos.ts";

// Las plantas de Casa de punta a punta: añadir con días sugeridos, regar preguntando por la tierra, abonar, trasplantar, foto,
// «Voy a salir», el aviso de cada día y lo que pasa en una casa anterior a las plantas.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
const m = { motivo: "prueba" };
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const q = async (sql: string, args: unknown[] = []) => (await withActor(pool, ana, (tx) => tx.query(sql, args))).rows;
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()); // día de México, como la app
const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'cleo', 'Cleo')", [cleo.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  area = (await correr(ana, "casa.crear_casa", { espacio, ...m })).area;
  const admin = await base.admin();
  await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, beto.userId]);
  await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  await admin.end();
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("una planta empieza con los días sugeridos de su tipo y desde el primer riego manda la tierra", async () => {
  const a = await correr(ana, "casa.anadir_planta", { area, nombre: "Suculenta de la ventana", tipo: "suculenta", cuarto: "Sala", ...m });
  assert.equal(a.cada_dias, 14);
  assert.equal(a.es_sugerencia, true);
  assert.equal(a.proximo_riego, sumarDias(hoy(), 14));
  const propia = await correr(ana, "casa.anadir_planta", { area, nombre: "Albahaca", tipo: "hierba", cuarto: "Cocina", cada_dias: 2, ultimo_riego: sumarDias(hoy(), -2), ...m });
  assert.equal(propia.es_sugerencia, false);
  assert.equal(propia.proximo_riego, hoy());
  await assert.rejects(correr(ana, "casa.anadir_planta", { area, nombre: "X", tipo: "flor", cuarto: "Azotea", ...m }), falla("invalido"));
  await assert.rejects(correr(ana, "casa.anadir_planta", { area, nombre: "X", tipo: "tomate", cuarto: "Sala", ...m }));

  const lista = await correr(ana, "casa.ver_plantas", { area });
  assert.equal(lista.disponible, true);
  assert.equal(lista.tocan_hoy, 1, "la albahaca toca hoy");
  assert.equal(lista.plantas[0].nombre, "Albahaca", "las que tocan primero van adelante");
  assert.equal(lista.plantas[0].postura, "erguida");

  const r1 = await correr(ana, "casa.regar_planta", { area, planta: "Albahaca", tierra: "seca", ...m });
  assert.equal(r1.ya_regada, false);
  assert.equal(r1.antes, 2);
  assert.equal(r1.cada_dias, 1);
  assert.equal(r1.proximo_riego, sumarDias(hoy(), 1));
  assert.match(r1.frase, /Ahora se riega cada día \(antes cada 2\)/);
  const repetido = await correr(ana, "casa.regar_planta", { area, planta: "Albahaca", tierra: "humeda", ...m });
  assert.equal(repetido.ya_regada, true, "el segundo toque del día no escribe");
  assert.equal((await correr(ana, "casa.ver_planta", { area, planta: "Albahaca" })).historia.filter((h: any) => h.tipo === "riego").length, 1);

  const s = await correr(ana, "casa.regar_planta", { area, planta: a.planta, tierra: "humeda", ...m });
  assert.equal(s.cada_dias, 18, "húmeda alarga: 14 + 4");
  assert.equal(s.proximo_riego, sumarDias(hoy(), 18));
  const ficha = (await correr(ana, "casa.ver_planta", { area, planta: "Suculenta de la ventana" }));
  assert.equal(ficha.es_sugerencia, false);
  assert.equal(ficha.tierra_ultima, "humeda");
  assert.equal(ficha.historia[0].quien, "Ana");
  await assert.rejects(correr(ana, "casa.regar_planta", { area, planta: "Albahaca", tierra: "regular", ...m }));
  await assert.rejects(correr(ana, "casa.regar_planta", { area, planta: "Albahaca", tierra: "bien", fecha: sumarDias(hoy(), 3), ...m }), falla("invalido"));
});

test("una planta se vuelve a ver caída cuando se pasa y cambiar los días recalcula cuándo toca", async () => {
  const v = await correr(ana, "casa.anadir_planta", { area, nombre: "Helecho", tipo: "hoja_grande", cuarto: "Baño", ultimo_riego: sumarDias(hoy(), -20), ...m });
  const ficha = await correr(ana, "casa.ver_planta", { area, planta: v.planta });
  assert.equal(ficha.cuando, "atrasada");
  assert.equal(ficha.postura, "caida");
  const c = await correr(ana, "casa.cambiar_planta", { area, planta: v.planta, version: v.version, cada_dias: 30, ...m });
  assert.equal(c.proximo_riego, sumarDias(hoy(), 10));
  await assert.rejects(correr(ana, "casa.cambiar_planta", { area, planta: v.planta, version: v.version, nota: "hola", ...m }), falla("conflicto"));
  assert.equal((await correr(ana, "casa.ver_planta", { area, planta: v.planta })).postura, "erguida");
});

test("abonar y trasplantar quedan con su fecha y no se repiten el mismo día; el abono avisa solo si la persona lo pidió", async () => {
  const p = await correr(ana, "casa.anadir_planta", { area, nombre: "Rosal", tipo: "flor", cuarto: "Patio", abono_cada_dias: 30, ...m });
  assert.equal((await correr(ana, "casa.ver_planta", { area, planta: p.planta })).abono.toca, true);
  const ab = await correr(beto, "casa.abonar_planta", { area, planta: "Rosal", ...m });
  assert.equal(ab.ya_anotado, false);
  assert.equal((await correr(ana, "casa.abonar_planta", { area, planta: "Rosal", ...m })).ya_anotado, true);
  const t = await correr(ana, "casa.trasplantar_planta", { area, planta: "Rosal", nota: "maceta de barro", ...m });
  assert.equal(t.ya_anotado, false);
  const f = await correr(ana, "casa.ver_planta", { area, planta: "Rosal" });
  assert.equal(f.abono.toca, false);
  assert.equal(f.abono.hace_dias, 0);
  assert.equal(f.trasplante.hace_dias, 0);
  assert.deepEqual(f.historia.map((h: any) => h.tipo).sort(), ["abono", "trasplante"]);
  const sin = await correr(ana, "casa.anadir_planta", { area, nombre: "Ficus", tipo: "arbol", cuarto: "Sala", ...m });
  assert.equal((await correr(ana, "casa.ver_planta", { area, planta: sin.planta })).abono.toca, false, "sin «abono_cada_dias» no se avisa");
});

test("la foto de antes y la de ahora son la primera y la última; solo una persona con sesión y con permiso las sube", async () => {
  const p = await correr(ana, "casa.anadir_planta", { area, nombre: "Pothos", tipo: "colgante", cuarto: "Recámara", ...m });
  const a = await correr(ana, "casa.anotar_foto_de_planta", { area, planta: "Pothos", fecha: sumarDias(hoy(), -30), ...m });
  const b = await correr(ana, "casa.anotar_foto_de_planta", { area, planta: "Pothos", ...m });
  const poner = (actor: Actor, id: string) => withActor(pool, actor, async (tx) => (await tx.query("select app.ticket_poner($1, 'image/jpeg', 1, 1, $2, 1000000) as r", [id, FOTO])).rows[0].r as string);
  assert.equal(await poner(ana, a.cuidado), "ok");
  assert.equal((await correr(ana, "casa.ver_planta", { area, planta: p.planta })).foto_antes, null, "con una sola foto no hay antes");
  assert.equal(await poner(beto, b.cuidado), "ok");
  assert.equal(await poner(cleo, b.cuidado), "no_existe", "quien no tiene el área no sabe que existe");
  const f = await correr(ana, "casa.ver_planta", { area, planta: p.planta });
  assert.equal(f.foto_antes, a.cuidado);
  assert.equal(f.foto_ahora, b.cuidado);
  assert.equal(f.fecha_antes, sumarDias(hoy(), -30));
  const riego = await correr(ana, "casa.regar_planta", { area, planta: "Pothos", tierra: "bien", ...m });
  assert.equal(await poner(ana, riego.cuidado), "ok", "el renglón de un riego también admite foto");
  const tickets = (await q("select app.fotos_de_plantas($1) as id", [area])).map((r) => r.id).sort();
  assert.deepEqual(tickets, [a.cuidado, b.cuidado, riego.cuidado].sort());
  const ajeno = await withActor(pool, cleo, (tx) => tx.query("select app.fotos_de_plantas($1) as id", [area]));
  assert.equal(ajeno.rows.length, 0);
});

test("«Voy a salir»: quién riega es una persona de la casa, se dice qué toca hasta volver y el aviso va a quien riega", async () => {
  const albahaca = await correr(ana, "casa.ver_planta", { area, planta: "Albahaca" });
  const hasta = sumarDias(hoy(), 6);
  const s = await correr(ana, "casa.voy_a_salir", { area, hasta, riega: "Beto", ...m });
  assert.equal(s.riega_nombre, "Beto");
  assert.ok(s.toca.some((x: any) => x.nombre === "Albahaca" && x.riegos >= 5), "la albahaca toca varias veces en la semana");
  assert.ok(!s.toca.some((x: any) => x.nombre === "Ficus"), "lo que no toca antes de volver no se lista");
  await assert.rejects(correr(ana, "casa.voy_a_salir", { area, hasta, riega: "Cleo", ...m }), falla("no_existe"), "quien no está en la casa no riega");
  await assert.rejects(correr(ana, "casa.voy_a_salir", { area, hasta, riega: "yo", ...m }), falla("invalido"));
  await assert.rejects(correr(ana, "casa.voy_a_salir", { area, hasta: sumarDias(hoy(), -1), riega: "Beto", ...m }), falla("invalido"));
  assert.equal((await correr(beto, "casa.ver_plantas", { area })).salidas.length, 1);
  assert.ok(albahaca.proximo_riego >= hoy());

  const dia = sumarDias(hoy(), 2);
  const aviso = (actor: Actor) => withActor(pool, actor, (tx) => avisosCasa.hoy!({ tx, userId: actor.userId, area, hoy: dia }));
  const deAna = (await aviso(ana)).filter((p) => p.tipo === "casa_plantas");
  const deBeto = (await aviso(beto)).filter((p) => p.tipo === "casa_plantas");
  assert.equal(deAna.length, 0, "quien se fue no recibe el aviso");
  assert.equal(deBeto.length, 1, "quien riega recibe un solo aviso, no una línea por planta");
  assert.match(deBeto[0]!.texto, /Toca regar \d+ plantas? mientras alguien no está/);
  const despues = sumarDias(hoy(), 8);
  const sinSalida = (await withActor(pool, ana, (tx) => avisosCasa.hoy!({ tx, userId: ana.userId, area, hoy: despues }))).filter((p) => p.tipo === "casa_plantas");
  assert.equal(sinSalida.length, 1, "pasada la salida, todos reciben el aviso");
  assert.equal(sinSalida[0]!.ir, `/a/${area}/casa/plantas`);
  await correr(ana, "casa.quitar_salida", { area, salida: s.salida, version: s.version, ...m });
  assert.equal((await correr(ana, "casa.ver_plantas", { area })).salidas.length, 0);
});

test("quitar una planta no la borra y se deshace; una casa anterior a las plantas dice cómo ponerse al día", async () => {
  const p = await correr(ana, "casa.anadir_planta", { area, nombre: "Para quitar", tipo: "cactus", cuarto: "Patio", ...m });
  await correr(ana, "casa.quitar_planta", { area, planta: "Para quitar", version: p.version, ...m });
  await assert.rejects(correr(ana, "casa.ver_planta", { area, planta: "Para quitar" }), falla("no_existe"));
  assert.equal((await q("select count(*)::int as n from records where id = $1 and archived", [p.planta]))[0].n, 1);

  const vieja = (await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa vieja", ...m })).area;
  const admin = await base.admin();
  await admin.query("set session_replication_role = replica");
  await admin.query("delete from collections where area_id = $1 and key in ('plantas', 'cuidados_plantas', 'salidas_plantas')", [vieja]);
  await admin.query("set session_replication_role = origin");
  await admin.end();
  const v = await correr(ana, "casa.ver_plantas", { area: vieja });
  assert.equal(v.disponible, false);
  assert.equal(v.plantas.length, 0);
  await assert.rejects(correr(ana, "casa.anadir_planta", { area: vieja, nombre: "X", tipo: "flor", cuarto: "Sala", ...m }), (e: any) => falla("invalido")(e) && /actualizar_casa/.test(e.message));
  const sin = await withActor(pool, ana, (tx) => avisosCasa.hoy!({ tx, userId: ana.userId, area: vieja, hoy: hoy() }));
  assert.equal(sin.filter((x) => x.tipo === "casa_plantas").length, 0, "el aviso no falla sin las colecciones");
  const puesta = await correr(ana, "casa.actualizar_casa", { area: vieja, ...m });
  assert.deepEqual(puesta.creadas.sort(), ["cuidados_plantas", "plantas", "salidas_plantas"]);
  assert.equal((await correr(ana, "casa.ver_plantas", { area: vieja })).disponible, true);
  await correr(ana, "casa.anadir_planta", { area: vieja, nombre: "X", tipo: "flor", cuarto: "Sala", ...m });
});

test("las reglas de la base valen por cualquier vía", async () => {
  const col = async (clave: string) => (await q("select id from collections where area_id = $1 and key = $2", [area, clave]))[0].id as string;
  const crudo = (coleccion: string, data: object) => withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [espacio, area, coleccion, JSON.stringify(data)]));
  const plantas = await col("plantas");
  await assert.rejects(crudo(plantas, { nombre: "X", tipo: "tomate", cada_dias: 5 }), /el tipo de planta/);
  await assert.rejects(crudo(plantas, { nombre: "X", tipo: "flor", cada_dias: 0 }), /de 1 a 90/);
  await assert.rejects(crudo(plantas, { nombre: "X", tipo: "flor", cada_dias: 5, cuarto: "Azotea" }), /no existe en esta casa|no existe/);
  await assert.rejects(crudo(plantas, { nombre: "X", tipo: "flor" }), /cada cuántos días/);
  await assert.rejects(crudo(await col("cuidados_plantas"), { planta: randomUUID(), tipo: "poda", fecha: hoy() }), /no existe/);
  await assert.rejects(crudo(await col("salidas_plantas"), { persona: ana.userId, desde: hoy(), hasta: sumarDias(hoy(), 2), riega: cleo.userId }), /cuenta con acceso/);
});

test("el deshacer de un riego devuelve la planta como estaba", async () => {
  const p = await correr(ana, "casa.anadir_planta", { area, nombre: "Deshacer", tipo: "cactus", cuarto: "Patio", ...m });
  const r = await correr(ana, "casa.regar_planta", { area, planta: p.planta, tierra: "seca", ...m });
  assert.equal(r.cada_dias, 17);
  await withActor(pool, ana, (tx) => undoBatch(tx, r.lote, "me equivoqué"));
  const f = await correr(ana, "casa.ver_planta", { area, planta: p.planta });
  assert.equal(f.cada_dias, 21);
  assert.equal(f.historia.length, 0);
});
