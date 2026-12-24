import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Los cuartos por casa: sin elegir, igual que antes; elegidos, todo lo que usa un cuarto se revisa contra ellos y renombrar o quitar mueve lo guardado.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let llaveDefine: Actor;
let llaveDatos: Actor;
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const m = { motivo: "prueba" };
const q = async (sql: string, args: unknown[] = []) => (await withActor(pool, ana, (tx) => tx.query(sql, args))).rows;
const cuartoDe = async (nombre: string) => (await q("select data ->> 'cuarto' as c from records where area_id = $1 and data ->> 'nombre' = $2 and not archived", [area, nombre]))[0]?.c;
const llave = async (nivel: string) =>
  withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: ana.userId, keyId: k as string };
  });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  area = (await correr(ana, "casa.crear_casa", { espacio, ...m })).area;
  const admin = await base.admin();
  await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, beto.userId]);
  await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  await admin.end();
  llaveDefine = await llave("define");
  llaveDatos = await llave("write");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("sin elegir los suyos, la casa tiene la lista de siempre y un cuarto de fuera se rechaza diciendo cuáles hay", async () => {
  const v = await correr(ana, "casa.ver_cuartos", { area });
  assert.equal(v.configurado, false);
  assert.deepEqual(v.cuartos.map((c: any) => c.nombre), ["Cocina", "Baño", "Recámara", "Sala", "Comedor", "Lavandería", "Patio", "Toda la casa", "Otro"]);
  await correr(ana, "casa.anadir_cosa", { area, nombre: "Refrigerador", cuarto: "cocina", ...m });
  assert.equal(await cuartoDe("Refrigerador"), "Cocina", "se guarda con el nombre de la casa");
  await assert.rejects(correr(ana, "casa.anadir_cosa", { area, nombre: "Cama", cuarto: "Recámara 1", ...m }), (e: any) => falla("invalido")(e) && /Recámara, Sala/.test(e.message));
  await assert.rejects(correr(ana, "casa.definir_quehacer", { area, tarea: "Barrer", cuarto: "Azotea", ...m }), (e: any) => falla("invalido")(e) && /Cocina, Baño/.test(e.message));
});

test("definir los cuartos del dueño renombra lo guardado, cambia los dibujos y se deshace entero", async () => {
  await correr(ana, "casa.actualizar_casa", { area, ...m });
  await correr(ana, "casa.anadir_cosa", { area, nombre: "Cama", cuarto: "Recámara", ...m });
  await correr(ana, "casa.anadir_cosa", { area, nombre: "Lavadora", cuarto: "Lavandería", ...m });
  await correr(ana, "casa.anadir_cosa", { area, nombre: "Mesa", cuarto: "Comedor", ...m });
  await correr(ana, "casa.anadir_planta", { area, nombre: "Helecho", tipo: "hoja_grande", cuarto: "Comedor", ...m });
  await correr(ana, "casa.definir_quehacer", { area, tarea: "Cambiar sábanas", cuarto: "Recámara", cada_dias: 14, ...m });
  const antes = await correr(ana, "casa.ver_cuartos", { area });
  const lista = [{ nombre: "Recámara 1", antes: "Recámara" }, { nombre: "Recámara 2" }, { nombre: "Baño" }, { nombre: "Lavado", antes: "Lavandería" }, { nombre: "Cocina" }, { nombre: "Sala-comedor", antes: "Sala" }, { nombre: "Toda la casa" }, { nombre: "Otro" }];
  await assert.rejects(correr(ana, "casa.definir_cuartos", { area, cuartos: lista, ...m }), (e: any) => falla("invalido")(e) && /Comedor.*pasan_a/.test(e.message), "Comedor tiene una cosa: pregunta a dónde pasa");
  const ensayo = await correr(ana, "casa.definir_cuartos", { area, cuartos: lista, pasan_a: { Comedor: "Sala-comedor", Patio: "Otro" }, version: antes.version, prueba: true, ...m });
  assert.equal(ensayo.prueba, true);
  assert.equal((await correr(ana, "casa.ver_cuartos", { area })).configurado, false, "el ensayo no guarda");
  const hecho = await correr(ana, "casa.definir_cuartos", { area, cuartos: lista, pasan_a: { Comedor: "Sala-comedor", Patio: "Otro" }, version: antes.version, ...m });
  assert.deepEqual(hecho.cuartos.map((c: any) => [c.nombre, c.tipo]), [["Recámara 1", "recamara"], ["Recámara 2", "recamara"], ["Baño", "bano"], ["Lavado", "lavado"], ["Cocina", "cocina"], ["Sala-comedor", "sala_comedor"], ["Toda la casa", "otro"], ["Otro", "otro"]]);
  assert.deepEqual(hecho.pasaron, { cosas: 3, quehaceres: 1, plantas: 1 });
  assert.equal((await q("select data ->> 'cuarto' as c from records where area_id = $1 and data ->> 'nombre' = 'Helecho'", [area]))[0].c, "Sala-comedor", "la planta pasa con su cuarto");
  assert.equal(await cuartoDe("Cama"), "Recámara 1");
  assert.equal(await cuartoDe("Lavadora"), "Lavado");
  assert.equal(await cuartoDe("Mesa"), "Sala-comedor");
  assert.equal(await cuartoDe("Cambiar sábanas"), undefined, "el quehacer guarda «tarea», no «nombre»");
  assert.equal((await q("select data ->> 'cuarto' as c from records where area_id = $1 and data ->> 'tarea' = 'Cambiar sábanas'", [area]))[0].c, "Recámara 1");
  // el inventario dibuja los cuartos de la casa, con sus tipos, aunque no tengan cosas
  const inv = await correr(ana, "casa.resumen_inventario", { area });
  assert.deepEqual(inv.cuartos.map((c: any) => [c.cuarto, c.tipo]), [["Recámara 1", "recamara"], ["Recámara 2", "recamara"], ["Baño", "bano"], ["Lavado", "lavado"], ["Cocina", "cocina"], ["Sala-comedor", "sala_comedor"], ["Toda la casa", "otro"], ["Otro", "otro"]]);
  // ya no valen los de antes ni se inventan otros
  await assert.rejects(correr(ana, "casa.anadir_cosa", { area, nombre: "Sillón", cuarto: "Sala", ...m }), falla("invalido"));
  await correr(ana, "casa.anadir_cosa", { area, nombre: "Sillón", cuarto: "sala-comedor", ...m });
  // a la base cruda tampoco se le cuela un cuarto que no existe
  const cosas = (await q("select id from collections where area_id = $1 and key = 'cosas'", [area]))[0].id;
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cosas, change: { kind: "create", data: { nombre: "X", cuarto: "Fantasma", estado: "Tengo" } }, reason: "prueba", unit: "centavos" })), /Fantasma/);
  // repetir la misma lista no cambia nada
  const igual = await correr(ana, "casa.definir_cuartos", { area, cuartos: hecho.cuartos.map((c: any) => ({ nombre: c.nombre, tipo: c.tipo })), ...m });
  assert.equal(igual.sin_cambios, true);
  // deshacer devuelve todo a como estaba: la casa vuelve a la lista de siempre y lo guardado, a su cuarto
  await withActor(pool, ana, (tx) => undoBatch(tx, hecho.lote, "deshecho"));
  assert.equal((await correr(ana, "casa.ver_cuartos", { area })).configurado, false);
  assert.equal(await cuartoDe("Cama"), "Recámara");
  assert.equal(await cuartoDe("Lavadora"), "Lavandería");
  assert.equal(await cuartoDe("Mesa"), "Comedor");
});

