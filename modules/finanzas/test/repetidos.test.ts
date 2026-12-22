import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Un depósito igual (cuenta, clase, importe y fecha) con otro concepto: la persona entra y se entera; el agente no, salvo que señale el id.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let llaves = 0;

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const f = (nombre: string) => `finanzas.${nombre}`;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));

async function areaNueva() {
  const { area, colecciones } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  const crear = (clave: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones[clave], change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
  await crear("cuentas", { nombre: "Nu", clase: "corriente", moneda: "MXN" });
  const llave = (nivel: string): Promise<Actor> =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${++llaves}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  const cuantos = async () => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from records where collection_id = $1 and not archived", [colecciones.movimientos]))).rows[0].n);
  const avisos = async () => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from records where collection_id = $1 and not archived", [colecciones.por_confirmar]))).rows[0].n);
  const depositar = (actor: Actor, extra: object = {}) => correr(actor, f("registrar_movimiento"), { area, cuenta: "Nu", monto: "250.00", concepto: "Abono Terminal (PAYTERM) a Cuenta Nu", clase: "ingreso", fecha: "2026-12-01", motivo: "deposito", ...extra });
  return { area: area as string, llave, cuantos, avisos, depositar, crear };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("persona: dos conceptos distintos entran, y el ensayo avisa el parecido sin guardar", async () => {
  const { cuantos, depositar } = await areaNueva();
  const uno = await depositar(ana);
  assert.equal(uno.posible_repetido, false);
  assert.equal(uno.parecido_a, null);
  const antes = await cuantos();
  const ensayo = await depositar(ana, { concepto: "Terminal abono", prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal(ensayo.posible_repetido, true);
  assert.equal(ensayo.parecido_a, uno.movimiento);
  assert.equal(await cuantos(), antes);
  const dos = await depositar(ana, { concepto: "Terminal abono" });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.movimiento);
  assert.equal(await cuantos(), antes + 1);
});

test("agente: un igual con otro concepto se rechaza y no queda registro", async () => {
  const { llave, cuantos, depositar } = await areaNueva();
  const uno = await depositar(ana);
  const agente = await llave("write");
  const antes = await cuantos();
  const error = await depositar(agente, { concepto: "Terminal abono" }).then(() => assert.fail("debió rechazarlo"), (e) => e as DomainError);
  assert.equal(error.code, "conflicto");
  assert.match(error.message, /«Abono Terminal \(PAYTERM\) a Cuenta Nu»/);
  assert.match(error.message, /aunque_parecido/);
  assert.deepEqual(error.detail, { probable_repetido: true, movimiento: uno.movimiento, concepto: "Abono Terminal (PAYTERM) a Cuenta Nu", fecha: "2026-12-01" });
  assert.equal(await cuantos(), antes);
  await assert.rejects(depositar(agente, { concepto: "Terminal abono", prueba: true }), falla("conflicto"));
  assert.equal(await cuantos(), antes);
});

test("agente: con aunque_parecido de ese id sí entra", async () => {
  const { llave, cuantos, depositar } = await areaNueva();
  const uno = await depositar(ana);
  const agente = await llave("write");
  const antes = await cuantos();
  const dos = await depositar(agente, { concepto: "Terminal abono", aunque_parecido: uno.movimiento });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.movimiento);
  assert.equal(await cuantos(), antes + 1);
});

test("agente: aunque_parecido de otro id se rechaza", async () => {
  const { llave, cuantos, depositar } = await areaNueva();
  await depositar(ana);
  const agente = await llave("write");
  const antes = await cuantos();
  await assert.rejects(depositar(agente, { concepto: "Terminal abono", aunque_parecido: randomUUID() }), falla("conflicto", /aunque_parecido/));
  assert.equal(await cuantos(), antes);
});

test("distinto importe, fecha o clase entra sin aviso", async () => {
  const { llave, depositar } = await areaNueva();
  await depositar(ana);
  const agente = await llave("write");
  for (const extra of [{ monto: "251.00" }, { fecha: "2026-12-02" }, { clase: "reembolso" }]) {
    const hecho = await depositar(agente, extra);
    assert.equal(hecho.posible_repetido, false, JSON.stringify(extra));
    assert.equal(hecho.parecido_a, null);
    assert.equal(hecho.repetido, false);
  }
});

test("la misma huella dos veces responde repetido y no es error", async () => {
  const { llave, cuantos, depositar } = await areaNueva();
  const agente = await llave("write");
  const antes = await cuantos();
  const uno = await depositar(agente, { huella: "clip-001" });
  assert.equal(uno.repetido, false);
  const dos = await depositar(agente, { huella: "clip-001" });
  assert.equal(dos.repetido, true);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.movimiento);
  assert.equal(await cuantos(), antes + 1);
});

// Un traspaso igual (sale de la misma cuenta, clase traspaso, importe negativo y fecha) con otro concepto.

async function traspasos() {
  const base = await areaNueva();
  await base.crear("cuentas", { nombre: "Efectivo", clase: "corriente", moneda: "MXN" });
  const traspasar = (actor: Actor, extra: object = {}) => correr(actor, f("registrar_traspaso"), { area: base.area, de: "Nu", a: "Efectivo", monto: "250.00", concepto: "A la reserva", fecha: "2026-12-01", motivo: "traspaso", ...extra });
  return { ...base, traspasar };
}

test("traspaso: el agente repite con otro concepto y no queda registro", async () => {
  const { llave, cuantos, traspasar } = await traspasos();
  const uno = await traspasar(ana);
  const agente = await llave("write");
  const antes = await cuantos();
  const error = await traspasar(agente, { concepto: "Reserva del mes" }).then(() => assert.fail("debió rechazarlo"), (e) => e as DomainError);
  assert.equal(error.code, "conflicto");
  assert.match(error.message, /«A la reserva»/);
  assert.match(error.message, /aunque_parecido/);
  assert.deepEqual(error.detail, { probable_repetido: true, movimiento: uno.movimientos[0].movimiento, concepto: "A la reserva", fecha: "2026-12-01" });
  assert.equal(await cuantos(), antes);
});

test("traspaso: el agente con aunque_parecido de ese id sí entra", async () => {
  const { llave, cuantos, traspasar } = await traspasos();
  const uno = await traspasar(ana);
  const agente = await llave("write");
  const antes = await cuantos();
  const dos = await traspasar(agente, { concepto: "Reserva del mes", aunque_parecido: uno.movimientos[0].movimiento });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.movimientos[0].movimiento);
  assert.equal(await cuantos(), antes + 2);
});

