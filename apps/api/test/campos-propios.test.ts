import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { columnasCsv } from "../../../modules/nucleo/src/exportar-datos.ts";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Campos propios en la colección de un módulo (Plantas de Casa): se añaden, renombran y quitan solo los propios; lo del módulo
// no se toca, el módulo sigue escribiendo y la puesta al día los conserva.

const registro = createRegistry([...acciones, ...accionesCasa]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
let area = "";
let plantas = "";
let planta = "";
let llave: Actor;
let llaveLeer: Actor;

const m = { motivo: "prueba" };
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const describir = () => correr(ana, "nucleo.describir_coleccion", { coleccion: plantas });
const propio = async (entrada: object, actor = ana) => correr(actor, "nucleo.campo_propio", { coleccion: plantas, version: (await describir()).version, ...m, ...entrada });
const registroDe = async () => (await withActor(pool, ana, (tx) => tx.query("select data, version from records where id = $1", [planta]))).rows[0];

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'carla', 'Carla')", [carla.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  area = (await correr(ana, "casa.crear_casa", { espacio, ...m })).area;
  const admin = await base.admin();
  await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, beto.userId]);
  await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  plantas = (await admin.query("select id from collections where area_id = $1 and key = 'plantas'", [area])).rows[0].id;
  await admin.end();
  const nueva = async (nivel: string) => {
    const k = (await admin2.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'llave ' || $3::text, 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID(), nivel])).rows[0].id as string;
    await admin2.query("insert into key_grants (key_id, area_id, workspace_id, level) select $1, $2, workspace_id, $3 from areas where id = $2", [k, area, nivel]);
    return { userId: ana.userId, keyId: k } as Actor;
  };
  const admin2 = await base.admin();
  llave = await nueva("write");
  llaveLeer = await nueva("read");
  await admin2.end();
  planta = (await correr(ana, "casa.anadir_planta", { area, nombre: "Helecho", tipo: "hierba", cuarto: "Sala", ...m })).planta;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("se añade un campo de opción propio: sale marcado, al final y con clave x_", async () => {
  const antes = await describir();
  assert.equal(antes.modulo, "casa");
  const ensayo = await propio({ operacion: "anadir", etiqueta: "Color", tipo: "opcion", opciones: ["Verde", "Morada"], prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await describir()).version, antes.version, "con prueba no se guarda");
  const hecha = await propio({ operacion: "anadir", etiqueta: "Color", tipo: "opcion", opciones: ["Verde", "Morada"] });
  assert.equal(hecha.campo, "x_color");
  assert.deepEqual(hecha.campos.x_color, { tipo: "texto", etiqueta: "Color", propio: true, opciones: ["Verde", "Morada"] });
  assert.equal(Object.keys(hecha.campos).at(-1), "x_color");
  assert.equal((await propio({ operacion: "anadir", etiqueta: "Color", tipo: "texto" })).campo, "x_color_2", "una etiqueta repetida no pisa la clave");
  await propio({ operacion: "quitar", campo: "x_color_2" });
  for (const tipo of ["numero", "fecha", "booleano"]) assert.equal((await propio({ operacion: "anadir", etiqueta: `Prueba ${tipo}`, tipo })).campos[`x_prueba_${tipo}`].tipo, tipo);
  await assert.rejects(propio({ operacion: "anadir", etiqueta: "Sin lista", tipo: "opcion" }), falla("invalido"));
});

test("el módulo sigue validando lo suyo y ignora el campo propio; la persona lo escribe por la vía genérica", async () => {
  await correr(ana, "nucleo.cambiar_registro", { coleccion: plantas, registro: planta, campos: { x_color: "Verde" }, version: (await registroDe()).version, ...m });
  await assert.rejects(correr(ana, "nucleo.cambiar_registro", { coleccion: plantas, registro: planta, campos: { x_color: "Azul" }, version: (await registroDe()).version, ...m }), falla("invalido"));
  const riego = await correr(ana, "casa.regar_planta", { area, planta, tierra: "seca", ...m });
  assert.equal(riego.ya_regada, false, "regar sigue funcionando");
  assert.equal((await registroDe()).data.x_color, "Verde", "el riego no pisa el campo propio");
  await assert.rejects(correr(ana, "casa.cambiar_planta", { area, planta, x_color: "Morada", ...m }), (e) => e instanceof Error, "el módulo no acepta campos de más");
  assert.equal((await correr(ana, "casa.ver_planta", { area, planta })).nombre, "Helecho");
  assert.match(columnasCsv((await withActor(pool, ana, (tx) => tx.query("select schema from collections where id = $1", [plantas]))).rows[0].schema).find((c) => c.clave === "x_color")?.titulo ?? "", /^Color/, "la exportación lo lleva");
});

test("solo los campos propios cambian: los del módulo no", async () => {
  await assert.rejects(propio({ operacion: "cambiar", campo: "nombre", etiqueta: "Otro" }), (e) => falla("invalido")(e) && /del módulo/.test((e as Error).message));
  await assert.rejects(propio({ operacion: "quitar", campo: "cada_dias" }), falla("invalido"));
  await assert.rejects(propio({ operacion: "quitar", campo: "no_existe" }), falla("invalido"));
  // por la vía genérica, la base de datos también lo impide
  const c = await describir();
  const campos = { ...c.campos, nombre: { ...c.campos.nombre, etiqueta: "Mi nombre" } };
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: plantas, campos, version: c.version, ...m }));
  // un campo propio no se hace del módulo ni cambia de tipo a la mala
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: plantas, campos: { ...c.campos, x_color: { tipo: "numero", etiqueta: "Color", propio: true } }, version: c.version, ...m }));
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: plantas, campos: { ...c.campos, x_color: { tipo: "texto", etiqueta: "Color", opciones: ["Verde"] } }, version: c.version, ...m }));
});

