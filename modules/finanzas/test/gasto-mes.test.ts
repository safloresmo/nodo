import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { avisosFinanzas } from "../src/avisos.ts";

// «Gasto del mes»: el resumen del área y el aviso de Hoy cuentan lo mismo, del día 1 a hoy; lo de fecha futura aún no cuenta.
// Fechas de 2098 para que no dependan del día en que corra la prueba.

const registro = createRegistry(acciones);
const HOY = "2098-06-15";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const f = (nombre: string) => `finanzas.${nombre}`;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el resumen y el aviso de Hoy dan la misma cifra del mes y no cuentan lo de fecha futura", async () => {
  const { area, colecciones } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.cuentas, change: { kind: "create", data: { nombre: "Nómina", clase: "corriente", moneda: "MXN" } }, reason: "preparo la prueba", unit: "centavos" }));
  const cuenta = "Nómina";
  await correr(ana, f("saldo_inicial"), { area, cuenta, saldo: "50000.00", fecha: "2098-05-01", motivo: "arranque" });
  await correr(ana, f("registrar_movimiento"), { area, cuenta, concepto: "Súper de hoy", monto: "400.00", fecha: HOY, motivo: "preparo la prueba" });
  await correr(ana, f("registrar_movimiento"), { area, cuenta, concepto: "Viaje futuro", monto: "900.00", fecha: "2098-06-25", motivo: "preparo la prueba" });
  await correr(ana, f("registrar_movimiento"), { area, cuenta, concepto: "Mes pasado", monto: "300.00", fecha: "2098-05-10", motivo: "preparo la prueba" });
  await correr(ana, f("registrar_movimiento"), { area, cuenta, concepto: "Pago de hoy", monto: "1000.00", clase: "ingreso", fecha: HOY, motivo: "preparo la prueba" });
  await correr(ana, f("registrar_movimiento"), { area, cuenta, concepto: "Pago futuro", monto: "5000.00", clase: "ingreso", fecha: "2098-06-30", motivo: "preparo la prueba" });

  const resumen = await correr(ana, f("resumen"), { area, campos: ["por_moneda"], hoy: HOY });
  assert.equal(Number(resumen.por_moneda.MXN.ingreso_mes), 1000, "el ingreso de fecha futura aún no cuenta");
  assert.equal(Number(resumen.por_moneda.MXN.gasto_mes), 400, "solo cuenta lo de hoy, no lo de la fecha futura");

  const avisos = await withActor(pool, ana, (tx) => avisosFinanzas.hoy({ tx, userId: ana.userId, area, hoy: HOY, completo: true, escribe: false }));
  const gasto = avisos.find((p) => p.clave === `finanzas:gasto_mes:${area}`);
  assert.equal(gasto?.texto, "Llevas $400.00 gastados este mes");
});
