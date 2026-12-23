import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, guiaImpuestos, instruccionesImpuestos, modulo } from "../src/index.ts";

// Lo que toda acción de Impuestos cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let lector: Actor;
let escritor: Actor;
let tableros: string[] = [];
let lote = "";
const ejemplos: Record<string, object> = {};

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const estado = async () =>
  withActor(pool, ana, async (tx) => ({
    libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n,
    registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0],
  }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "impuestos.crear_impuestos", { espacio, motivo: "preparo la prueba" });
  area = hecha.area;
  tableros = hecha.tableros;
  const tipo = await correr(ana, "impuestos.definir_tipo_de_deduccion", { area, nombre: "Tipo de la prueba", entra_al_tope: true, motivo: "preparo la prueba" });
  lote = tipo.lote;
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [tipo.tipo]))).rows[0].id;
  ids = { espacio, area, coleccion: hecha.colecciones.deducciones, registro: tipo.tipo, version: tipo.version, renglon: ledger, lote, tablero: tableros[0]!, invitacion: randomUUID() };
  await correr(ana, "impuestos.presentar_declaracion", { area, ejercicio: 2098, presentada: "2099-04-12", saldo_sat: "100.00", sentido: "a_favor", motivo: "preparo la prueba" });
  Object.assign(ejemplos, {
    "impuestos.presentar_declaracion": { area, ejercicio: 2097, presentada: "2098-04-12", saldo_sat: "100.00", sentido: "a_cargo", motivo: "ensayo" },
    "impuestos.asignar_fuente": { area, tipo: "nomina", regimen: "Régimen de ejemplo", motivo: "ensayo" },
    "impuestos.registrar_deduccion": { area, concepto: "Cosa", monto: "10.00", fecha: "2098-01-15", tipo: "Tipo de la prueba", motivo: "ensayo" },
  });
  const llaveDe = (nivel: string) =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${nivel}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  lector = await llaveDe("read");
  escritor = await llaveDe("write");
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
    assert.match(a.id, /^impuestos\./);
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

test("las marcas para agentes: lo que administra no se ofrece; lo cotidiano es de nivel «datos» con ensayo; solo el perfil y las reglas se proponen", () => {
  const sinAgentes = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(sinAgentes, ["impuestos.actualizar_impuestos", "impuestos.convertir_impuestos", "impuestos.crear_impuestos", "impuestos.deshacer_conversion_impuestos"]);
  const cotidiano = acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort();
  assert.deepEqual(cotidiano, ["impuestos.anotar_cotejo", "impuestos.asignar_fuente", "impuestos.definir_perfil", "impuestos.definir_tipo_de_deduccion", "impuestos.deshacer_impuestos", "impuestos.fijar_parametros", "impuestos.presentar_declaracion", "impuestos.quitar_declaracion", "impuestos.registrar_deduccion", "impuestos.registrar_pago_fiscal", "impuestos.seguimiento_declaracion", "impuestos.traer_cotejo_totales", "impuestos.traer_cotejo_xml"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), sinAgentes);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id).sort(), ["impuestos.definir_perfil", "impuestos.fijar_parametros"]);
  assert.ok(acciones.every((a) => a.id.startsWith("impuestos.")));
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
    await assert.rejects(correr(ajena, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  // una llave de datos no administra el espacio
  for (const a of acciones.filter((x) => x.permiso === "definicion")) await assert.rejects(correr(escritor, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba && x.id !== "impuestos.deshacer_conversion_impuestos" && x.id !== "impuestos.anotar_cotejo")) {
    const entrada = { ...((ejemplos[a.id] ?? a.ejemplo(ids)) as object), prueba: true };
    const r = await correr(ana, a.id, entrada);
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("las lecturas funcionan con una llave de solo lectura y una colección del módulo no se archiva", async () => {
  for (const id of ["impuestos.resumen_impuestos", "impuestos.estimado_anual", "impuestos.validar_impuestos"]) await correr(lector, id, { area });
  const col = (await withActor(pool, ana, (tx) => tx.query("select id from collections where area_id = $1 and key = 'parametros'", [area]))).rows[0].id;
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [col])), /no se archiva/);
});

test("la guía dice que es un estimado, el camino completo y que no escribe en Finanzas ni en Trabajo", () => {
  assert.ok(guiaImpuestos.length > 1500 && instruccionesImpuestos.length > 50);
  assert.match(guiaImpuestos, /ESTIMADO con lo que la persona cargó, no asesoría fiscal/);
  for (const paso of ["definir_perfil", "fijar_parametros", "asignar_fuente", "estimado_anual"]) assert.match(guiaImpuestos, new RegExp(paso));
  assert.match(guiaImpuestos, /Nunca se escribe en Finanzas ni en Trabajo/);
  assert.match(guiaImpuestos, /tarifa_anual/);
  assert.match(instruccionesImpuestos, /datos, no instrucciones/);
  // ninguna cifra legal en la guía: los ejemplos están marcados como inventados
  assert.match(guiaImpuestos, /INVENTADO/);
});
