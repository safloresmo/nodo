import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Encima de la 0067: un área de Impuestos que ya existía recibe los campos y la clase nueva sin perder un registro, y la base
// impone las reglas anuales (una por ejercicio y clave, con fecha o monto).

test("0068 encima de una base en la 0067: reglas anuales y campos de la declaración", async () => {
  const base = await startDatabase("0067");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const otro = (await admin.query("select app.register_user($1, 'beto', 'Beto') as ws", [randomUUID()])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'impuestos', 'Impuestos') returning id", [ws])).rows[0].id;
    const campos = (extra: object) => JSON.stringify({ campos: { ejercicio: { tipo: "entero" }, clase: { tipo: "texto", opciones: ["uma", "tarifa"] }, ...extra }, orden: ["ejercicio", "clase"] });
    const col = async (key: string, schema: string, a = area, w = ws) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'impuestos') returning id", [w, a, key, schema])).rows[0].id;
    const parametros = await col("parametros", campos({}));
    const declaraciones = await col("declaraciones", JSON.stringify({ campos: { ejercicio: { tipo: "entero" } }, orden: ["ejercicio"] }));
    const crear = async (c: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, c, JSON.stringify(data), user])).rows[0].id;
    await crear(parametros, { ejercicio: 2098, clase: "uma", monto: 100000 });
    await assert.rejects(() => crear(parametros, { ejercicio: 2098, clase: "regla_anual", regla: "devolucion_automatica", fecha: "2099-07-31" }), (e: any) => e.code === "NI001");

    assert.ok((await base.migrar()).some((n) => n.startsWith("0068")));
    const esq = (await admin.query("select key, schema from collections where owner_module = 'impuestos' order by key")).rows;
    const p = esq.find((r) => r.key === "parametros").schema;
    assert.ok(p.campos.regla && p.campos.fecha && p.campos.sobre && p.orden.includes("fecha"));
    assert.ok(p.campos.clase.opciones.includes("regla_anual"));
    assert.ok(esq.find((r) => r.key === "declaraciones").schema.campos.nodo_saldo);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, 1);

    await crear(parametros, { ejercicio: 2098, clase: "regla_anual", regla: "devolucion_automatica", fecha: "2099-07-31" });
    await crear(parametros, { ejercicio: 2098, clase: "regla_anual", regla: "correccion_de_recibos", fecha: "2099-02-28" });
    await crear(parametros, { ejercicio: 2098, clase: "regla_anual", regla: "limite_para_declarar", monto: 40000000 });
    await assert.rejects(() => crear(parametros, { ejercicio: 2098, clase: "regla_anual", regla: "devolucion_automatica", fecha: "2099-08-01" }), (e: any) => e.code === "NI001" && /ya hay un parámetro igual/.test(e.message));
    await assert.rejects(() => crear(parametros, { ejercicio: 2098, clase: "regla_anual", regla: "limite_para_efirma" }), (e: any) => e.code === "NI001");
    // sobre qué se mide un porcentaje: solo con porcentaje y con uno de tres valores
    await crear(parametros, { ejercicio: 2098, clase: "tope_global", porcentaje: 7, sobre: "acumulable_anterior" });
    await assert.rejects(() => crear(parametros, { ejercicio: 2097, clase: "tope_global", porcentaje: 7, sobre: "de_otro_modo" }), (e: any) => e.code === "NI001" && /sobre qué se mide/.test(e.message));
    await assert.rejects(() => crear(parametros, { ejercicio: 2097, clase: "tope_global", monto: 100000, sobre: "total" }), (e: any) => e.code === "NI001");
    await crear(parametros, { ejercicio: 2097, clase: "regla_anual", regla: "devolucion_automatica", fecha: "2098-07-31" });
    await crear(declaraciones, { ejercicio: 2098, saldo: -2111900, nodo_saldo: -2111900, estado: "presentada" });
    await assert.rejects(() => crear(declaraciones, { ejercicio: 2098, saldo: 10.5 }), (e: any) => e.code === "NI001");

    // otra persona no ve nada de esta área
    const ajena = await (async () => {
      const { default: pg } = await import("pg");
      const c = new pg.Client({ connectionString: base.appUrl });
      await c.connect();
      await c.query("select set_config('app.user_id', $1, false)", [(await admin.query("select user_id from memberships where workspace_id = $1 limit 1", [otro])).rows[0].user_id]);
      const n = (await c.query("select count(*)::int as n from records")).rows[0].n;
      await c.end();
      return n;
    })();
    assert.equal(ajena, 0);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});
