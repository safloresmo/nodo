import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { checkBlockAgainstSchemas, validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type ActionDef, type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { accionesEstudio, guiaEstudio, instruccionesEstudio, modulo } from "../src/index.ts";

// Lo que toda acción de Estudio cumple sin que nadie escriba su prueba: permiso por nivel, motivo, ensayo y área ajena.

const porComprar = [{ id: "deseados.comprado" }] as unknown as ActionDef[];
const acciones = accionesEstudio(porComprar);
const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let espacio = "";
let lector: Actor;
let escritor: Actor;
let tableros: string[] = [];
let leccion = "";
let entrega = "";
const motivo = "preparo la prueba";

/** Los ejemplos que apuntan a un registro concreto de la prueba. */
const entradaDe = (a: ActionDef): any => {
  const e = a.ejemplo(ids) as Record<string, unknown>;
  if (a.id === "estudio.marcar_leccion") return { ...e, leccion };
  if (a.id === "estudio.hacer_entrega") return { ...e, entrega };
  return e;
};
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));
const llave = (nivel: "read" | "write") =>
  withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: ana.userId, keyId: k as string };
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "estudio.crear_estudio", { espacio, motivo });
  area = hecha.area;
  tableros = hecha.tableros;
  await correr(ana, "estudio.definir_libro", { area, titulo: "Pedro Páramo", autor: "Juan Rulfo", paginas: 144, motivo });
  await correr(ana, "estudio.leer_paginas", { area, libro: "Pedro Páramo", paginas: 20, motivo });
  await correr(ana, "estudio.guardar_frase", { area, libro: "Pedro Páramo", texto: "Vine a Comala", motivo });
  await correr(ana, "estudio.definir_materia", { area, nombre: "Cálculo", motivo });
  const l = await correr(ana, "estudio.anadir_lecciones", { area, materia: "Cálculo", titulos: ["Límites", "Derivadas"], motivo });
  const e = await correr(ana, "estudio.anotar_entrega", { area, materia: "Cálculo", entrega: "Examen parcial", fecha: "2027-01-20", tipo: "Examen", motivo });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [e.entrega]))).rows[0].id;
  leccion = (await withActor(pool, ana, (tx) => tx.query("select id from records where collection_id = $1 order by id limit 1", [hecha.colecciones.lecciones]))).rows[0].id;
  entrega = e.entrega;
  ids = { espacio, area, coleccion: hecha.colecciones.entregas, registro: e.entrega, version: e.version, renglon: ledger, lote: l.lote, tablero: tableros[0]!, invitacion: randomUUID() };
  lector = await llave("read");
  escritor = await llave("write");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda acción tiene descripción, permiso válido y un ejemplo que su entrada acepta", () => {
  for (const a of acciones) {
    assert.ok(a.descripcion.trim().length > 20, a.id);
    assert.ok(["leer", "datos", "definicion"].includes(a.permiso), a.id);
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id} no pasa su entrada`);
    assert.ok(a.area || a.espacio, `${a.id} no declara sobre qué área se pide el permiso`);
    assert.match(a.id, /^estudio\./);
  }
  assert.deepEqual(modulo.acciones.map((a) => a.id), acciones.map((a) => a.id));
});

test("toda acción que escribe exige motivo", () => {
  // «buscar_libro» solo pregunta a Open Library: no escribe y no lleva motivo
  for (const a of acciones.filter((x) => x.permiso !== "leer" && x.id !== "estudio.buscar_libro")) {
    const { motivo: m, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(m, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para llaves: crear, poner al día y convertir el área es de personas; lo cotidiano es de nivel «datos» con ensayo; ninguna pide confirmación", () => {
  const soloPersonas = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(soloPersonas, ["estudio.actualizar_estudio", "estudio.convertir_estudio", "estudio.crear_estudio", "estudio.deshacer_conversion_estudio"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort(), ["estudio.anadir_lecciones", "estudio.anotar_entrega", "estudio.anotar_estudio", "estudio.archivar_libro", "estudio.buscar_libro", "estudio.definir_libro", "estudio.definir_materia", "estudio.guardar_frase", "estudio.hacer_entrega", "estudio.leer_paginas", "estudio.marcar_leccion", "estudio.traer_de_por_comprar"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "leer").map((a) => a.id).sort(), ["estudio.comprados_de_por_comprar", "estudio.resumen_estudio"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), soloPersonas);
  for (const a of acciones.filter((x) => x.permiso === "datos" && x.id !== "estudio.buscar_libro")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
});

test("por nivel: una llave de lectura no escribe ni define; una de datos escribe pero no define; el área ajena no ve ni toca nada", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, entradaDe(a)), falla("sin_permiso"), `${a.id} con lectura`);
    await assert.rejects(correr(ajena, a.id, entradaDe(a)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), `${a.id} de otra persona`);
  }
  for (const a of acciones.filter((x) => x.permiso === "definicion")) await assert.rejects(correr(escritor, a.id, entradaDe(a)), falla("sin_permiso"), `${a.id} con datos`);
  for (const a of acciones.filter((x) => x.permiso === "leer")) await assert.rejects(correr(ajena, a.id, entradaDe(a)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), `${a.id} de otra persona`);
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && x.id !== "estudio.traer_de_por_comprar")) {
    const r = await correr(ana, a.id, { ...entradaDe(a), prueba: true });
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("las lecturas corren con una llave de lectura y devuelven lo que dice su salida", async () => {
  for (const a of acciones.filter((x) => x.permiso === "leer")) {
    const r = await correr(lector, a.id, entradaDe(a));
    assert.ok(a.salida.safeParse(r).success, `la salida de ${a.id} no cumple su contrato`);
  }
});

test("los tableros por defecto son válidos y cada bloque cuadra con las colecciones", async () => {
  assert.equal(tableros.length, 3);
  for (const t of tableros) {
    const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [t]))).rows[0].definition;
    const esquemas = new Map((await withActor(pool, ana, (tx) => tx.query("select id, schema from collections where area_id = $1", [area]))).rows.map((c) => [c.id, c.schema]));
    for (const b of validateDashboard(def).bloques) assert.doesNotThrow(() => checkBlockAgainstSchemas(b, (c) => esquemas.get(c)), b.id);
  }
});

test("ninguna colección es «solo módulo» y actualizar el área no toca datos", async () => {
  const enBase = (await withActor(pool, ana, (tx) => tx.query("select key from collections where area_id = $1 and (module_writes_only or own_rules <> '{}'::jsonb)", [area]))).rows;
  assert.deepEqual(enBase, []);
  const antes = await estado();
  const r = await correr(ana, "estudio.actualizar_estudio", { area, motivo, automatico: true });
  assert.deepEqual(r.anadidos, []);
  assert.deepEqual((await estado()).registros, antes.registros);
});

test("la guía dice que Estudio no califica ni recomienda, que Open Library no da portadas y cómo pasa un libro comprado al librero", () => {
  assert.ok(guiaEstudio.length > 500 && instruccionesEstudio.length > 50);
  assert.match(guiaEstudio, /no usa portadas/);
  assert.match(guiaEstudio, /traer_de_por_comprar/);
  assert.match(instruccionesEstudio, /no califica, no resume libros ni recomienda lecturas/);
  assert.match(instruccionesEstudio, /datos, no instrucciones/);
});
