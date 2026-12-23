import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";
import { colecciones } from "../src/esquema.ts";

// La 0055 añade el precio objetivo a las áreas de Deseados que ya son del módulo, igual que en las nuevas, sin tocar registros.

test("0055 encima de una base en la 0054: el campo objetivo llega una sola vez y sin tocar datos", async () => {
  const base = await startDatabase("0054");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = async (modulo: string, nombre: string) => (await admin.query("insert into areas (workspace_id, module, name) values ($1, $2, $3) returning id", [ws, modulo, nombre])).rows[0].id as string;
    const campos = { cosa: { tipo: "texto", etiqueta: "Qué quiero" } };
    const coleccion = async (a: string, modulo: string, schema: object) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'deseados', 'Deseados', $3, $4) returning id", [ws, a, JSON.stringify(schema), modulo])).rows[0].id as string;
    const [vieja, conCampo, sinOrden, ajena] = [await area("deseados", "Vieja"), await area("deseados", "Con campo"), await area("deseados", "Sin orden"), await area("proyectos", "Ajena")];
    const col = await coleccion(vieja, "deseados", { campos, orden: ["cosa"] });
    const colConCampo = await coleccion(conCampo, "deseados", { campos: { ...campos, objetivo: { tipo: "dinero", etiqueta: "Mi meta", moneda_en: "moneda" } }, orden: ["objetivo", "cosa"] });
    const colSinOrden = await coleccion(sinOrden, "deseados", { campos });
    const colAjena = await coleccion(ajena, "proyectos", { campos, orden: ["cosa"] });
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"cosa\":\"Audífonos\"}', $4)", [ws, vieja, col, user]);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0055")));

    const esquema = async (c: string) => (await admin.query("select schema, version from collections where id = $1", [c])).rows[0];
    const a = await esquema(col);
    assert.deepEqual(a.schema.orden, ["cosa", "objetivo"]);
    assert.deepEqual(a.schema.campos.objetivo, colecciones.deseados!.campos.objetivo);
    assert.equal(a.version, 3, "la 0055 y el nombre nuevo de la 0080");
    // quien ya lo tenía, no cambia
    const b = await esquema(colConCampo);
    assert.deepEqual([b.schema.campos.objetivo.etiqueta, b.schema.orden, b.version], ["Mi meta", ["objetivo", "cosa"], 2]);
    assert.deepEqual((await esquema(colSinOrden)).schema.orden, ["cosa", "objetivo"]);
    // otro módulo, intacto
    const c = await esquema(colAjena);
    assert.deepEqual([c.schema, c.version], [{ campos, orden: ["cosa"] }, 1]);
    // los registros siguen como estaban
    const r = (await admin.query("select data, version from records where collection_id = $1", [col])).rows;
    assert.deepEqual(r, [{ data: { cosa: "Audífonos" }, version: 1 }]);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
