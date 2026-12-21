import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Lo que hay en producción (hasta la 0032): la 0033 solo añade las reglas de nómina y no toca un solo registro. Después, con SQL
// directo (ninguna acción de por medio), las invariantes de un recibo valen para cualquier vía de escritura.

test("0033 encima de una base en la 0032: añade los disparadores de nómina y conserva los datos", async () => {
  const base = await startDatabase("0032");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'trabajo', 'Trabajo') returning id", [ws])).rows[0].id;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'empleos', 'Empleos', '{\"campos\":{}}', 'trabajo') returning id", [ws, area])).rows[0].id;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"nombre\":\"Restaurante\",\"moneda\":\"MXN\"}', $4)", [ws, area, col, user]);
    assert.equal((await admin.query("select 1 from pg_trigger where tgname in ('records_4_work_payslip', 'records_7_work_payslip_totals')")).rowCount, 0);
    assert.ok((await base.migrar()).some((n) => n.startsWith("0033")));
    assert.equal((await admin.query("select 1 from pg_trigger where tgname in ('records_4_work_payslip', 'records_7_work_payslip_totals')")).rowCount, 2);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, 1);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});

test("las invariantes del recibo valen por SQL directo: neto, totales de sus conceptos, repetidos, moneda y archivado", async () => {
  const base = await startDatabase();
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'trabajo', 'Trabajo') returning id", [ws])).rows[0].id;
    const col = async (key: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, '{\"campos\":{}}', 'trabajo') returning id", [ws, area, key])).rows[0].id as string;
    const [empleos, recibos, conceptos, tipos] = [await col("empleos"), await col("recibos"), await col("conceptos"), await col("tipos_de_concepto")];
    const crear = async (coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, coleccion, JSON.stringify(data), user])).rows[0].id as string;
    const empleo = await crear(empleos, { nombre: "Restaurante", moneda: "MXN" });
    const recibo = (extra: object = {}) => ({ empleo, periodo_desde: "2026-12-07", periodo_hasta: "2026-12-13", fecha_pago: "2026-12-18", total_percepciones: 250000, total_deducciones: 44000, total_otros_pagos: 0, neto: 206000, moneda: "MXN", tipo_nomina: "ordinaria", origen: "capturado", ...extra });
    const linea = (r: string, extra: object) => ({ recibo: r, clase: "percepcion", tipo: "001", concepto: "Sueldo", gravado: 250000, exento: 0, importe: 250000, moneda: "MXN", ...extra });
    const rechaza = async (f: () => Promise<unknown>, re: RegExp) => {
      await admin.query("rollback").catch(() => {});
      await assert.rejects(f, (e: any) => e.code === "NI001" && re.test(e.message), String(re));
      await admin.query("rollback").catch(() => {});
    };

    // el neto es percepciones más otros pagos menos deducciones
    await rechaza(() => crear(recibos, recibo({ neto: 206001 })), /el neto del recibo/);
    await rechaza(() => crear(recibos, recibo({ total_otros_pagos: 5000, neto: 206000 })), /el neto del recibo/);
    // dinero entero de centavos, no negativo y en la moneda del empleo
    await rechaza(() => crear(recibos, recibo({ total_percepciones: 2500.5, neto: 2056.5 })), /entero de centavos/);
    await rechaza(() => crear(recibos, recibo({ moneda: "USD" })), /moneda del recibo/);
    await rechaza(() => crear(recibos, recibo({ total_deducciones: 300000, neto: -50000 })), /entero de centavos/);
    await rechaza(() => crear(recibos, recibo({ periodo_hasta: "2026-12-01" })), /termina antes de empezar/);
    await rechaza(() => crear(recibos, recibo({ folio_fiscal: "ABC" })), /folio fiscal/);
    await rechaza(() => crear(recibos, recibo({ empleo: randomUUID() })), /empleo que no existe/);
    await rechaza(() => crear(recibos, recibo({ origen: "inventado" })), /capturado o importado/);

    // un recibo y sus conceptos se crean en una operación: al confirmar, los conceptos suman los totales
    await admin.query("begin");
    const r1 = await crear(recibos, recibo({ folio_fiscal: "00000000-0000-4000-8000-000000000001" }));
    await crear(conceptos, linea(r1, { gravado: 200000, importe: 250000, exento: 50000 }));
    await crear(conceptos, linea(r1, { clase: "deduccion", tipo: "002", concepto: "ISR", gravado: null, exento: null, importe: 44000 }));
    await admin.query("commit");

    // los conceptos que no suman, o que se quedan sin su recibo, hacen fallar la confirmación
    await rechaza(async () => {
      await admin.query("begin");
      const r = await crear(recibos, recibo({ periodo_desde: "2026-12-14", periodo_hasta: "2026-12-20" }));
      await crear(conceptos, linea(r, { gravado: 100000, exento: 0, importe: 100000 }));
      await admin.query("commit");
    }, /los conceptos del recibo suman/);
    await rechaza(async () => {
      await admin.query("begin");
      await crear(recibos, recibo({ periodo_desde: "2026-12-14", periodo_hasta: "2026-12-20" }));
      await admin.query("commit");
    }, /los conceptos del recibo suman 0/);
    await rechaza(async () => {
      await admin.query("begin");
      await crear(conceptos, linea(r1, { gravado: 1000, importe: 1000, exento: 0 }));
      await admin.query("commit");
    }, /los conceptos del recibo suman/);

    // una percepción es gravado más exento; lo gravado no va en una deducción; la moneda y el grupo se revisan
    await rechaza(() => crear(conceptos, linea(r1, { importe: 250001 })), /gravado más lo exento/);
    await rechaza(() => crear(conceptos, linea(r1, { gravado: null })), /gravado y cuánto exento/);
    await rechaza(() => crear(conceptos, linea(r1, { clase: "deduccion", importe: 1 })), /solo van en las percepciones/);
    await rechaza(() => crear(conceptos, linea(r1, { moneda: "USD" })), /moneda del concepto/);
    await rechaza(() => crear(conceptos, linea(r1, { grupo: "inventado" })), /grupo de un concepto/);
    await rechaza(() => crear(conceptos, linea(r1, { clase: "otra" })), /percepción, deducción u otro pago/);
    await rechaza(() => crear(conceptos, linea(randomUUID(), {})), /recibo que no existe/);

    // sin repetidos: el mismo folio, o el mismo empleo, periodo y tipo de nómina (la extraordinaria del mismo periodo sí cabe)
    await rechaza(() => crear(recibos, recibo({ periodo_desde: "2026-12-14", periodo_hasta: "2026-12-20", folio_fiscal: "00000000-0000-4000-8000-000000000001" })), /ya está registrado/);
    await rechaza(() => crear(recibos, recibo()), /ya está registrado/);

    // archivar un recibo exige archivar sus conceptos en la misma operación
    await rechaza(async () => {
      await admin.query("update records set archived = true where id = $1", [r1]);
    }, /conceptos vivos/);
    await admin.query("begin");
    await admin.query("update records set archived = true where data ->> 'recibo' = $1::text or id = $1::uuid", [r1]);
    await admin.query("commit");
    // y el mismo periodo vuelve a poder registrarse
    await admin.query("begin");
    const r2 = await crear(recibos, recibo());
    await crear(conceptos, linea(r2, { gravado: 250000, importe: 250000 }));
    await crear(conceptos, linea(r2, { clase: "deduccion", tipo: "002", concepto: "ISR", gravado: null, exento: null, importe: 44000 }));
    await admin.query("commit");

    // el catálogo: una clave por clase
    await crear(tipos, { clase: "percepcion", clave: "001", nombre: "Sueldo" });
    await rechaza(() => crear(tipos, { clase: "percepcion", clave: "001", nombre: "Otra vez" }), /ya hay un tipo/);
    await crear(tipos, { clase: "deduccion", clave: "001", nombre: "IMSS", grupo: "seguridad_social" });
    await rechaza(() => crear(tipos, { clase: "deduccion", clave: "002", nombre: "ISR", grupo: "inventado" }), /grupo de un tipo/);
  } finally {
    await admin.end();
    await base.stop();
  }
});