test("traspaso: la persona repite y entra con el aviso", async () => {
  const { cuantos, traspasar } = await traspasos();
  const uno = await traspasar(ana);
  assert.equal(uno.posible_repetido, false);
  assert.equal(uno.parecido_a, null);
  const antes = await cuantos();
  const dos = await traspasar(ana, { concepto: "Reserva del mes" });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.movimientos[0].movimiento);
  assert.equal(await cuantos(), antes + 2);
});

test("traspaso: otra fecha o importe entra sin aviso", async () => {
  const { llave, traspasar } = await traspasos();
  await traspasar(ana);
  const agente = await llave("write");
  for (const extra of [{ monto: "251.00" }, { fecha: "2026-12-02" }]) {
    const hecho = await traspasar(agente, extra);
    assert.equal(hecho.posible_repetido, false, JSON.stringify(extra));
    assert.equal(hecho.parecido_a, null);
    assert.equal(hecho.repetido, false);
  }
});

// Un aviso de pago igual (monto, fecha, moneda y terminación) con otro comercio.

async function pagos() {
  const base = await areaNueva();
  const avisar = (actor: Actor, extra: object = {}) => correr(actor, f("registrar_pago"), { area: base.area, comercio: "OXXO", monto: "45.00", fecha: "2026-12-01", motivo: "aviso", ...extra });
  return { ...base, avisar };
}

