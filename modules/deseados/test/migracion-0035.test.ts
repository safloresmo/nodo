import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { startDatabase } from "@nodo/db/testing";
import { colecciones } from "../src/esquema.ts";
import { tablerosDeseados } from "../src/tableros.ts";

// Lo que hay en producción (hasta la 0034): la 0035 añade la foto y la galería a las áreas de Deseados que ya son del módulo,
// con el mismo texto que usan las áreas nuevas, sin tocar un solo registro y sin repetir lo que ya está.

test("0035 encima de una base en la 0034: el campo foto y el tablero Galería llegan a un área de Deseados sin tocar sus datos", async () => {
  const base = await startDatabase("0034");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = async (nombre: string, archivada = false) => (await admin.query("insert into areas (workspace_id, module, name, archived) values ($1, 'deseados', $2, $3) returning id", [ws, nombre, archivada])).rows[0].id as string;
    const campos = { cosa: { tipo: "texto", etiqueta: "Qué quiero" }, enlace: { tipo: "enlace", etiqueta: "Enlace" } };
    const coleccion = async (a: string, schema: object) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'deseados', 'Deseados', $3, 'deseados') returning id", [ws, a, JSON.stringify(schema)])).rows[0].id as string;
    const [normal, conFoto, conGaleria, archivada, sinOrden] = [await area("Normal"), await area("Con foto"), await area("Con galería"), await area("Archivada", true), await area("Sin orden")];
    const col = await coleccion(normal, { campos, orden: ["cosa", "enlace"] });
    const colConFoto = await coleccion(conFoto, { campos: { ...campos, foto: { tipo: "imagen", etiqueta: "Mi foto" } }, orden: ["foto", "cosa", "enlace"] });
    const colConGaleria = await coleccion(conGaleria, { campos, orden: ["cosa", "enlace"] });
    await coleccion(archivada, { campos, orden: ["cosa", "enlace"] });
    const colSinOrden = await coleccion(sinOrden, { campos });
    await admin.query("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Mis fotos', $3)", [ws, conGaleria, JSON.stringify({ bloques: [{ id: "galeria", tipo: "galeria", ancho: 6, opciones: { coleccion: colConGaleria, campo_imagen: "foto", campo_titulo: "cosa", campos: [], limite: 5 } }] })]);
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"cosa\":\"Audífonos\",\"enlace\":\"https://tienda.example/a\"}', $4)", [ws, normal, col, user]);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0035")));

    const esquema = async (c: string) => (await admin.query("select schema, version from collections where id = $1", [c])).rows[0];
    const a = await esquema(col);
    // (la 0055 corre después y añade «objetivo» al final y sube otra versión)
    assert.deepEqual(a.schema.orden, ["cosa", "enlace", "foto", "objetivo"]);
    assert.deepEqual(a.schema.campos.foto, { tipo: "imagen", etiqueta: "Foto" });
    assert.equal(a.version, 4, "la 0035, la 0055 y el nombre nuevo de la 0080");
    // el mismo campo que traen las áreas nuevas
    assert.deepEqual(a.schema.campos.foto, colecciones.deseados!.campos.foto);
    // una que ya tenía foto no cambia (ni su nombre, ni su lugar, ni su versión)
    const b = await esquema(colConFoto);
    assert.deepEqual([b.schema.campos.foto.etiqueta, b.schema.orden, b.version], ["Mi foto", ["foto", "cosa", "enlace", "objetivo"], 3]);
    // sin orden guardado se arma uno con los campos que había
    assert.deepEqual((await esquema(colSinOrden)).schema.orden, ["cosa", "enlace", "foto", "objetivo"]);

    const tableros = async (a: string) => (await admin.query("select name, definition from dashboards where area_id = $1 order by name", [a])).rows;
    // el tablero es el mismo que crea el módulo en un área nueva
    const esperado = tablerosDeseados({ deseados: col, precios: randomUUID(), presupuestos: randomUUID() }).find((t) => t.nombre === "Galería")!;
    const [galeria] = await tableros(normal);
    assert.equal(galeria.name, "Galería");
    assert.deepEqual(galeria.definition, validateDashboard(esperado.definicion));
    // quien ya tiene una galería, no recibe otra; un área archivada, tampoco
    assert.deepEqual((await tableros(conGaleria)).map((t) => t.name), ["Mis fotos"]);
    assert.deepEqual((await tableros(archivada)).map((t) => t.name), []);
    assert.deepEqual((await tableros(sinOrden)).map((t) => t.name), ["Galería"]);
    assert.equal((await tableros(conFoto)).length, 1);
    // los registros siguen como estaban
    const r = (await admin.query("select data, version from records where collection_id = $1", [col])).rows;
    assert.deepEqual(r, [{ data: { cosa: "Audífonos", enlace: "https://tienda.example/a" }, version: 1 }]);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
