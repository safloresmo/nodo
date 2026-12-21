import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones as accionesNucleo } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesTrabajo } from "@nodo/trabajo";

// El fondo de ahorro de nómina de punta a punta, con las dos áreas de la misma persona (Trabajo y Finanzas), cifras inventadas y
// fechas fijas: el fondo cuenta en lo que tienes y en el patrimonio, no en lo disponible, nunca dos veces, y al cobrarlo el dinero
// sube la cuenta del banco y el fondo queda en cero.

const registry = createRegistry([...accionesNucleo, ...accionesFinanzas, ...accionesTrabajo]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let fin = "";
let trab = "";
const col: Record<string, string> = {};
const MOTIVO = "prueba";

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registry, actor, id, entrada) as Promise<any>;
const enFin = (id: string, e: object = {}) => correr(ana, `finanzas.${id}`, { area: fin, ...e });
const enTrab = (id: string, e: object = {}) => correr(ana, `trabajo.${id}`, { area: trab, ...e });
const resumen = async (hoy: string, actor: Actor = ana) => (await correr(actor, "finanzas.resumen", { area: fin, hoy })) as any;
const cuenta = (r: any, nombre: string) => r.cuentas.find((c: any) => c.nombre === nombre);
const recibo = (desde: string, hasta: string, pago: string) => ({
  periodo_desde: desde,
  periodo_hasta: hasta,
  fecha_pago: pago,
  percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "2000.00" }],
  deducciones: [{ tipo: "002", concepto: "ISR", importe: "100.00" }, { tipo: "004", concepto: "Fondo de ahorro 10%", importe: "200.00", grupo: "ahorro" }],
  motivo: MOTIVO,
});

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws);
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: MOTIVO });
  fin = f.area;
  Object.assign(col, f.colecciones);
  trab = (await correr(ana, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo: MOTIVO })).area;
  const persona = (datos: object) => correr(ana, "nucleo.crear_registro", { coleccion: col.cuentas, datos, motivo: MOTIVO, unidad: "centavos" });
  await persona({ nombre: "BBVA", clase: "corriente", moneda: "MXN" });
  await persona({ nombre: "Fondo de ahorro", clase: "inversion", moneda: "MXN" });
  await enFin("registrar_movimiento", { cuenta: "BBVA", monto: "10000.00", concepto: "Saldo de antes", clase: "ingreso", fecha: "2026-11-01", motivo: MOTIVO });
  await enTrab("definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2026-11-01", motivo: MOTIVO });
  await enTrab("definir_fondo_de_ahorro", { porcentaje_trabajador: 10, empresa_iguala: true, base: "sueldo", entrega_mes: 12, entrega_dia: 15, motivo: MOTIVO });
  // tres recibos semanales; el depósito de cada uno (el neto, ya sin el 10 % del fondo) es un ingreso normal en el banco
  for (const [a, b, p] of [["2026-11-16", "2026-11-22", "2026-11-27"], ["2026-11-23", "2026-11-29", "2026-12-04"], ["2026-11-30", "2026-12-06", "2026-12-11"]] as const) {
    await enTrab("registrar_recibo", recibo(a, b, p));
    await enFin("registrar_movimiento", { cuenta: "BBVA", monto: "1700.00", concepto: `Nómina ${p}`, clase: "ingreso", fecha: p, motivo: MOTIVO });
  }
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("sin ligar, el fondo no cuenta en Finanzas: la cuenta del fondo vale lo que tiene (nada)", async () => {
  const r = await resumen("2026-12-12");
  assert.equal(cuenta(r, "Fondo de ahorro").valor, "0.00");
  assert.equal(r.por_moneda.MXN.disponible, "15100.00");
  assert.equal(r.por_moneda.MXN.tienes, "15100.00");
});

