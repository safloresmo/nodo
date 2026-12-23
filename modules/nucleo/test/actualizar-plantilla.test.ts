import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, listarPlantillas, runAction } from "@nodo/plugin-sdk";
import { acciones, aplicarPlantilla } from "../src/index.ts";
import { actualizarTablerosDePlantilla } from "../src/plantillas/actualizar.ts";

const registro = createRegistry(acciones);
const casa = listarPlantillas().find((p) => p.id === "casa")!;
// la plantilla como estaba antes del rediseño: a cada tablero le falta su último bloque
const vieja = { ...casa, tableros: casa.tableros!.map(({ orden_movil, ...t }) => ({ ...t, bloques: t.bloques.slice(0, -1) })) };

let base: Base;
let pool: Pool;
let espacio = "";
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() }; // miembro sin permiso de definir
const caro: Actor = { userId: randomUUID() }; // ajena

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const actualizar = (area: string, actor: Actor = ana) => correr(actor, "nucleo.actualizar_tableros_de_plantilla", { area, motivo: "rediseño" });
const consultar = (sql: string, args: unknown[] = []) => withActor(pool, ana, async (tx) => (await tx.query(sql, args)).rows);
const tableros = (area: string) => consultar("select id, name, version, definition from dashboards where area_id = $1 order by name", [area]);
const libro = async () => Number((await consultar("select count(*) as n from ledger"))[0].n);
const nombresDe = (rows: any[]) => rows.map((t) => t.name);
let n = 0;
/** Un área de «casa» con los tableros viejos, como los que ya existen en la base. */
const areaVieja = async () => (await withActor(pool, ana, (tx) => aplicarPlantilla(tx, vieja, { espacio, nombre: `Casa ${++n}`, motivo: "prueba", ejemplos: false, hoy: "2026-12-13" }))).area as string;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, nombre] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]);
  });
  espacio = (await correr(ana, "nucleo.crear_espacio", { nombre: "Hogar" })).espacio;
  await withActor(pool, ana, (tx) => tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("los tableros sin editar se reemplazan por los de la plantilla, cada cambio con su renglón", async () => {
  const area = await areaVieja();
  const antes = await libro();
  const r = await actualizar(area);
  assert.deepEqual([...r.reemplazados].sort(), casa.tableros!.map((t) => t.nombre).sort());
  assert.deepEqual({ anadidos: r.anadidos, conservados: r.conservados, omitidos: r.omitidos }, { anadidos: [], conservados: [], omitidos: [] });
  const hoy = await tableros(area);
  assert.equal(hoy.length, casa.tableros!.length);
  for (const t of hoy) {
    assert.equal(t.version, 2);
    assert.equal(t.definition.bloques.length, casa.tableros!.find((x) => x.nombre === t.name)!.bloques.length);
  }
  assert.equal((await libro()) - antes, casa.tableros!.length);
  const { renglones } = await correr(ana, "nucleo.ver_libro", { area, limite: 100 });
  assert.equal(renglones.filter((x: any) => x.tipo === "dashboard" && x.motivo === "rediseño").length, casa.tableros!.length);
});

test("uno editado se conserva y el nuevo se añade aparte como «(nuevo)»", async () => {
  const area = await areaVieja();
  const [editado] = (await tableros(area)).filter((t) => t.name === "Hoy en casa");
  await correr(ana, "nucleo.cambiar_tablero", { operacion: "configurar", tablero: editado.id, bloque: "pendientes", opciones: { titulo: "Lo mío" }, version: editado.version, motivo: "a mi gusto" });
  const r = await actualizar(area);
  assert.deepEqual(r.conservados, ["Hoy en casa"]);
  assert.deepEqual(r.anadidos, ["Hoy en casa (nuevo)"]);
  assert.deepEqual(r.reemplazados, ["Vencimientos y despensa"]);
  const hoy = await tableros(area);
  assert.deepEqual(nombresDe(hoy), ["Hoy en casa", "Hoy en casa (nuevo)", "Vencimientos y despensa"]);
  assert.equal(hoy[0].definition.bloques[0].opciones.titulo, "Lo mío");
  assert.equal(hoy[0].version, 2);
  assert.equal(hoy[1].definition.bloques.length, casa.tableros![0]!.bloques.length);
});

test("repetirla no cambia nada: ni tableros ni libro", async () => {
  const area = await areaVieja();
  const [editado] = (await tableros(area)).filter((t) => t.name === "Hoy en casa");
  await correr(ana, "nucleo.cambiar_tablero", { operacion: "renombrar", tablero: editado.id, nombre: "Hoy en casa", version: editado.version, motivo: "toco el tablero" });
  await actualizar(area);
  const estado = JSON.stringify(await tableros(area));
  const antes = await libro();
  const otra = await actualizar(area);
  assert.deepEqual({ reemplazados: otra.reemplazados, anadidos: otra.anadidos }, { reemplazados: [], anadidos: [] });
  assert.deepEqual(otra.omitidos, [{ tablero: "Hoy en casa (nuevo)", razon: "ya estaba" }]);
  assert.equal(JSON.stringify(await tableros(area)), estado);
  assert.equal(await libro(), antes);
  // un área recién hecha con la plantilla actual ya está al día
  const nueva = (await correr(ana, "nucleo.crear_area_desde_plantilla", { espacio, plantilla: "casa", nombre: "Casa al día", motivo: "prueba" })).area;
  assert.deepEqual(await actualizar(nueva), { reemplazados: [], anadidos: [], conservados: [], omitidos: [] });
});

test("un tablero que falta se crea, y uno que necesita una colección ausente se omite con su razón", async () => {
  const hecha = (p: typeof casa) => withActor(pool, ana, (tx) => aplicarPlantilla(tx, p, { espacio, nombre: `Casa ${++n}`, motivo: "prueba", ejemplos: false, hoy: "2026-12-13" }));
  const sinSegundo = (await hecha({ ...vieja, tableros: [vieja.tableros![0]!] })).area;
  const r = await actualizar(sinSegundo);
  assert.deepEqual(r.anadidos, ["Vencimientos y despensa"]);
  assert.deepEqual(r.reemplazados, ["Hoy en casa"]);

  const { super: _super, ...colecciones } = casa.colecciones!;
  const sinSuper = (await hecha({ ...vieja, colecciones, tableros: [] })).area;
  const o = await actualizar(sinSuper);
  assert.deepEqual(o.omitidos.map((x: any) => x.tablero), ["Hoy en casa"]);
  assert.match(o.omitidos[0].razon, /super/);
  assert.deepEqual(o.anadidos, ["Vencimientos y despensa"]);
  assert.equal((await tableros(sinSuper)).length, 1);
});

test("sin permiso de definir se niega, y un área de otro módulo no tiene plantilla", async () => {
  const area = await areaVieja();
  const antes = await libro();
  await assert.rejects(actualizar(area, beto), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(actualizar(area, caro), falla("no_existe"));
  await assert.rejects(correr(null, "nucleo.actualizar_tableros_de_plantilla", { area, motivo: "x" }), falla("sin_sesion"));
  const llave = await correr(ana, "nucleo.crear_llave", { nombre: "todo", areas: [{ area, nivel: "definicion" }] });
  await assert.rejects(actualizar(area, { userId: ana.userId, keyId: llave.llave }), falla("sin_permiso"));
  assert.equal(await libro(), antes);
  const libre = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Libre", motivo: "prueba" })).area;
  await assert.rejects(actualizar(libre), falla("invalido"));
});

test("un área que ya es del módulo no recibe los tableros de la plantilla genérica", async () => {
  const area = await areaVieja();
  const admin = await base.admin();
  try {
    await admin.query("update collections set owner_module = 'casa' where area_id = $1 and key = 'quehaceres'", [area]);
  } finally {
    await admin.end();
  }
  const antes = await tableros(area);
  assert.deepEqual(await actualizar(area), { reemplazados: [], anadidos: [], conservados: [], omitidos: [] });
  assert.deepEqual(await tableros(area), antes);
});

const automatica = (area: string, actor: Actor = ana) => correr(actor, "nucleo.actualizar_tableros_de_plantilla", { area, motivo: "al actualizarse la app", automatico: true });

test("dos puestas al día seguidas con definiciones distintas reemplazan las dos veces, sin copia", async () => {
  const area = await areaVieja();
  await actualizar(area);
  // la plantilla cambia otra vez: lo que dejó la puesta al día sigue sin editar
  await consultar("update dashboards set definition = jsonb_set(definition, '{bloques}', (definition -> 'bloques') - 0) where area_id = $1", [area]);
  const r = await automatica(area);
  assert.deepEqual([[...r.reemplazados].sort(), r.anadidos, r.conservados], [casa.tableros!.map((t) => t.nombre).sort(), [], []]);
  assert.deepEqual(nombresDe(await tableros(area)), ["Hoy en casa", "Vencimientos y despensa"]);
  assert.deepEqual((await tableros(area)).map((t) => t.version), [3, 3]);
  const [{ n }] = await consultar("select count(*)::int as n from dashboards where area_id = $1 and factory_version = version", [area]);
  assert.equal(n, 2);
});

test("automática: lo editado se respeta y no se añade «(nuevo)»; sin «automatico» sigue como siempre", async () => {
  const area = await areaVieja();
  const [editado] = (await tableros(area)).filter((t) => t.name === "Hoy en casa");
  await correr(ana, "nucleo.cambiar_tablero", { operacion: "configurar", tablero: editado.id, bloque: "pendientes", opciones: { titulo: "Lo mío" }, version: editado.version, motivo: "a mi gusto" });
  const r = await automatica(area);
  assert.deepEqual([r.conservados, r.anadidos, r.reemplazados], [["Hoy en casa"], [], ["Vencimientos y despensa"]]);
  const hoy = await tableros(area);
  assert.deepEqual(nombresDe(hoy), ["Hoy en casa", "Vencimientos y despensa"]);
  assert.equal(hoy[0].definition.bloques[0].opciones.titulo, "Lo mío");
  const antes = await libro();
  assert.deepEqual(await automatica(area), { reemplazados: [], anadidos: [], conservados: ["Hoy en casa"], omitidos: [] });
  assert.equal(await libro(), antes);
  assert.deepEqual((await actualizar(area)).anadidos, ["Hoy en casa (nuevo)"]);
});

test("automática: un tablero que la persona archivó, o renombró, no vuelve; sin «automatico» sí vuelve", async () => {
  const area = await areaVieja();
  const [uno, dos] = await tableros(area);
  await correr(ana, "nucleo.archivar_tablero", { tablero: uno.id, version: uno.version, motivo: "no lo uso" });
  await correr(ana, "nucleo.cambiar_tablero", { operacion: "renombrar", tablero: dos.id, nombre: "Lo mío", version: dos.version, motivo: "otro nombre" });
  const r = await automatica(area);
  assert.deepEqual([r.anadidos, r.reemplazados, r.conservados], [[], [], []]);
  assert.equal((await tableros(area)).length, 2);
  assert.deepEqual([...(await actualizar(area)).anadidos].sort(), [uno.name, dos.name].sort());
});

test("la automática no la hace quien solo lee o escribe datos", async () => {
  const area = await areaVieja();
  const antes = await libro();
  for (const nivel of ["leer", "datos"]) {
    const llave = await correr(ana, "nucleo.crear_llave", { nombre: nivel, areas: [{ area, nivel }] });
    await assert.rejects(automatica(area, { userId: ana.userId, keyId: llave.llave }), falla("sin_permiso"));
  }
  await assert.rejects(automatica(area, beto), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  assert.equal(await libro(), antes);
});

test("automática: dos aparatos a la vez no duplican las pestañas nuevas", async () => {
  const { area } = await withActor(pool, ana, (tx) => aplicarPlantilla(tx, { ...vieja, tableros: [] }, { espacio, nombre: "Casa a la vez", motivo: "prueba", ejemplos: false, hoy: "2026-12-13" }));
  let otra: Promise<unknown> | undefined;
  await withActor(pool, ana, async (tx) => {
    await actualizarTablerosDePlantilla(tx, area, "un aparato", true);
    // el otro llega antes de que el primero termine
    otra = automatica(area);
    await new Promise((r) => setTimeout(r, 300));
  });
  await otra;
  assert.deepEqual(nombresDe(await tableros(area)), ["Hoy en casa", "Vencimientos y despensa"]);
});