test("pago: el agente repite con otro comercio y no queda registro", async () => {
  const { llave, avisos, avisar } = await pagos();
  const uno = await avisar(ana);
  const agente = await llave("write");
  const antes = await avisos();
  const error = await avisar(agente, { comercio: "Oxxo sucursal" }).then(() => assert.fail("debió rechazarlo"), (e) => e as DomainError);
  assert.equal(error.code, "conflicto");
  assert.match(error.message, /«OXXO»/);
  assert.match(error.message, /aunque_parecido/);
  assert.deepEqual(error.detail, { probable_repetido: true, movimiento: uno.pago, concepto: "OXXO", fecha: "2026-12-01" });
  assert.equal(await avisos(), antes);
});

test("pago: el agente con aunque_parecido de ese id sí entra", async () => {
  const { llave, avisos, avisar } = await pagos();
  const uno = await avisar(ana);
  const agente = await llave("write");
  const antes = await avisos();
  const dos = await avisar(agente, { comercio: "Oxxo sucursal", aunque_parecido: uno.pago });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.pago);
  assert.equal(await avisos(), antes + 1);
});

test("pago: la persona repite y entra con el aviso", async () => {
  const { avisos, avisar } = await pagos();
  const uno = await avisar(ana);
  assert.equal(uno.posible_repetido, false);
  assert.equal(uno.parecido_a, null);
  const antes = await avisos();
  const dos = await avisar(ana, { comercio: "Oxxo sucursal" });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.pago);
  assert.equal(await avisos(), antes + 1);
});

test("pago: otra fecha o importe entra sin aviso", async () => {
  const { llave, avisar } = await pagos();
  await avisar(ana);
  const agente = await llave("write");
  const porMonto = await avisar(agente, { monto: "46.00" });
  assert.equal(porMonto.posible_repetido, false);
  assert.equal(porMonto.parecido_a, null);
  assert.equal(porMonto.repetido, false);
  // El reintento de 2 minutos no mira la fecha: con huella se salta y se ve que otra fecha no es parecido.
  const porFecha = await avisar(agente, { fecha: "2026-12-02", huella: "aviso-otra-fecha" });
  assert.equal(porFecha.posible_repetido, false);
  assert.equal(porFecha.parecido_a, null);
  assert.equal(porFecha.repetido, false);
});

// registrar_ingreso: el depósito de un ingreso recurrente junto a otro igual de su cuenta.

