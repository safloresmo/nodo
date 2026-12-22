import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "@nodo/db/testing";

// Lo que hay hasta la 0056: la 0057 solo añade las reglas de Auto, sin tocar un registro ni un área que ya existe, y no admite
// repetirse.

test("0057 encima de una base en la 0056: no toca lo que había y deja las reglas de Auto listas", async () => {
  const base = await startDatabase("0056");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Libre') returning id", [ws])).rows[0].id as string;
    const libre = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, JSON.stringify({ campos: { auto: { tipo: "texto" } }, orden: ["auto"] })])).rows[0].id as string;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"auto\":\"no es un auto\"}', $4)", [ws, area, libre, user]);

    assert.ok((await base.migrar()).some((n) => n.startsWith("0057")));
    assert.deepEqual(await base.migrar(), []);
    assert.deepEqual((await admin.query("select data, version from records where collection_id = $1", [libre])).rows, [{ data: { auto: "no es un auto" }, version: 1 }]);
    assert.deepEqual((await admin.query("select proname from pg_proc where proname in ('check_auto_record', 'check_auto_tree') order by proname")).rows.map((r) => r.proname), ["check_auto_record", "check_auto_tree"]);

    const areaAuto = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'auto', 'Auto') returning id", [ws])).rows[0].id as string;
    const col = async (clave: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'auto') returning id", [ws, areaAuto, clave, JSON.stringify({ campos: { auto: { tipo: "texto" } }, orden: ["auto"] })])).rows[0].id as string;
    const [autos, cargas, placas, servicios] = [await col("autos"), await col("cargas"), await col("placas"), await col("servicios")];
    const inserta = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, areaAuto, coleccion, JSON.stringify(data), user])).rows[0].id as string;

    const auto = await inserta(autos, { nombre: "Norvia", motor: "Gasolina", moneda: "MXN" });
    await assert.rejects(inserta(autos, { nombre: " norvia ", motor: "Gasolina", moneda: "MXN" }), /ya hay un auto con ese nombre/);
    await assert.rejects(inserta(autos, { nombre: "Otro", motor: "Vapor", moneda: "MXN" }), /el motor «Vapor» no existe/);
    await assert.rejects(inserta(autos, { nombre: "Otro", motor: "Gasolina", moneda: "EUR" }), /moneda/);
    await assert.rejects(inserta(autos, { nombre: "Otro", motor: "Gasolina", moneda: "MXN", tarifa_luz: 3.5 }), /entero de centavos/);

    const carga = (extra: object) => inserta(cargas, { auto, fecha: "2026-12-01", energia: "Gasolina", cantidad: 10, costo: 24000, moneda: "MXN", ...extra });
    await carga({});
    await assert.rejects(carga({ costo: 240.5 }), /entero de centavos/);
    await assert.rejects(carga({ moneda: "USD" }), /moneda del auto \(MXN\)/);
    await assert.rejects(carga({ energia: "Diésel" }), /diésel solo va/);
    await assert.rejects(carga({ energia: "Carga en casa" }), /solo va en un eléctrico o en un enchufable/);
    await assert.rejects(carga({ km_bateria: 20 }), /solo son de un híbrido enchufable/);
    await assert.rejects(carga({ cantidad: 0 }), /mayor que cero/);
    await assert.rejects(inserta(cargas, { auto: randomUUID(), fecha: "2026-12-01", energia: "Gasolina", cantidad: 10, moneda: "MXN" }), /no existe o está archivado/);

    await inserta(placas, { auto, numero: "ABC-123" });
    await assert.rejects(inserta(placas, { auto, numero: "XYZ-789" }), /ya tiene placa/);
    await assert.rejects(inserta(servicios, { auto, que: "Aceite" }), /cada cuántos km o cada cuántos meses/);
    await inserta(servicios, { auto, que: "Aceite", cada_km: 10000 });

    // un auto no se archiva con lo suyo vivo, y sí con todo en una sola operación
    await assert.rejects(admin.query("update records set archived = true where id = $1", [auto]), /se archiva con todo lo suyo/);
    await admin.query("begin");
    await admin.query("update records set archived = true where area_id = $1 and (id = $2 or data ->> 'auto' = $2::text)", [areaAuto, auto]);
    await admin.query("commit");
    // la moneda de un auto con gastos no cambia
    const otro = await inserta(autos, { nombre: "Lumea", motor: "Eléctrico", moneda: "MXN" });
    await inserta(cargas, { auto: otro, fecha: "2026-12-01", energia: "Carga pública", cantidad: 10, costo: 5000, moneda: "MXN" });
    await assert.rejects(admin.query("update records set data = data || '{\"moneda\":\"USD\"}' where id = $1", [otro]), /moneda no cambia/);
  } finally {
    await admin.end();
    await base.stop();
  }
});
