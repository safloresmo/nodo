import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, applyChange, createPool, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Lo que hay en producción (hasta la 0041): un área de Casa ya convertida, con una sola persona con acceso y dos anotaciones
// sin cuenta en «miembros» que llegaron de otra aplicación. La 0042 no puede fallar ni dejarla inservible.

const registro = createRegistry(acciones);
const HOY = "2026-12-15";

test("0042 encima de una base en la 0041: las anotaciones sin cuenta se conservan, se ven y se resuelven; nada genérico las toca", async () => {
  const base = await startDatabase("0041");
  const pool = createPool(base.appUrl, 4);
  const admin = await base.admin();
  try {
    const ana: Actor = { userId: randomUUID() };
    const ws = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
    const casa = (await runAction(pool, registro, ana, "casa.crear_casa", { espacio: ws, motivo: "preparo la prueba" })) as { area: string };
    const area = casa.area;

    // la colección de anotaciones como la dejó la otra aplicación: sin dueño de módulo y con campos obligatorios propios
    const esquema = { campos: { nombre: { tipo: "texto", etiqueta: "Nombre", requerido: true }, parte: { tipo: "numero", etiqueta: "Parte", requerido: true } }, orden: ["nombre", "parte"] };
    const coleccion = async (areaId: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) select workspace_id, id, 'miembros', 'Miembros', $2::jsonb from areas where id = $1 returning id", [areaId, JSON.stringify(esquema)])).rows[0].id as string;
    const miembros = await coleccion(area);
    const fila = async (col: string, areaId: string, d: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, id, $2, $3::jsonb, $4 from areas where id = $1 returning id", [areaId, col, JSON.stringify(d), ana.userId])).rows[0].id as string;
    const marta = await fila(miembros, area, { nombre: "Marta", parte: 1 });
    const luis = await fila(miembros, area, { nombre: "Luis", parte: 1 });
    // un área de Casa sin convertir y otra de otro módulo conservan su colección tal cual
    const sinConvertir = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Vieja') returning id", [ws])).rows[0].id as string;
    const viejas = await coleccion(sinConvertir);
    const otra = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'generica', 'Otra') returning id", [ws])).rows[0].id as string;
    const deOtra = await coleccion(otra);
    const antes = (await admin.query("select id, data, version, archived from records order by id")).rows;

    assert.ok((await base.migrar()).some((n) => n.startsWith("0042")));
    assert.deepEqual(await base.migrar(), []);

    assert.deepEqual((await admin.query("select id, data, version, archived from records order by id")).rows, antes, "ningún registro cambia");
    const c = (await admin.query("select owner_module, module_writes_only, schema from collections where id = $1", [miembros])).rows[0];
    assert.equal(c.owner_module, "casa");
    assert.equal(c.module_writes_only, true);
    assert.equal(c.schema.campos.persona.oculto, true);
    assert.deepEqual(c.schema.orden, ["nombre", "parte", "persona"]);
    assert.ok(Object.values(c.schema.campos).every((f: any) => !f.requerido));
    for (const id of [viejas, deOtra]) assert.equal((await admin.query("select owner_module from collections where id = $1", [id])).rows[0].owner_module, null);

    // el área sigue sirviendo: una sola persona con acceso y dos anotaciones sin cuenta, dichas claro
    const r = (await runAction(pool, registro, ana, "casa.resumen_casa", { area, hoy: HOY })) as any;
    assert.deepEqual(r.personas.map((p: any) => [p.nombre, p.estado]), [["Ana", "acceso"]]);
    assert.equal(r.anotaciones_sin_cuenta, 2);
    assert.ok(r.para_empezar.some((p: string) => /casa todavía es de una persona/.test(p)));
    assert.deepEqual((await runAction(pool, registro, ana, "casa.validar_casa", { area })) as any, { errores: [], avisos: [] });
    await runAction(pool, registro, ana, "casa.registrar_gasto", { area, concepto: "Luz", monto: "100.00", fecha: HOY, motivo: "prueba" });

    // nadie crea ni cambia anotaciones por la vía genérica
    const llave = await withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id as string;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [k, area, ws]);
      return { userId: ana.userId, keyId: k };
    });
    for (const quien of [ana, llave]) {
      await assert.rejects(withActor(pool, quien, (tx) => applyChange(tx, { collectionId: miembros, change: { kind: "create", data: { nombre: "Falsa", parte: 1 } }, reason: "x" })), (e) => e instanceof DomainError && e.code === "sin_permiso");
      await assert.rejects(withActor(pool, quien, (tx) => applyChange(tx, { collectionId: miembros, recordId: marta, change: { kind: "update", patch: { persona: ana.userId }, version: 1 }, reason: "x" })), (e) => e instanceof DomainError && e.code === "sin_permiso");
    }

    // una se empareja con su cuenta y la otra se archiva; ambas se pueden deshacer
    const unida = (await runAction(pool, registro, ana, "casa.resolver_anotacion_miembro", { area, anotacion: "Marta", version: 1, decision: "emparejar", persona: "Ana", motivo: "es ella" })) as any;
    const archivada = (await runAction(pool, registro, ana, "casa.resolver_anotacion_miembro", { area, anotacion: luis, version: 1, decision: "archivar", motivo: "no vive aquí" })) as any;
    assert.equal(((await runAction(pool, registro, ana, "casa.resumen_casa", { area, hoy: HOY, campos: ["anotaciones_sin_cuenta"] })) as any).anotaciones_sin_cuenta, 0);
    await runAction(pool, registro, ana, "casa.deshacer_resolucion_miembro", { area, lote: archivada.lote, motivo: "me equivoqué" });
    await runAction(pool, registro, ana, "casa.deshacer_resolucion_miembro", { area, lote: unida.lote, motivo: "me equivoqué" });
    assert.deepEqual((await admin.query("select id, data, version > 1 as tocado, archived from records where collection_id = $1 order by id", [miembros])).rows.map((x) => [x.data, x.archived]), antes.filter((x: any) => x.data.nombre).map((x: any) => [x.data, false]));
    assert.equal(((await runAction(pool, registro, ana, "casa.resumen_casa", { area, hoy: HOY, campos: ["anotaciones_sin_cuenta"] })) as any).anotaciones_sin_cuenta, 2);
  } finally {
    await admin.end();
    await pool.end();
    await base.stop();
  }
});
