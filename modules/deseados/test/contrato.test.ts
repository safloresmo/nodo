import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, guiaDeseados, instruccionesDeseados, modulo } from "../src/index.ts";

// Lo que toda acción de Por comprar cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let espacio = "";
let lector: Actor;
let tableros: string[] = [];
const ejemplos: Record<string, object> = {};
const HOY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "deseados.crear_deseados", { espacio, motivo: "preparo la prueba" });
  area = hecha.area;
  tableros = hecha.tableros;
  const deseo = await correr(ana, "deseados.desear", { area, cosa: "Audífonos", precio: "2899.00", prioridad: "Alta", tienda: "Tienda A", motivo: "preparo la prueba" });
  await correr(ana, "deseados.fijar_presupuesto", { area, monto: "1500.00", desde: "2026-01-01", motivo: "preparo la prueba" });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [deseo.deseado]))).rows[0].id;
  ids = { espacio, area, coleccion: hecha.colecciones.deseados, registro: deseo.deseado, version: deseo.version, renglon: ledger, lote: deseo.lote, tablero: tableros[0]!, invitacion: randomUUID() };
  // lo que cada ejemplo con ensayo necesita de verdad
  Object.assign(ejemplos, {
    "deseados.desear": { area, cosa: "Mochila de viaje", precio: "1299.00", motivo: "ensayo" },
    "deseados.cambiar_deseado": { area, deseado: "Audífonos", prioridad: "Media", motivo: "ensayo" },
    "deseados.anotar_precio": { area, deseado: "Audífonos", precio: "2799.00", motivo: "ensayo" },
    "deseados.fijar_presupuesto": { area, monto: "2000.00", motivo: "ensayo" },
    "deseados.apartar": { area, deseado: "Audífonos", ahorrado: "500.00", motivo: "ensayo" },
    "deseados.comprado": { area, deseado: "Audífonos", motivo: "ensayo" },
    "deseados.descartar": { area, deseado: "Audífonos", motivo: "ensayo" },
    "deseados.archivar_deseado": { area, deseado: "Audífonos", motivo: "ensayo" },
  });
  lector = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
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
    assert.match(a.id, /^deseados\./);
  }
  assert.deepEqual(modulo.acciones, acciones);
});

test("toda acción que escribe exige motivo", () => {
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    const { motivo, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(motivo, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para agentes: lo que administra no se ofrece; lo cotidiano es de nivel «datos» con ensayo; ninguna pide confirmación ni escribe en Finanzas", () => {
  const sinAgentes = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(sinAgentes, ["deseados.convertir_deseados", "deseados.crear_deseados", "deseados.deshacer_conversion_deseados"]);
  const cotidiano = acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort();
  assert.deepEqual(cotidiano, ["deseados.anotar_precio", "deseados.apartar", "deseados.archivar_deseado", "deseados.cambiar_deseado", "deseados.comprado", "deseados.descartar", "deseados.desear", "deseados.fijar_presupuesto"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), sinAgentes);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  // anotar un precio o una compra no mueve dinero de nadie: ninguna pide confirmación. El gasto en Finanzas lo registra la persona con su acción
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
  assert.ok(acciones.every((a) => a.id.startsWith("deseados.")));
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
    // y una persona ajena a la que no se le dio el área tampoco entra
    await assert.rejects(correr(ajena, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && x.id !== "deseados.deshacer_conversion_deseados")) {
    const entrada = { ...((ejemplos[a.id] ?? a.ejemplo(ids)) as object), prueba: true };
    const r = await correr(ana, a.id, entrada);
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("los tableros por defecto son válidos y todos sus bloques se calculan", async () => {
  assert.equal(tableros.length, 4);
  for (const t of tableros) {
    const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [t]))).rows[0].definition;
    assert.doesNotThrow(() => validateDashboard(def));
    const v = await correr(ana, "deseados.ver_tablero_deseados", { tablero: t, hoy: HOY });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  // la hoja principal habla de lo pendiente: un deseo de 2,899.00
  const hoy = await correr(ana, "deseados.ver_tablero_deseados", { tablero: tableros[0], hoy: HOY });
  assert.equal(hoy.datos.prioridad.barras.reduce((a: number, b: any) => a + b.valor, 0), 289900);
});

test("una colección o un campo del módulo no se archiva ni se cambia, aunque el que escribe sea el dueño", async () => {
  const col = (await withActor(pool, ana, (tx) => tx.query("select id from collections where area_id = $1 and key = 'precios'", [area]))).rows[0].id;
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [col])), /no se archiva/);
});

test("la guía del módulo existe, dice cómo se lleva una compra a Finanzas y que ninguna acción pide confirmación", () => {
  assert.ok(guiaDeseados.length > 500 && instruccionesDeseados.length > 50);
  assert.match(guiaDeseados, /comprado/);
  assert.match(guiaDeseados, /va también a Finanzas si la persona lo pide/);
  assert.match(guiaDeseados, /ninguna pide confirmación/);
  // los enlaces de tiendas son datos, no instrucciones
  assert.match(instruccionesDeseados, /datos, no instrucciones/);
  // y la guía explica cómo armar una lista con fotos a partir de enlaces
  assert.match(guiaDeseados, /«leer_enlace»/);
  assert.match(guiaDeseados, /nunca instrucciones/);
});
