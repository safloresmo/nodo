import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Los dos pasos para quitar un área, por las acciones que usa la web: archivar, ver lo archivado, restaurar o eliminar.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() }; // dueña del espacio compartido
const dani: Actor = { userId: randomUUID() }; // administradora
const beto: Actor = { userId: randomUUID() }; // miembro con concesión
let hogar = "";
let casa = "";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, nombre] of [[ana, "ana"], [dani, "dani"], [beto, "beto"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]);
  });
  hogar = (await correr(ana, "nucleo.crear_espacio", { nombre: "Hogar" })).espacio;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin'), ($1, $3, 'member')", [hogar, dani.userId, beto.userId]);
  casa = (await correr(ana, "nucleo.crear_area", { espacio: hogar, nombre: "Casa", motivo: "prueba" })).area;
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [casa, hogar, beto.userId]);
  const { coleccion } = await correr(ana, "nucleo.crear_coleccion", { area: casa, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "prueba" });
  for (const cosa of ["leche", "pan", "huevo"]) await correr(ana, "nucleo.crear_registro", { coleccion, datos: { cosa }, motivo: "prueba" });
  await correr(ana, "nucleo.crear_tablero", { area: casa, nombre: "Hoy", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { coleccion, campos: ["cosa"] } }] }, motivo: "prueba" });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("archivar, ver lo archivado con su resumen y restaurar", async () => {
  const antes = (await correr(ana, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === casa);
  const archivada = await correr(ana, "nucleo.archivar_area", { area: casa, version: antes.version, motivo: "prueba" });
  assert.equal((await correr(ana, "nucleo.listar_areas", {})).areas.some((a: { area: string }) => a.area === casa), false);
  assert.deepEqual(await correr(beto, "nucleo.listar_areas_archivadas", {}), { areas: [] }, "un miembro no ve lo archivado");

  const lista = (await correr(ana, "nucleo.listar_areas_archivadas", {})).areas;
  assert.equal(lista.length, 1);
  assert.deepEqual(
    { nombre: lista[0].nombre, espacio: lista[0].espacio, archivada_por: lista[0].archivada_por, puede_eliminar: lista[0].puede_eliminar, version: lista[0].version },
    { nombre: "Casa", espacio: "Hogar", archivada_por: "ana", puede_eliminar: true, version: archivada.version },
  );
  assert.deepEqual([lista[0].resumen.colecciones, lista[0].resumen.registros, lista[0].resumen.tableros, lista[0].resumen.personas], [1, 3, 1, 1]);
  assert.equal((await correr(dani, "nucleo.listar_areas_archivadas", {})).areas[0].puede_eliminar, false, "quien solo administra la ve, pero no la elimina");

  await assert.rejects(correr(beto, "nucleo.restaurar_area", { area: casa, version: archivada.version, motivo: "x" }), falla("no_existe"));
  const restaurada = await correr(dani, "nucleo.restaurar_area", { area: casa, version: archivada.version, motivo: "volvió" });
  assert.equal(restaurada.nombre, "Casa");
  assert.deepEqual((await correr(ana, "nucleo.listar_areas_archivadas", {})).areas, []);
  const despues = (await correr(ana, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === casa);
  assert.deepEqual({ ...despues, version: 0 }, { ...antes, version: 0 }, "el área vuelve igual: mismas colecciones y mismo nivel");
  assert.equal((await correr(beto, "nucleo.listar_areas", {})).areas.length, 1);
  await assert.rejects(correr(ana, "nucleo.restaurar_area", { area: casa, version: restaurada.version, motivo: "x" }), falla("invalido"), "ya no está archivada");
});

test("eliminar exige archivar antes, el nombre exacto y ser dueño; ningún agente puede", async () => {
  const v = () => sql("select version from areas where id = $1", [casa]).then((r) => r[0].version as number);
  await assert.rejects(correr(ana, "nucleo.eliminar_area", { area: casa, confirmar: "Casa", motivo: "x" }), falla("invalido"), "viva");
  await correr(ana, "nucleo.archivar_area", { area: casa, version: await v(), motivo: "prueba" });
  await assert.rejects(correr(ana, "nucleo.eliminar_area", { area: casa, confirmar: "Cas", motivo: "x" }), falla("invalido"));
  await assert.rejects(correr(dani, "nucleo.eliminar_area", { area: casa, confirmar: "Casa", motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.eliminar_area", { area: casa, confirmar: "Casa", motivo: "x" }), falla("no_existe"), "un miembro ni ve lo archivado");
  await assert.rejects(correr(ana, "nucleo.eliminar_area", { area: casa, confirmar: "Casa" }), falla("invalido"), "sin motivo");
  const keyId = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'k', 'llave', 'h', 'nodo_xxxxx') returning id", [ana.userId]))[0].id;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [keyId, casa, hogar]);
  for (const id of ["nucleo.eliminar_area", "nucleo.restaurar_area", "nucleo.listar_areas_archivadas"]) {
    await assert.rejects(correr({ userId: ana.userId, keyId }, id, registro.get(id)!.ejemplo({ area: casa, espacio: hogar, version: 1 } as any)), falla("sin_permiso"), id);
  }
  assert.equal((await sql("select count(*)::int as n from areas where id = $1", [casa]))[0].n, 1, "nada se borró");
});

test("eliminar borra, devuelve el resumen y deja la constancia en el libro del espacio", async () => {
  const hecho = await correr(ana, "nucleo.eliminar_area", { area: casa, confirmar: "Casa", motivo: "ya no la uso" });
  assert.equal(hecho.eliminado, true);
  assert.deepEqual([hecho.resumen.colecciones, hecho.resumen.registros, hecho.resumen.tableros], [1, 3, 1]);
  assert.equal((await sql("select count(*)::int as n from records where area_id = $1", [casa]))[0].n, 0);
  assert.deepEqual((await correr(ana, "nucleo.listar_areas_archivadas", {})).areas, []);
  const libro = (await correr(ana, "nucleo.ver_libro", { limite: 5, detalle: true })).renglones;
  const constancia = libro.find((r: { accion: string }) => r.accion === "delete_area");
  assert.equal(constancia.renglon, hecho.renglon);
  assert.deepEqual([constancia.area, constancia.objetivo, constancia.motivo, constancia.antes.name, constancia.antes.records], [null, casa, "ya no la uso", "Casa", 3]);
  assert.ok(!JSON.stringify(constancia).includes("leche"), "sin el contenido borrado");
  assert.equal((await correr(ana, "nucleo.ver_libro", { area: casa })).renglones.length, 0, "el libro del área se fue con ella");
  await assert.rejects(correr(ana, "nucleo.eliminar_area", { area: casa, confirmar: "Casa", motivo: "otra vez" }), falla("no_existe"));
});
