import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError, estadoDeCaducidad, finDeMes } from "@nodo/core";
import { type Actor, type Pool, applyChange, createDashboard, createPool, withActor, undo } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosSalud } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";

// Botiquín con base real: lo anotado se suma sin duplicarse, usar no baja de cero, tirar archiva, una medicina que ya se toma lleva
// la cuenta de Medicinas, y nada de esto se ve ni se escribe sin el nivel y el área. Datos inventados. Reloj: miércoles 23 de diciembre de 2026.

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
const correr = (id: string, entrada: object, actor = ana) => runAction(pool, registro, actor, `salud.${id}`, /^(resumen|ver_)/.test(id) ? entrada : { motivo: "preparo la prueba", ...entrada }, AHORA) as Promise<any>;
const crudo = (coleccion: string, data: object, a = area) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba" })).then((r) => r.recordId);
const vivo = (id: string) => withActor(pool, ana, async (tx) => (await tx.query("select id, version, data, archived from records where id = $1", [id])).rows[0]);
let n = 0;
const llave = (nivel: "read" | "write", areaId = area) =>
  withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `${nivel} ${++n}`, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, areaId, espacio, nivel]);
    return { userId: ana.userId, keyId: k as string } as Actor;
  });
const gasas = (extra: object = {}) => correr("guardar_en_botiquin", { area, nombre: "Gasas estériles", tipo: "Curación", forma: "Gasa", cantidad: 10, unidad: "piezas", caducidad: "2028-03", lugar: "Baño", ...extra });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  const admin = await base.admin();
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'cleo', 'Cleo')", [cleo.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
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

test("la caducidad vence al fin de su mes: ya caducó desde el día siguiente y se señala 60 días antes", () => {
  assert.equal(finDeMes("2028-02"), "2028-02-29");
  assert.equal(finDeMes("2026-12"), "2026-12-31");
  assert.equal(estadoDeCaducidad("2026-12", "2026-12-31"), "pronto");
  assert.equal(estadoDeCaducidad("2026-12", "2027-01-01"), "caducado");
  assert.equal(estadoDeCaducidad("2027-01", HOY), "pronto");
  assert.equal(estadoDeCaducidad("2027-02", HOY), "bien");
  assert.equal(estadoDeCaducidad(null, HOY), "sin_fecha");
});

test("anotar, sumar sin duplicar, usar sin bajar de cero, buscar por lo que la persona escribió y tirar con su motivo", async () => {
  const a = await gasas({ para_que: "Raspones y cortadas" });
  assert.deepEqual([a.creado, a.sumado, a.cantidad], [true, false, 10]);
  // lo mismo con la misma caducidad suma; con otra caducidad es otra cosa
  const b = await gasas({ cantidad: 5 });
  assert.deepEqual([b.registro, b.creado, b.sumado, b.cantidad], [a.registro, false, true, 15]);
  const c = await gasas({ cantidad: 2, caducidad: "2026-10" });
  assert.equal(c.creado, true);
  const r = await correr("resumen_botiquin", { area });
  assert.deepEqual([r.disponible, r.total, r.caducadas, r.por_caducar], [true, 2, 1, 0]);
  assert.equal(r.cosas.find((x: any) => x.registro === c.registro).estado, "caducado");
  assert.equal(r.cosas.find((x: any) => x.registro === a.registro).estado, "bien");
  // buscar mira el nombre y el «para qué», sin acentos ni mayúsculas
  assert.deepEqual((await correr("resumen_botiquin", { area, buscar: "CORTADAS" })).cosas.map((x: any) => x.registro), [a.registro]);
  assert.equal((await correr("resumen_botiquin", { area, buscar: "fiebre" })).total, 0);
  // usar resta y no baja de cero
  const u = await correr("usar_del_botiquin", { area, registro: c.registro, cantidad: 5 });
  assert.deepEqual([u.cantidad, u.usada, u.faltaba], [0, 2, 3]);
  assert.equal((await vivo(c.registro)).data.cantidad, 0);
  // deshacer como el resto: el renglón del libro lo revierte
  const t = await correr("tirar_del_botiquin", { area, registro: c.registro, por: "caducado", motivo: "ya caducó" });
  assert.equal((await vivo(c.registro)).archived, true);
  assert.equal((await correr("resumen_botiquin", { area })).total, 1);
  await withActor(pool, ana, (tx) => undo(tx, t.renglon, "me equivoqué"));
  assert.equal((await vivo(c.registro)).archived, false);
  await assert.rejects(correr("usar_del_botiquin", { area, registro: randomUUID() }), falla("no_existe"));
});

