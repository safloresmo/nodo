import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// Lo que hay hasta la 0082: la 0084 solo añade las reglas de Estudio, sin tocar un registro ni un área que ya existe, y no admite repetirse.

test("0084 encima de una base en la 0082: no toca lo que había, y deja las reglas de Estudio listas", async () => {
  const base = await startDatabase("0082");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'estudio', 'Estudio') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string, dueno: string | null) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, $5) returning id", [ws, area, clave, JSON.stringify({ campos: { libro: { tipo: "texto" } }, orden: ["libro"] }), dueno])).rows[0].id as string;
    const inserta = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, coleccion, JSON.stringify(data), user])).rows[0].id as string;
    // lo de la plantilla genérica: sin dueño y con datos que las reglas de Estudio no aceptarían
    const materias = await col("materias", null);
    const vieja = await inserta(materias, { materia: "Cálculo", avance: 400 });

    assert.ok((await base.migrar()).some((n) => n.startsWith("0084")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select data, version from records where id = $1", [vieja])).rows, [{ data: { materia: "Cálculo", avance: 400 }, version: 1 }]);
    assert.deepEqual((await admin.query("select proname from pg_proc where proname in ('check_estudio_record', 'check_estudio_tree', 'estudio_adopt', 'estudio_release_area') order by proname")).rows.map((r) => r.proname), ["check_estudio_record", "check_estudio_tree", "estudio_adopt", "estudio_release_area"]);

    await admin.query("update collections set owner_module = 'estudio' where id = $1", [materias]);
    const [libros, lecturas, lecciones] = [await col("libros", "estudio"), await col("lecturas", "estudio"), await col("lecciones", "estudio")];
    await assert.rejects(inserta(libros, { titulo: "Sin páginas" }), /sus páginas/);
    await assert.rejects(inserta(libros, { titulo: "Pasado", paginas: 100, leidas: 101 }), /no pasa de las páginas/);
    await assert.rejects(inserta(libros, { titulo: "Raro", paginas: 100, estado: "Perdido" }), /no existe/);
    await assert.rejects(inserta(libros, { titulo: "Raro", paginas: 100, calificacion: 6 }), /de 1 a 5/);
    const dune = await inserta(libros, { titulo: "Dune", autor: "Frank Herbert", paginas: 600, leidas: 10, estado: "Leyendo" });
    await assert.rejects(inserta(libros, { titulo: " dune ", autor: "frank herbert", paginas: 700 }), /ya hay un libro/);
    await inserta(libros, { titulo: "Dune", autor: "Otro", paginas: 700 });
    await assert.rejects(inserta(lecturas, { libro: randomUUID(), fecha: "2026-12-01", paginas: 5 }), /no existe o está archivado/);
    await assert.rejects(inserta(lecturas, { libro: dune, fecha: "2026-12-01", paginas: 0 }), /entero de 1 a 20000/);
    await inserta(lecturas, { libro: dune, fecha: "2026-12-01", paginas: 5 });
    await inserta(lecciones, { materia: vieja, titulo: "Límites" });
    // un libro no se archiva con lecturas vivas, una materia tampoco con lecciones
    await assert.rejects(admin.query("update records set archived = true where id = $1", [dune]), /lecturas o frases vivas/);
    await assert.rejects(admin.query("update records set archived = true where id = $1", [vieja]), /lecciones vivas/);
  } finally {
    await admin.end();
    await base.stop();
  }
});
