import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { startDatabase } from "./base.ts";

// Lo que hay en producción (hasta la 0035): la 0036 solo añade el disparador del fondo de ahorro y no toca un registro. Después, con SQL
// directo (ninguna acción de por medio), las reglas del fondo valen para cualquier vía de escritura.

test("0036 encima de una base en la 0035: añade el disparador del fondo y conserva los datos", async () => {
  const base = await startDatabase("0035");
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'trabajo', 'Trabajo') returning id", [ws])).rows[0].id;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'empleos', 'Empleos', '{\"campos\":{}}', 'trabajo') returning id", [ws, area])).rows[0].id;
    await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"nombre\":\"Oficina\",\"moneda\":\"MXN\"}', $4)", [ws, area, col, user]);
    assert.equal((await admin.query("select 1 from pg_trigger where tgname = 'records_4_work_fund'")).rowCount, 0);
    assert.ok((await base.migrar()).some((n) => n.startsWith("0036")));
    assert.equal((await admin.query("select 1 from pg_trigger where tgname = 'records_4_work_fund'")).rowCount, 1);
    assert.equal((await admin.query("select count(*)::int as n from records")).rows[0].n, 1);
    assert.deepEqual(await base.migrar(), []);
  } finally {
    await admin.end();
    await base.stop();
  }
});

test("las reglas del fondo valen por SQL directo: porcentajes, vigencias, fecha de entrega, entregas repetidas y cuenta ligada", async () => {
  const base = await startDatabase();
  const admin = await base.admin();
  try {
    const user = randomUUID();
    const ws = (await admin.query("select app.register_user($1, 'ana', 'Ana') as ws", [user])).rows[0].ws;
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'trabajo', 'Trabajo') returning id", [ws])).rows[0].id;
    const otra = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'trabajo', 'Trabajo 2') returning id", [ws])).rows[0].id;
    const col = async (a: string, key: string) => (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, '{\"campos\":{}}', 'trabajo') returning id", [ws, a, key])).rows[0].id as string;
    const [empleos, fondos, entregas] = [await col(area, "empleos"), await col(area, "fondos_de_ahorro"), await col(area, "entregas_de_fondo")];
    const empleosOtra = await col(otra, "empleos");
    const crear = async (a: string, coleccion: string, data: object) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, a, coleccion, JSON.stringify(data), user])).rows[0].id as string;
    const actualizar = (id: string, data: object) => admin.query("update records set data = $2 where id = $1", [id, JSON.stringify(data)]);
    const rechaza = async (f: () => Promise<unknown>, re: RegExp) => {
      await assert.rejects(f, (e: any) => e.code === "NI001" && re.test(e.message), String(re));
    };
    const empleo = await crear(area, empleos, { nombre: "Oficina", moneda: "MXN" });
    const config = (extra: object = {}) => ({ empleo, desde: "2026-01-01", porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, moneda: "MXN", ...extra });

    const f1 = await crear(area, fondos, config({ hasta: "2026-12-31" }));
    await crear(area, fondos, config({ desde: "2027-01-01", hasta: "2029-12-31", porcentaje_trabajador: 13 }));
    await rechaza(() => crear(area, fondos, config({ desde: "2026-06-01" })), /ya hay una configuración/);
    await rechaza(() => crear(area, fondos, config({ desde: "2025-01-01", hasta: "2026-02-01" })), /ya hay una configuración/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", porcentaje_trabajador: 101 })), /0 a 100/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", porcentaje_trabajador: -1 })), /0 a 100/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", empresa_iguala: true, porcentaje_empresa: 5 })), /no las dos cosas/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", entrega_mes: 2, entrega_dia: 30 })), /no tiene día 30/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", entrega_mes: 13 })), /1 a 12/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", entrega_mes: null, entrega_dia: 3 })), /necesita su mes/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", tope_anual: 10.5 })), /entero de centavos/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", hasta: "2029-01-01" })), /terminar antes/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", moneda: "USD" })), /moneda del fondo/);
    await rechaza(() => crear(area, fondos, config({ desde: "2030-01-01", empleo: randomUUID() })), /empleo que no existe/);
    // una configuración de febrero 29 es válida (año bisiesto) y cerrar la anterior deja sitio a la nueva
    await crear(area, fondos, config({ desde: "2030-01-01", hasta: "2030-12-31", entrega_mes: 2, entrega_dia: 29, empresa_iguala: false, porcentaje_empresa: 6.5, tope_anual: 500000 }));
    await actualizar(f1, config({ hasta: "2026-06-30" }));
    await crear(area, fondos, config({ desde: "2026-07-01", hasta: "2026-12-31", porcentaje_trabajador: 12 }));

    const entrega = (extra: object = {}) => ({ empleo, fecha: "2026-12-15", monto: 120000, moneda: "MXN", ...extra });
    const e1 = await crear(area, entregas, entrega());
    await rechaza(() => crear(area, entregas, entrega()), /ya está registrada/);
    await rechaza(() => crear(area, entregas, entrega({ fecha: "2027-12-15", monto: 0 })), /entero de centavos/);
    await rechaza(() => crear(area, entregas, entrega({ fecha: "2027-12-15", monto: 1000.5 })), /entero de centavos/);
    await rechaza(() => crear(area, entregas, entrega({ fecha: "2027-12-15", ingreso_finanzas: "no" })), /id de un movimiento/);
    await rechaza(() => crear(area, entregas, entrega({ fecha: "2027-12-15", moneda: "USD" })), /moneda del fondo/);
    const mov = randomUUID();
    await actualizar(e1, entrega({ ingreso_finanzas: mov }));
    await rechaza(() => crear(area, entregas, entrega({ fecha: "2027-12-15", ingreso_finanzas: mov })), /ya está registrada/);

    // una cuenta de Finanzas es el fondo de un solo empleo, aunque sea de otra área
    const cuenta = randomUUID();
    await actualizar(empleo, { nombre: "Oficina", moneda: "MXN", fondo_cuenta: cuenta });
    const otroEmpleo = await crear(area, empleos, { nombre: "Otro", moneda: "MXN" });
    await rechaza(() => actualizar(otroEmpleo, { nombre: "Otro", moneda: "MXN", fondo_cuenta: cuenta }), /ya es el fondo de otro empleo/);
    await rechaza(() => crear(otra, empleosOtra, { nombre: "De la otra área", moneda: "MXN", fondo_cuenta: cuenta }), /ya es el fondo de otro empleo/);
    await rechaza(() => actualizar(otroEmpleo, { nombre: "Otro", moneda: "MXN", fondo_cuenta: "no" }), /id de una cuenta/);
    await actualizar(otroEmpleo, { nombre: "Otro", moneda: "MXN", fondo_cuenta: randomUUID() });
  } finally {
    await admin.end();
    await base.stop();
  }
});