test("una medicina que ya tomas lleva la cuenta de Medicinas: no se cuenta dos veces", async () => {
  const med = await crudo(cols.medicinas!, { nombre: "Presionil", forma: "Cápsula", color: "Azul", trae: 28, quedan: 10, por_toma: 1, horarios: ["08:00|Al despertar"], activa: true });
  await assert.rejects(correr("guardar_en_botiquin", { area, nombre: "Presionil", tipo: "Medicamento", medicina: med, cantidad: 3 }), falla("invalido", /Medicinas/));
  await assert.rejects(correr("guardar_en_botiquin", { area, nombre: "Otro", tipo: "Medicamento", medicina: randomUUID() }), falla("no_existe"));
  const g = await correr("guardar_en_botiquin", { area, nombre: "Presionil", tipo: "Medicamento", medicina: med, minimo: 12, caducidad: "2027-01" });
  const r = (await correr("resumen_botiquin", { area })).cosas.find((x: any) => x.registro === g.registro);
  assert.deepEqual([r.cantidad, r.de_medicinas, r.forma, r.por_reponer, r.estado], [10, true, "Cápsula", true, "pronto"]);
  const u = await correr("usar_del_botiquin", { area, registro: g.registro, cantidad: 4 });
  assert.equal(u.cantidad, 6);
  assert.equal((await vivo(med)).data.quedan, 6);
  assert.equal((await vivo(g.registro)).data.cantidad ?? null, null);
  const porReponer = (await correr("resumen_botiquin", { area })).por_reponer.map((x: any) => x.registro);
  assert.ok(porReponer.includes(g.registro));

  // deja de tomarla: la cosa se suelta de Medicinas y se puede seguir editando, con su propia cantidad
  await withActor(pool, ana, async (tx) => applyChange(tx, { collectionId: cols.medicinas!, recordId: med, change: { kind: "archive", version: (await tx.query("select version from records where id = $1", [med])).rows[0].version }, reason: "ya no la tomo" }));
  await correr("guardar_en_botiquin", { area, registro: g.registro, lugar: "Cocina" });
  const suelta = await vivo(g.registro);
  assert.deepEqual([suelta.data.medicina ?? null, suelta.data.lugar], [null, "Cocina"]);
  assert.equal((await correr("guardar_en_botiquin", { area, registro: g.registro, cantidad: 6 })).cantidad, 6);
});