async function ingresos() {
  const base = await areaNueva();
  const cuenta = (await withActor(pool, ana, (tx) => tx.query("select id from records where data->>'nombre' = 'Nu' and collection_id = (select id from collections where area_id = $1 and key = 'cuentas')", [base.area]))).rows[0]?.id;
  const s = await base.crear("ingresos_recurrentes", { nombre: "Sueldo", clase: "sueldo", monto: 25_000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-01", cuenta, estado: "activo" });
  const cobrar = (actor: Actor, extra: object = {}) => correr(actor, f("registrar_ingreso"), { area: base.area, ingreso: s.recordId, version: s.record.version, fecha: "2026-12-01", motivo: "cobro", ...extra });
  return { ...base, cobrar };
}

test("ingreso: el agente con un igual de otro concepto se rechaza; con aunque_parecido o una persona entra", async () => {
  const { llave, cuantos, depositar, cobrar } = await ingresos();
  const uno = await depositar(ana);
  const agente = await llave("write");
  const antes = await cuantos();
  await assert.rejects(cobrar(agente), falla("conflicto", /aunque_parecido/));
  assert.equal(await cuantos(), antes);
  const dos = await cobrar(agente, { aunque_parecido: uno.movimiento });
  assert.equal(dos.posible_repetido, true);
  assert.equal(dos.parecido_a, uno.movimiento);
  assert.equal(await cuantos(), antes + 1);
});

test("ingreso: otro día no avisa", async () => {
  const { llave, depositar, cobrar } = await ingresos();
  await depositar(ana);
  const hecho = await cobrar(await llave("write"), { fecha: "2026-12-02" });
  assert.equal(hecho.posible_repetido, false);
  assert.equal(hecho.parecido_a, null);
});

// validar: duplicados ya guardados, solo se avisan.

test("validar avisa dos movimientos iguales de la misma cuenta, clase, importe y día, sin tocarlos", async () => {
  const { area, cuantos, depositar } = await areaNueva();
  await depositar(ana);
  await depositar(ana, { concepto: "Terminal abono" });
  const antes = await cuantos();
  const avisos = (await correr(ana, f("validar"), { area })).avisos.map((x: any) => x.mensaje).filter((m: string) => /posibles repetidos/.test(m));
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /Abono Terminal.*Terminal abono.*2026-12-01.*250\.00.*deshacer/);
  assert.equal(await cuantos(), antes);
});

test("validar no cuenta un traspaso ni dos gastos iguales de días distintos", async () => {
  const { area, depositar } = await traspasos();
  const traspasar = (extra: object = {}) => correr(ana, f("registrar_traspaso"), { area, de: "Nu", a: "Efectivo", monto: "250.00", concepto: "A la reserva", fecha: "2026-12-01", motivo: "traspaso", ...extra });
  await traspasar();
  for (const fecha of ["2026-12-01", "2026-12-02"]) await depositar(ana, { clase: "gasto", concepto: "Café", monto: "40.00", fecha });
  const avisos = (await correr(ana, f("validar"), { area })).avisos.filter((x: any) => /posibles repetidos/.test(x.mensaje));
  assert.deepEqual(avisos, []);
});

test("validar no marca depósitos de remitentes distintos, pero sí el mismo remitente con otro texto", async () => {
  const { area, depositar } = await areaNueva();
  for (const n of ["Ana Pérez", "Luis Gómez", "Marta Ruiz"]) await depositar(ana, { concepto: `Transferencia recibida · ${n} (STP 123)`, monto: "45.00" });
  const posibles = async () => (await correr(ana, f("validar"), { area })).avisos.filter((x: any) => /posibles repetidos/.test(x.mensaje));
  assert.deepEqual(await posibles(), []);
  await depositar(ana, { concepto: "Spei recibido de Ana Pérez", monto: "45.00" });
  const avisos = await posibles();
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].mensaje, /Ana Pérez \(STP 123\).*Ana Pérez/);
  assert.doesNotMatch(avisos[0].mensaje, /Luis|Marta/);
});

test("validar dice que el aviso de deuda que no baja es solo si se paga el mínimo", async () => {
  const { area, crear, depositar } = await areaNueva();
  await crear("cuentas", { nombre: "Visa", clase: "prestamo", moneda: "MXN", tasa: 60, pago_minimo: 1000, dia_pago: 10 });
  await depositar(ana, { cuenta: "Visa", clase: "gasto", concepto: "Compra", monto: "1000.00" });
  const m = (await correr(ana, f("validar"), { area })).avisos.map((x: any) => x.mensaje).find((t: string) => /Visa/.test(t));
  assert.match(m, /^Si solo pagas el mínimo de «Visa» \(.*\), no alcanza ni para el interés: la deuda nunca baja$/);
});

test("pago: dos compras iguales con la Cartera del iPhone son dos avisos, el segundo señalado", async () => {
  const { llave, avisos, avisar } = await pagos();
  await avisar(ana, { tarjeta: "Azul" });
  const antes = await avisos();
  const dos = await avisar(await llave("write"), { comercio: "Oxxo sucursal", tarjeta: "Azul" });
  assert.equal(dos.repetido, false);
  assert.equal(dos.posible_repetido, true);
  assert.equal(await avisos(), antes + 1);
});