test("ligado, suma en lo que tienes y en inversiones, y no en lo disponible; a cada fecha lleva lo de sus recibos", async () => {
  const l = await enTrab("ligar_fondo", { finanzas: fin, cuenta: "Fondo de ahorro", motivo: MOTIVO });
  assert.deepEqual(l.avisos, []);
  const r = await resumen("2026-12-12");
  assert.equal(cuenta(r, "Fondo de ahorro").valor, "1200.00");
  assert.equal(cuenta(r, "Fondo de ahorro").saldo, "0.00");
  assert.deepEqual([r.por_moneda.MXN.disponible, r.por_moneda.MXN.inversiones, r.por_moneda.MXN.tienes, r.por_moneda.MXN.neto], ["15100.00", "1200.00", "16300.00", "16300.00"]);
  // el patrimonio sigue las fechas de los recibos: con dos recibos pagados, 800.00; antes del primero, nada
  assert.equal(cuenta(await resumen("2026-12-05"), "Fondo de ahorro").valor, "800.00");
  assert.equal(cuenta(await resumen("2026-11-20"), "Fondo de ahorro").valor, "0.00");
  // «Tienes» del tablero y «Libre después de deudas»: el fondo suma en lo primero y no en lo segundo
  const patrimonio = (await withActor(pool, ana, (tx) => tx.query("select id from dashboards where area_id = $1 and name = 'Finanzas'", [fin]))).rows[0].id;
  const v = await correr(ana, "finanzas.ver_tablero_finanzas", { tablero: patrimonio });
  const bloque = (id: string) => v.datos[id];
  assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  assert.deepEqual(bloque("desglose").cifras.map((c: any) => c.valor), [1630000, 0, 1510000]);
  // en «Inversiones» aparece como una inversión más, con lo aportado igual a lo que vale
  const inv = (await withActor(pool, ana, (tx) => tx.query("select id from dashboards where area_id = $1 and name = 'Inversiones'", [fin]))).rows[0].id;
  const vi = await correr(ana, "finanzas.ver_tablero_finanzas", { tablero: inv });
  assert.deepEqual(Object.entries(vi.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  assert.equal(vi.datos["inv-valor"].valor, 120000);
  assert.equal(vi.datos["crec-valor"].valor, 120000);
});

test("una llave que solo ve Finanzas no ve el fondo ni falla: la cuenta se queda con lo suyo", async () => {
  const llave = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'solo finanzas', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, fin, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
  const r = await resumen("2026-12-12", llave);
  assert.equal(cuenta(r, "Fondo de ahorro").valor, "0.00");
  assert.equal(r.por_moneda.MXN.tienes, "15100.00");
});

test("la entrega: el dinero real sube el banco, el fondo queda en cero y el patrimonio cambia solo por la diferencia con lo estimado", async () => {
  const antes = await resumen("2026-12-14");
  const e = await enTrab("registrar_entrega_de_fondo", { fecha: "2026-12-15", monto: "1250.00", finanzas: fin, cuenta: "BBVA", motivo: MOTIVO });
  assert.deepEqual([e.saldo_a_la_fecha, e.diferencia, e.ligada], ["1200.00", "50.00", false]);
  // la receta se ejecuta tal cual la devuelve la entrega
  const hecho = await correr(ana, e.para_finanzas.accion, { ...e.para_finanzas.entrada, motivo: MOTIVO });
  assert.equal(hecho.repetido, false);
  const ligada = await enTrab("registrar_entrega_de_fondo", { fecha: "2026-12-15", monto: "1250.00", finanzas: fin, cuenta: "BBVA", motivo: MOTIVO });
  assert.deepEqual([ligada.ligada, ligada.ingreso_finanzas, ligada.repetido], [true, hecho.movimiento, false]);
  // antes de la entrega: 16300 de patrimonio; después, 16350 (el banco sube 1250 y el fondo baja 1200)
  const despues = await resumen("2026-12-20");
  assert.deepEqual([antes.por_moneda.MXN.neto, antes.por_moneda.MXN.disponible, cuenta(antes, "Fondo de ahorro").valor], ["16300.00", "15100.00", "1200.00"]);
  assert.deepEqual([despues.por_moneda.MXN.neto, despues.por_moneda.MXN.disponible, despues.por_moneda.MXN.inversiones, cuenta(despues, "Fondo de ahorro").valor], ["16350.00", "16350.00", "0.00", "0.00"]);
  // repetir la receta no duplica el ingreso
  assert.equal((await correr(ana, e.para_finanzas.accion, { ...e.para_finanzas.entrada, motivo: MOTIVO })).repetido, true);
  assert.equal((await resumen("2026-12-20")).por_moneda.MXN.neto, "16350.00");
  // un recibo de después empieza el fondo de nuevo
  await enTrab("registrar_recibo", recibo("2026-12-07", "2026-12-13", "2026-12-18"));
  assert.equal(cuenta(await resumen("2026-12-20"), "Fondo de ahorro").valor, "400.00");
  // corregir un recibo corrige el fondo sin copiar nada
  const r = await enTrab("fondo_de_ahorro", { ahora: "2026-12-20T18:00:00Z" });
  assert.equal(r.empleos[0].saldo.total, "400.00");
  assert.deepEqual(r.empleos[0].finanzas, { cuenta: (await resumen("2026-12-20")).cuentas.find((c: any) => c.nombre === "Fondo de ahorro").cuenta, nombre: "Fondo de ahorro", visible: true, en_patrimonio: true });
});

test("quitar el enlace saca el fondo del patrimonio sin tocar la cuenta", async () => {
  await enTrab("ligar_fondo", { finanzas: fin, quitar: true, motivo: MOTIVO });
  assert.equal(cuenta(await resumen("2026-12-20"), "Fondo de ahorro").valor, "0.00");
  assert.equal((await resumen("2026-12-20")).por_moneda.MXN.neto, "16350.00");
});