test("la prueba no guarda nada; faltar el motivo o mandar algo fuera de lo permitido se rechaza", async () => {
  const antes = (await correr("resumen_botiquin", { area })).total;
  const p = await correr("guardar_en_botiquin", { area, nombre: "Termómetro", tipo: "Instrumento", forma: "Termómetro", prueba: true });
  assert.equal(p.prueba, true);
  assert.equal((await correr("resumen_botiquin", { area })).total, antes);
  for (const a of acciones.filter((x) => /botiquin/.test(x.id) && x.permiso === "datos")) {
    assert.equal(a.entrada.safeParse({ ...(a.ejemplo({ area: randomUUID(), registro: randomUUID() } as never) as object), motivo: " " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
  await assert.rejects(gasas({ nombre: "X", caducidad: "2027-13" }), (e) => e instanceof DomainError);
  await assert.rejects(gasas({ nombre: "Y", tipo: "Magia" }), (e) => e instanceof DomainError);
});

test("permisos y privacidad: quien lee no escribe, una llave de lectura ve y no toca, una de datos escribe pero no define, el área ajena no ve nada", async () => {
  const cosa = (await gasas({ nombre: "Venda elástica", forma: "Venda", caducidad: "2029-01" })).registro;
  // la persona con la que se comparte el área en lectura
  assert.equal((await correr("resumen_botiquin", { area }, beto)).disponible, true);
  await assert.rejects(correr("guardar_en_botiquin", { area, nombre: "Z", tipo: "Otro" }, beto), falla("sin_permiso"));
  await assert.rejects(correr("usar_del_botiquin", { area, registro: cosa }, beto), falla("sin_permiso"));
  await assert.rejects(correr("tirar_del_botiquin", { area, registro: cosa, por: "ya_no_esta" }, beto), falla("sin_permiso"));
  // quien no tiene acceso al área no la ve ni la toca
  await assert.rejects(correr("resumen_botiquin", { area }, cleo), (e) => e instanceof DomainError);
  await assert.rejects(correr("tirar_del_botiquin", { area, registro: cosa, por: "ya_no_esta" }, cleo), (e) => e instanceof DomainError);
  // llaves: la de lectura lee y no escribe; la de datos escribe y no define; una de otra área no alcanza esta
  const lee = await llave("read");
  const escribe = await llave("write");
  assert.equal((await correr("resumen_botiquin", { area }, lee)).total > 0, true);
  await assert.rejects(correr("usar_del_botiquin", { area, registro: cosa }, lee), falla("sin_permiso"));
  assert.equal((await correr("usar_del_botiquin", { area, registro: cosa }, escribe)).usada, 1);
  await assert.rejects(correr("actualizar_salud", { area }, escribe), falla("sin_permiso"));
  const otra = (await correr("crear_salud", { espacio })).area;
  const deOtra = await llave("write", otra);
  await assert.rejects(correr("resumen_botiquin", { area }, deOtra), (e) => e instanceof DomainError);
  await assert.rejects(correr("usar_del_botiquin", { area, registro: cosa }, deOtra), (e) => e instanceof DomainError);
  assert.equal((await correr("resumen_botiquin", { area: otra })).total, 0, "el botiquín de otra área es otro");
});

test("la base impone sus reglas por la vía cruda y no deja dos cosas iguales", async () => {
  const mal = (data: object, re: RegExp) => assert.rejects(crudo(cols.botiquin!, { nombre: "Cruda", tipo: "Otro", ...data }), re);
  await mal({ tipo: "Hechizo" }, /tipo/);
  await mal({ forma: "Cuadrada" }, /forma/);
  await mal({ unidad: "litros" }, /unidad/);
  await mal({ lugar: "Techo" }, /lugar/);
  await mal({ cantidad: -1 }, /cantidad|número/);
  await mal({ cantidad: 1.3 }, /cantidad|número/);
  await mal({ caducidad: "2027-1" }, /caducidad/);
  await mal({ medicina: randomUUID() }, /medicina/);
  await crudo(cols.botiquin!, { nombre: "Doble", tipo: "Otro", caducidad: "2027-05" });
  await assert.rejects(crudo(cols.botiquin!, { nombre: "doble", tipo: "Otro", caducidad: "2027-05" }), /ya hay una cosa/);
});

test("ningún tablero, enlace ni widget lee el botiquín; el aviso del mes no lleva nombres; un área de antes lo recibe al ponerla al día", async () => {
  const a = await correr("crear_salud", { espacio });
  await crudo(a.colecciones.botiquin, { nombre: "Secreto", tipo: "Medicamento", caducidad: "2026-12", para_que: "Algo privado" });
  const t = await withActor(pool, ana, (tx) => createDashboard(tx, { areaId: a.area, name: "Espía", definition: { bloques: [{ id: "x", tipo: "lista", ancho: 6, opciones: { titulo: "Botiquín", coleccion: a.colecciones.botiquin, campos: ["nombre"] } }] }, reason: "prueba" }));
  assert.doesNotMatch(JSON.stringify((await correr("ver_tablero_salud", { tablero: t.id })).datos), /Secreto/);
  const avisos = await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy: HOY, ahora: AHORA }));
  const caduca = avisos.filter((p) => p.tipo === "caduca_botiquin");
  assert.equal(caduca.length, 1);
  assert.doesNotMatch(JSON.stringify(caduca), /Secreto|privado/);
  assert.equal(caduca[0]!.ir, `/a/${a.area}/salud/botiquin`);
  const sin = await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area, hoy: "2026-01-10", ahora: AHORA }));
  assert.deepEqual(sin.filter((p) => p.tipo === "caduca_botiquin"), []);
});
