import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// Lo que hay hasta la 0090: la 0091 solo añade las reglas de Ver y jugar, sin tocar un registro ni un área que ya existe.

test("0091 encima de una base en la 0090: no toca lo que había y deja las reglas de Ver y jugar listas", async () => {
  const base = await startDatabase("0090");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Libre') returning id", [ws])).rows[0].id as string;
    const libre = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, JSON.stringify({ campos: { titulo: { tipo: "texto" } }, orden: ["titulo"] })])).rows[0].id as string;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"titulo\":\"no es un título\"}', $4)", [ws, area, libre, user]);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0091")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select data, version from records where collection_id = $1", [libre])).rows, [{ data: { titulo: "no es un título" }, version: 1 }]);

    const areaV = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'ver', 'Ver') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'ver') returning id", [ws, areaV, clave, JSON.stringify({ campos: { titulo: { tipo: "texto" } }, orden: ["titulo"] })])).rows[0].id as string;
    const [titulos, ratos] = [await col("titulos"), await col("ratos")];
    const inserta = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, areaV, coleccion, JSON.stringify(data), user])).rows[0].id as string;
    const dark = await inserta(titulos, { nombre: "Dark", tipo: "Serie", estado: "Viendo" });
    await assert.rejects(inserta(titulos, { nombre: " dark ", tipo: "Serie", estado: "Viendo" }), /ya hay un título con ese nombre/);
    await assert.rejects(inserta(titulos, { nombre: "Otro", tipo: "Libro", estado: "Viendo" }), /el tipo «Libro» no existe/);
    await assert.rejects(inserta(titulos, { nombre: "Otro", tipo: "Serie", estado: "Olvidado" }), /el estado «Olvidado» no existe/);
    await assert.rejects(inserta(ratos, { titulo: dark, fecha: "2026-12-01", minutos: 0 }), /de 1 a 1440/);
    await assert.rejects(inserta(ratos, { titulo: randomUUID(), fecha: "2026-12-01", minutos: 45 }), /no existe o está archivado/);
    await inserta(ratos, { titulo: dark, fecha: "2026-12-01", minutos: 45 });
    await assert.rejects(admin.query("update records set archived = true where id = $1", [dark]), /aún tiene ratos vivos/);
  } finally {
    await admin.end();
    await base.stop();
  }
});