test("cambiar la etiqueta y las opciones: una opción en uso no se quita", async () => {
  const r = await propio({ operacion: "cambiar", campo: "x_color", etiqueta: "Color de la maceta", opciones: ["Verde", "Morada", "Roja"] });
  assert.equal(r.campos.x_color.etiqueta, "Color de la maceta");
  assert.equal(r.campos.x_color.propio, true);
  await assert.rejects(propio({ operacion: "cambiar", campo: "x_color", opciones: ["Morada", "Roja"] }), (e) => falla("invalido")(e) && /«Verde».*1 registro/.test((e as Error).message));
  await assert.rejects(propio({ operacion: "cambiar", campo: "x_prueba_fecha", opciones: ["a"] }), falla("invalido"));
  await assert.rejects(propio({ operacion: "cambiar", campo: "x_color" }), falla("invalido"));
});

test("la puesta al día del módulo conserva los campos propios", async () => {
  const antes = (await describir()).campos;
  await correr(ana, "casa.actualizar_casa", { area, motivo: "puesta al día automática", automatico: true });
  const despues = (await describir()).campos;
  assert.deepEqual(despues.x_color, antes.x_color);
  assert.deepEqual(Object.keys(despues).filter((k) => k.startsWith("x_")), Object.keys(antes).filter((k) => k.startsWith("x_")));
});

test("quitar retira el campo sin borrar sus datos; permisos y versión", async () => {
  await assert.rejects(propio({ operacion: "anadir", etiqueta: "Maceta", tipo: "texto" }, beto), falla("sin_permiso"));
  await assert.rejects(propio({ operacion: "anadir", etiqueta: "Maceta", tipo: "texto" }, carla), falla("no_existe"));
  await assert.rejects(propio({ operacion: "anadir", etiqueta: "Maceta", tipo: "texto", version: 1 }), falla("conflicto"));
  await assert.rejects(propio({ operacion: "anadir", etiqueta: "Maceta", tipo: "texto", motivo: " " }));
  const r = await propio({ operacion: "quitar", campo: "x_color" });
  assert.equal(r.campos.x_color.oculto, true);
  assert.equal((await registroDe()).data.x_color, "Verde", "el dato se conserva");
  await assert.rejects(propio({ operacion: "quitar", campo: "x_color" }), (e) => falla("invalido")(e) && /ya está quitado/.test((e as Error).message));
});

test("una colección libre no usa esta acción", async () => {
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const libre = await correr(ana, "nucleo.crear_area", { espacio, nombre: "Libre", ...m });
  const c = await correr(ana, "nucleo.crear_coleccion", { area: libre.area, clave: "cosas", nombre: "Cosas", campos: { nombre: { tipo: "texto" } }, ...m });
  await assert.rejects(correr(ana, "nucleo.campo_propio", { coleccion: c.coleccion, version: c.version, operacion: "anadir", etiqueta: "Color", tipo: "texto", ...m }), falla("invalido"));
});

test("una llave con «datos» anota solo los campos propios de una colección que solo escribe el módulo", async () => {
  await propio({ operacion: "anadir", etiqueta: "Maceta", tipo: "texto" });
  await propio({ operacion: "anadir", etiqueta: "Tamaño", tipo: "numero" });
  const v = async () => (await registroDe()).version;
  const anotar = async (actor: Actor, datos: object, version?: number) => correr(actor, "nucleo.anotar_propios", { coleccion: plantas, registro: planta, version: version ?? (await v()), datos, ...m });
  // la vía genérica sigue cerrada con llave
  await assert.rejects(correr(llave, "nucleo.cambiar_registro", { coleccion: plantas, registro: planta, campos: { x_maceta: "Barro" }, version: await v(), ...m }), (e) => e instanceof DomainError);
  const r = await anotar(llave, { x_maceta: "Barro", x_tamano: 12 });
  assert.deepEqual([r.datos.x_maceta, r.datos.x_tamano, r.datos.nombre], ["Barro", 12, "Helecho"]);
  assert.ok(r.renglon, "queda en el libro");
  await assert.rejects(anotar(llave, { x_maceta: "Otra" }, 1), falla("conflicto"));
  await assert.rejects(anotar(llave, { x_tamano: "grande" }), falla("invalido"), "el tipo debe coincidir");
  await assert.rejects(anotar(llave, { cada_dias: 3 }), (e) => falla("invalido")(e) && /no es un campo propio/.test((e as Error).message));
  await assert.rejects(anotar(llave, { x_maceta: "Lisa", cada_dias: 3 }), falla("invalido"));
  await assert.rejects(anotar(llave, { x_color: "Verde" }), falla("invalido"), "uno quitado ya no se anota");
  await assert.rejects(anotar(llave, {}), falla("invalido"));
  await assert.rejects(anotar(llaveLeer, { x_maceta: "Lisa" }), falla("sin_permiso"));
  await assert.rejects(anotar(carla, { x_maceta: "Lisa" }), falla("no_existe"));
  assert.equal((await registroDe()).data.x_maceta, "Barro", "lo rechazado no escribió nada");
  // el módulo sigue cerrado para la llave tras anotar
  await assert.rejects(correr(llave, "nucleo.cambiar_registro", { coleccion: plantas, registro: planta, campos: { nombre: "X" }, version: await v(), ...m }), (e) => e instanceof DomainError);
  // borrar lo anotado y deshacer
  const b = await anotar(llave, { x_maceta: null });
  assert.equal(b.datos.x_maceta ?? null, null);
  await correr(ana, "nucleo.deshacer", { renglon: b.renglon, motivo: "deshago" });
  assert.equal((await registroDe()).data.x_maceta, "Barro");
});