test("dos personas editando a la vez no se pisan; quitar con cosas pregunta y nada se pierde", async () => {
  const v = await correr(ana, "casa.ver_cuartos", { area });
  const base_ = ["Cocina", "Baño", "Recámara", "Sala", "Comedor", "Lavandería", "Patio", "Toda la casa", "Otro"].map((nombre) => ({ nombre }));
  await correr(ana, "casa.definir_cuartos", { area, cuartos: [...base_, { nombre: "Estudio" }].slice(0, 10).filter((c) => c.nombre !== "Patio"), pasan_a: { Patio: "Otro" }, version: v.version, ...m });
  await assert.rejects(correr(ana, "casa.definir_cuartos", { area, cuartos: base_, version: v.version, ...m }), falla("conflicto"));
  const actual = await correr(ana, "casa.ver_cuartos", { area });
  assert.equal(actual.configurado, true);
  assert.ok(actual.cuartos.some((c: any) => c.nombre === "Estudio" && c.tipo === "estudio"), "el dibujo se sugiere por el nombre");
  await correr(ana, "casa.anadir_cosa", { area, nombre: "Escritorio", cuarto: "Estudio", ...m });
  const sinEstudio = base_.filter((c) => c.nombre !== "Patio");
  await assert.rejects(correr(ana, "casa.definir_cuartos", { area, cuartos: sinEstudio, ...m }), (e: any) => falla("invalido")(e) && /Estudio.*pasan_a/.test(e.message));
  assert.equal(await cuartoDe("Escritorio"), "Estudio", "nada se movió ni se perdió");
  const sin = await correr(ana, "casa.definir_cuartos", { area, cuartos: sinEstudio, pasan_a: { Estudio: "Toda la casa" }, ...m });
  assert.deepEqual(sin.quitados, ["Estudio"]);
  assert.equal(await cuartoDe("Escritorio"), "Toda la casa");
});

test("quien tiene datos o solo lectura no define; una llave con nivel de definición sí, y con 20 cuartos de nombres largos", async () => {
  const entrada = { area, cuartos: [{ nombre: "Cocina" }], ...m };
  await assert.rejects(correr(beto, "casa.definir_cuartos", entrada), falla("sin_permiso"));
  await assert.rejects(correr(llaveDatos, "casa.definir_cuartos", entrada), falla("sin_permiso"));
  assert.ok((await correr(beto, "casa.ver_cuartos", { area })).puede_definir === false);
  const largos = Array.from({ length: 18 }, (_, i) => ({ nombre: `Cuarto de visitas número ${String(i + 1).padStart(2, "0")} de la casa grande`.slice(0, 40) }));
  const veinte = await correr(llaveDefine, "casa.definir_cuartos", { area, cuartos: [...largos, { nombre: "Toda la casa" }, { nombre: "Otro" }], pasan_a: { Cocina: "Otro", Baño: "Otro", Recámara: "Otro", Sala: "Otro", Comedor: "Otro", Lavandería: "Otro" }, ...m });
  assert.equal(veinte.cuartos.length, 20);
  await assert.rejects(correr(llaveDefine, "casa.definir_cuartos", { area, cuartos: [...largos, { nombre: "Uno más" }, { nombre: "Toda la casa" }, { nombre: "Otro" }], ...m }), falla("invalido"));
  await assert.rejects(correr(llaveDefine, "casa.definir_cuartos", { area, cuartos: [{ nombre: "x".repeat(41) }], ...m }), () => true);
});
