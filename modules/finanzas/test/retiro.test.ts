import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import type { Datos } from "../src/leer.ts";
import { lecturaDeRetiro, topeDe } from "../src/retiro.ts";

// Cuentas de retiro: base real, cifras inventadas y calculadas a mano.
// Ninguna cifra legal: los topes y la UMA de aquí son de prueba y se fijan como datos.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let llaves = 0;
const f = (n: string) => `finanzas.${n}`;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));

async function areaNueva() {
  const { area, colecciones, tablero } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  const crear = (clave: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones[clave], change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
  const cuenta = async (nombre: string, clase: string, extra: object = {}) => (await crear("cuentas", { nombre, clase, moneda: "MXN", ...extra })).recordId as string;
  const lee = async (clave: string) => (await withActor(pool, ana, (tx) => tx.query("select id, version, data from records where collection_id = $1 and not archived order by created_at", [colecciones[clave]]))).rows as { id: string; version: number; data: any }[];
  const llave = (nivel: string): Promise<Actor> =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${++llaves}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  const saldo = async (nombre: string) => (await correr(ana, f("resumen"), { area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === nombre).saldo as string;
  const retiro = (extra: object = {}) => correr(ana, f("retiro"), { area, hoy: "2026-12-14", ...extra });
  return { area: area as string, colecciones: colecciones as Record<string, string>, tablero: tablero as string, crear, cuenta, lee, llave, saldo, retiro };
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

const vacio = (parte: Partial<Datos>): Datos => ({ area: "a", colecciones: {}, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte });
const reg = <T>(id: string, d: T) => ({ id, version: 1, d });

test("el tope es el menor de los límites definidos; sin lo que falta, no se calcula ni se inventa", () => {
  const regla = (d: object) => reg("t", { regimen: "R", desde_ejercicio: 2024, porcentaje: null, monto: null, umas: null, fundamento: null, fuente: null, nota: null, ...d });
  const uma = reg("u", { ejercicio: 2026, valor_anual: 4_000_000, fuente: null, nota: null });
  // 10 % de 60,000.00 = 6,000.00; 5 UMA de 40,000.00 = 200,000.00; monto fijo 9,000.00
  const d = vacio({ topes_de_retiro: [regla({ porcentaje: 10, umas: 5, monto: 900_000 })] as never, umas: [uma] as never });
  const t = topeDe(d, "R", 2026, "2026-12-14", 6_000_000);
  assert.deepEqual([t.tope, t.porcentaje?.importe, t.umas?.importe, t.monto], [600_000, 600_000, 20_000_000, 900_000]);
  // sin la UMA del ejercicio: no hay tope, y dice qué falta
  const sinUma = topeDe(d, "R", 2027, "2027-01-02", 6_000_000);
  assert.equal(sinUma.tope, null);
  assert.match(sinUma.falta.join(" "), /UMA de 2027/);
  // sin ingresos «ganado»: tampoco
  assert.equal(topeDe(d, "R", 2026, "2026-12-14").tope, null);
  // una regla de un ejercicio posterior no rige antes de su ejercicio; sin ninguna, nada
  assert.match(topeDe(d, "R", 2023, "2023-12-31", 1).falta[0]!, /un tope para este régimen/);
  // la regla más reciente que no pasa del ejercicio manda
  const dos = vacio({ topes_de_retiro: [regla({ monto: 100 }), reg("t2", { regimen: "R", desde_ejercicio: 2026, monto: 200, porcentaje: null, umas: null })] as never });
  assert.equal(topeDe(dos, "R", 2025, "2025-12-31").tope, 100);
  assert.equal(topeDe(dos, "R", 2026, "2026-12-14").tope, 200);
});

test("el rendimiento es valor menos aportado, con lo de terceros dentro de lo aportado y el anualizado simple", () => {
  const cuenta = reg("c", { nombre: "Afore", clase: "retiro", moneda: "MXN", banco: null, retiro_tipo: "afore" });
  const d = vacio({
    cuentas: [cuenta] as never,
    movimientos: [reg("m1", { cuenta: "c", fecha: "2025-12-14", importe: 1_000_000, moneda: "MXN", clase: "saldo_inicial" })] as never,
    aportaciones_retiro: [reg("a1", { cuenta: "c", fecha: "2025-12-14", monto: 1_000_000, moneda: "MXN", origen: "patronal", ejercicio: 2025, deducible: false, sale_de: null, operacion: null })] as never,
    valuaciones: [reg("v", { cuenta: "c", fecha: "2026-12-14", valor: 2_200_000, moneda: "MXN" })] as never,
  });
  const l = lecturaDeRetiro(d, "2026-12-14");
  const c = l.cuentas[0]!;
  // aportado 10,000 propios + 10,000 de terceros; vale 22,000: gana 2,000 (10 %) en un año exacto
  assert.deepEqual([c.aportado.propio, c.aportado.terceros, c.aportado.todo, c.rendimiento, c.rendimiento_pct, c.rendimiento_anualizado_pct], [1_000_000, 1_000_000, 2_000_000, 200_000, 10, 10]);
  // sin valor: no hay rendimiento y avisa
  const sin = lecturaDeRetiro({ ...d, valuaciones: [] }, "2026-12-14");
  assert.equal(sin.cuentas[0]!.rendimiento, null);
  assert.match(sin.avisos[0]!, /no tiene un valor anotado/);
  // muy pronto para anualizar: sin porcentaje anualizado, con rendimiento
  const pronto = lecturaDeRetiro(vacio({ ...d, valuaciones: [reg("v", { cuenta: "c", fecha: "2025-12-20", valor: 2_100_000, moneda: "MXN" })] as never }), "2026-12-14");
  assert.equal(pronto.cuentas[0]!.rendimiento_anualizado_pct, null);
});

test("(a) una cuenta existente se marca como Afore; lo de terceros sube lo aportado y no su saldo, ni el ingreso, ni nada se infla", async () => {
  const a = await areaNueva();
  await a.cuenta("Afore", "inversion");
  const nomina = await a.cuenta("Nómina", "corriente");
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "1000.00", fecha: "2026-01-02", motivo: "arranque" });

  const m = await correr(ana, f("definir_retiro"), { area: a.area, cuenta: "Afore", tipo: "afore", institucion: "Afore Ejemplo", retiro_desde: "2045-01-01", motivo: "es mi Afore" });
  assert.deepEqual([m.creada, m.clase_anterior, m.tipo, m.institucion, m.retiro_desde], [false, "inversion", "afore", "Afore Ejemplo", "2045-01-01"]);
  const fila = (await a.lee("cuentas")).find((c) => c.data.nombre === "Afore")!;
  assert.deepEqual([fila.data.clase, fila.data.retiro_tipo, fila.data.banco], ["retiro", "afore", "Afore Ejemplo"]);
  await assert.rejects(correr(ana, f("definir_retiro"), { area: a.area, cuenta: "Nómina", tipo: "ppr", motivo: "no" }), falla("invalido", /crear/));
  await assert.rejects(correr(ana, f("definir_retiro"), { area: a.area, cuenta: "Afore", tipo: "afore", institucion: "Afore Ejemplo", motivo: "igual" }), falla("invalido", /no cambia nada/));

  const aporta = (origen: string, monto: string, fecha: string, extra: object = {}) => correr(ana, f("aportar_a_retiro"), { area: a.area, cuenta: "Afore", origen, monto, fecha, motivo: "estado de cuenta", ...extra });
  const pat = await aporta("patronal", "1500.00", "2026-03-01");
  await aporta("gobierno", "200.00", "2026-03-01");
  await aporta("obligatoria", "300.00", "2026-03-01");
  assert.deepEqual([pat.movimientos, pat.operacion, pat.aportado], [[], null, "1500.00"]);
  await assert.rejects(aporta("patronal", "10.00", "2026-03-02", { de: "Nómina" }), falla("invalido", /no sale de ninguna cuenta/));
  await assert.rejects(aporta("propia", "10.00", "2026-03-02"), falla("invalido", /manda «de»/));
  // la misma huella no duplica
  const h1 = await aporta("patronal", "50.00", "2026-04-01", { huella: "estado|abr" });
  const h2 = await aporta("patronal", "50.00", "2026-04-01", { huella: "estado|abr" });
  assert.deepEqual([h1.repetido, h2.repetido], [false, true]);

  // saldos derivados: nada se movió, ningún ingreso se registró
  assert.equal(await a.saldo("Afore"), "0.00");
  assert.equal(await a.saldo("Nómina"), "1000.00");
  assert.equal((await a.lee("movimientos")).filter((x) => x.data.clase === "ingreso").length, 0);
  const resumen = await correr(ana, f("resumen"), { area: a.area, hoy: "2026-12-14", campos: ["por_moneda"] });
  assert.equal(resumen.por_moneda.MXN.ingreso_mes, "0.00");

  // sin valor anotado el patrimonio cuenta lo aportado, de terceros incluido, y sigue sin tocar el saldo derivado
  assert.equal((await correr(ana, f("resumen"), { area: a.area, hoy: "2026-12-14", campos: ["por_moneda"] })).por_moneda.MXN.inversiones, "2050.00");
  // el valor lo dice el estado de cuenta: 2,500.00; un desglose por subcuenta no lo sustituye aunque sea más reciente
  await correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Afore", valor: "2500.00", fecha: "2026-12-01", motivo: "estado de cuenta" });
  await correr(ana, f("capturar_subcuenta"), { area: a.area, cuenta: "Afore", subcuenta: "vivienda", valor: "900.00", fecha: "2026-12-10", motivo: "desglose" });
  const sub = await correr(ana, f("capturar_subcuenta"), { area: a.area, cuenta: "Afore", subcuenta: "retiro", valor: "1600.00", fecha: "2026-12-10", motivo: "desglose" });
  assert.deepEqual(sub.desglose.map((d: any) => [d.subcuenta, d.valor]), [["retiro", "1600.00"], ["vivienda", "900.00"]]);
  const l = (await a.retiro()).cuentas[0];
  // aportado: 1,500 + 200 + 300 + 50 = 2,050; vale 2,500; gana 450.00 (21.95 %)
  assert.deepEqual([l.aportado.patronal, l.aportado.gobierno, l.aportado.obligatoria, l.aportado.propio, l.aportado.todo], ["1550.00", "200.00", "300.00", "0.00", "2050.00"]);
  assert.deepEqual([l.valor, l.valor_al, l.rendimiento, l.rendimiento_pct], ["2500.00", "2026-12-01", "450.00", 21.95]);
  assert.deepEqual(l.retiro_desde, { fecha: "2045-01-01", dias_faltan: 6593, ya_puedes: false });
  assert.equal(l.desglose.length, 2);
  const inv = (await correr(ana, f("inversiones"), { area: a.area, hoy: "2026-12-14" })).posiciones[0];
  assert.deepEqual([inv.valor, inv.aportado, inv.rendimiento], ["2500.00", "2050.00", "450.00"]);
  // el patrimonio usa el último valor
  assert.equal((await correr(ana, f("resumen"), { area: a.area, hoy: "2026-12-14", campos: ["por_moneda"] })).por_moneda.MXN.inversiones, "2500.00");

  // deshacer una de terceros por su lote
  const dez = await correr(ana, f("deshacer_operacion"), { lote: pat.lote, motivo: "mal capturada" });
  assert.equal(dez.deshechos, 1);
  assert.equal((await a.retiro()).cuentas[0].aportado.patronal, "50.00");
  assert.ok(nomina);
});

test("(b) un PPR nuevo y una aportación propia deducible: traspaso real, con su operación, que deshace «deshacer_operacion»", async () => {
  const a = await areaNueva();
  await a.cuenta("Nómina", "corriente");
  await correr(ana, f("saldo_inicial"), { area: a.area, cuenta: "Nómina", saldo: "50000.00", fecha: "2026-01-02", motivo: "arranque" });
  const ppr = await correr(ana, f("definir_retiro"), { area: a.area, cuenta: "PPR Uno", crear: true, tipo: "ppr", institucion: "Aseguradora Ejemplo", regimen: "art. 151", retiro_desde: "2041-01-01", motivo: "mi primer PPR" });
  assert.deepEqual([ppr.creada, ppr.regimen, ppr.regimen_creado], [true, "art. 151", true]);
  // otro PPR a la vez, con el mismo régimen: la lista no se duplica ni por mayúsculas
  const dos = await correr(ana, f("definir_retiro"), { area: a.area, cuenta: "PPR Dos", crear: true, tipo: "ppr", regimen: "Art. 151", motivo: "otro" });
  assert.equal(dos.regimen_creado, false);
  assert.equal((await a.lee("regimenes_de_retiro")).length, 1);
  await assert.rejects(correr(ana, f("definir_retiro"), { area: a.area, cuenta: "PPR Tres", crear: true, motivo: "sin tipo" }), falla("invalido", /tipo/));

  const aporta = (extra: object) => correr(ana, f("aportar_a_retiro"), { area: a.area, cuenta: "PPR Uno", de: "Nómina", deducible: true, ejercicio: 2026, motivo: "aporto", ...extra });
  const uno = await aporta({ monto: "4000.00", fecha: "2026-06-15" });
  assert.deepEqual([uno.origen, uno.deducible, uno.ejercicio, uno.movimientos.length, uno.aportado], ["propia", true, 2026, 2, "4000.00"]);
  assert.deepEqual([await a.saldo("Nómina"), await a.saldo("PPR Uno")], ["46000.00", "4000.00"]);
  assert.equal(uno.lote, uno.operacion);
  assert.equal((await a.lee("aportaciones_retiro"))[0]!.data.operacion, uno.operacion);

  // desde $5,000 la persona confirma, como en cualquier operación que saca dinero
  const grande = { monto: "5000.00", fecha: "2026-07-15" };
  const pide = await aporta(grande).catch((e) => e);
  assert.ok(pide instanceof DomainError && (pide.detail as any)?.confirmacion);
  assert.equal(await a.saldo("Nómina"), "46000.00");
  const dos2 = await aporta({ ...grande, confirmacion: (pide.detail as any).confirmacion });
  assert.equal(dos2.aportado, "9000.00");

  // lo deducible, sin tope definido: lo dice y no inventa
  let l = await a.retiro({ ejercicio: 2026 });
  assert.deepEqual([l.deducibles[0].nombre, l.deducibles[0].aportado, l.deducibles[0].tope.tope, l.deducibles[0].queda], ["art. 151", "9000.00", null, null]);
  assert.match(l.avisos.join(" "), /falta un tope para este régimen/);

  // las reglas como datos: tope y UMA de prueba (10 % de los ingresos y 5 UMA); con 60,000 de ingresos el tope es 6,000.00
  const t = await correr(ana, f("fijar_tope_de_retiro"), { area: a.area, regimen: "art. 151", desde_ejercicio: 2026, porcentaje: 10, umas: 5, fundamento: "ejemplo de prueba", motivo: "regla de prueba" });
  assert.deepEqual([t.porcentaje, t.umas, t.anterior, t.regimen_creado], [10, 5, null, false]);
  await assert.rejects(correr(ana, f("fijar_tope_de_retiro"), { area: a.area, regimen: "art. 151", desde_ejercicio: 2026, monto: "1.00", motivo: "otra vez" }), falla("invalido", /no se pisan/));
  l = await a.retiro({ ejercicio: 2026, ingresos: "60000.00" });
  assert.equal(l.deducibles[0].tope.tope, null);
  assert.match(l.deducibles[0].tope.falta.join(" "), /UMA de 2026/);
  await correr(ana, f("fijar_uma"), { area: a.area, ejercicio: 2026, valor_anual: "40000.00", fuente: "de prueba", motivo: "UMA de prueba" });
  await assert.rejects(correr(ana, f("fijar_uma"), { area: a.area, ejercicio: 2026, valor_anual: "41000.00", motivo: "otra" }), falla("invalido", /no se pisan/));
  l = await a.retiro({ ejercicio: 2026, ingresos: "60000.00" });
  const d = l.deducibles[0];
  assert.deepEqual([d.tope.tope, d.tope.porcentaje.importe, d.tope.umas.importe, d.queda, d.excedido], ["6000.00", "6000.00", "200000.00", "0.00", true]);
  l = await a.retiro({ ejercicio: 2026, ingresos: "100000.00" });
  assert.deepEqual([l.deducibles[0].tope.tope, l.deducibles[0].queda, l.deducibles[0].excedido], ["10000.00", "1000.00", false]);
  assert.equal(l.aviso.includes("no es asesoría fiscal"), true);

  // el ingreso «ganado» del ejercicio es la base sin que se mande
  const sueldo = await correr(ana, f("registrar_movimiento"), { area: a.area, cuenta: "Nómina", monto: "80000.00", concepto: "Sueldo", clase: "ingreso", fecha: "2026-05-01", motivo: "sueldo" });
  await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: sueldo.movimiento, version: sueldo.version, procedencia: "ganado", motivo: "es sueldo" });
  assert.equal((await a.retiro({ ejercicio: 2026 })).deducibles[0].tope.porcentaje.base, "80000.00");

  // deshacer la propia por su traspaso: el saldo de las dos cuentas y la aportación vuelven
  const antes = (await a.lee("aportaciones_retiro")).length;
  const des = await correr(ana, f("deshacer_operacion"), { movimiento: uno.movimientos[0].movimiento, motivo: "mal capturada" });
  assert.equal(des.deshechos, 3);
  assert.equal((await a.lee("aportaciones_retiro")).length, antes - 1);
  assert.deepEqual([await a.saldo("Nómina"), await a.saldo("PPR Uno")], ["125000.00", "5000.00"]);
});

test("la base impone lo mismo por cualquier vía: terceros sin origen, propia sin traspaso, topes y UMA sin pisarse", async () => {
  const a = await areaNueva();
  const afore = await a.cuenta("Afore", "retiro", { retiro_tipo: "afore" });
  const nomina = await a.cuenta("Nómina", "corriente");
  // por la puerta de escritura, sin pasar por ninguna acción de Finanzas
  const gen = async (coleccion: string, datos: object) => ({ registro: (await a.crear(coleccion, datos)).recordId as string });
  // los datos de retiro solo en una cuenta de retiro
  await assert.rejects(gen("cuentas", { nombre: "Corriente", clase: "corriente", moneda: "MXN", retiro_tipo: "ppr" }), falla("invalido", /clase «retiro»/));
  const base = { cuenta: afore, fecha: "2026-03-01", monto: 100000, moneda: "MXN", ejercicio: 2026 };
  // una propia necesita su traspaso real; una de terceros, ninguna cuenta ni operación
  await assert.rejects(gen("aportaciones_retiro", { ...base, origen: "propia", sale_de: nomina, operacion: randomUUID() }), falla("invalido", /traspaso vivo/));
  await assert.rejects(gen("aportaciones_retiro", { ...base, origen: "patronal", sale_de: nomina }), falla("invalido", /no sale de ninguna cuenta/));
  await assert.rejects(gen("aportaciones_retiro", { ...base, cuenta: nomina, origen: "patronal" }), falla("invalido", /clase «retiro»/));
  await gen("aportaciones_retiro", { ...base, origen: "gobierno" });
  // topes y UMA
  const r = (await gen("regimenes_de_retiro", { nombre: "Régimen de prueba" })).registro;
  await assert.rejects(gen("regimenes_de_retiro", { nombre: " régimen de PRUEBA " }), falla("invalido", /ya hay un régimen/));
  await assert.rejects(gen("topes_de_retiro", { regimen: r, desde_ejercicio: 2026 }), falla("invalido", /al menos un límite/));
  await assert.rejects(gen("topes_de_retiro", { regimen: r, desde_ejercicio: 2026, porcentaje: 0 }), falla("invalido", /más de 0/));
  await gen("topes_de_retiro", { regimen: r, desde_ejercicio: 2026, porcentaje: 7.5 });
  await assert.rejects(gen("topes_de_retiro", { regimen: r, desde_ejercicio: 2026, monto: 100 }), falla("invalido", /no se pisan/));
  await gen("umas", { ejercicio: 2026, valor_anual: 100000 });
  await assert.rejects(gen("umas", { ejercicio: 2026, valor_anual: 1 }), falla("invalido", /no se pisan/));
  // una cuenta con aportaciones no deja de ser de retiro
  const fila = (await a.lee("cuentas")).find((c) => c.id === afore)!;
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.colecciones.cuentas!, recordId: afore, change: { kind: "update", patch: { clase: "inversion", retiro_tipo: null }, version: fila.version }, reason: "no" })), falla("invalido", /no deja de ser de retiro/));
});

test("con una llave: aportar de terceros y definir la cuenta valen; fijar un tope o la UMA solo se propone y lo aprueba una persona", async () => {
  const a = await areaNueva();
  await a.cuenta("Afore", "retiro", { retiro_tipo: "afore" });
  const agente = await a.llave("write");
  const ok = await correr(agente, f("aportar_a_retiro"), { area: a.area, cuenta: "Afore", origen: "patronal", monto: "100.00", fecha: "2026-03-01", motivo: "estado de cuenta" });
  assert.equal(ok.repetido, false);
  const entrada = { area: a.area, regimen: "art. 151", desde_ejercicio: 2026, porcentaje: 10, fundamento: "ejemplo", motivo: "propongo" };
  const pedida = await correr(agente, f("fijar_tope_de_retiro"), entrada).catch((e) => e);
  assert.ok(pedida instanceof DomainError && (pedida.detail as any)?.solicitud);
  assert.equal((await a.lee("topes_de_retiro")).length, 0);
  assert.equal((await a.lee("regimenes_de_retiro")).length, 0);
  assert.equal(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, (pedida.detail as any).solicitud)), true);
  assert.equal((await correr(agente, f("fijar_tope_de_retiro"), entrada)).regimen, "art. 151");
  const uma = await correr(agente, f("fijar_uma"), { area: a.area, ejercicio: 2026, valor_anual: "1000.00", motivo: "propongo" }).catch((e) => e);
  assert.ok(uma instanceof DomainError && (uma.detail as any)?.solicitud);
  // con «prueba» no pide nada y no deja nada
  const ensayo = await correr(agente, f("fijar_uma"), { area: a.area, ejercicio: 2027, valor_anual: "1000.00", motivo: "ensayo", prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await a.lee("umas")).length, 0);
  // un lector no escribe
  const lector = await a.llave("read");
  await assert.rejects(correr(lector, f("aportar_a_retiro"), { area: a.area, cuenta: "Afore", origen: "patronal", monto: "1.00", motivo: "no" }), falla("sin_permiso"));
  assert.equal((await correr(lector, f("retiro"), { area: a.area })).cuentas.length, 1);
});

test("la sección de retiro del tablero «Inversiones» calcula sin cuentas y con ellas; actualizar_area añade el tablero sin pisar uno editado", async () => {
  const a = await areaNueva();
  const tableros = async (area: string) => (await withActor(pool, ana, (tx) => tx.query("select id, name, definition from dashboards where area_id = $1 order by name", [area]))).rows as { id: string; name: string; definition: any }[];
  const ver = async (id: string) => (await correr(ana, f("ver_tablero_finanzas"), { tablero: id, hoy: "2026-12-14" })).datos;
  const retiro = (await tableros(a.area)).find((t) => t.name === "Inversiones")!;
  assert.ok(retiro, "un área nueva trae el tablero Inversiones, con la sección de retiro");
  assert.ok(!(await tableros(a.area)).some((t) => t.name === "Retiro"));
  validateDashboard(retiro.definition);
  const vacio = await ver(retiro.id);
  assert.equal(vacio["retiro-valor"].estado, "ok");
  assert.equal(vacio["retiro-lista"].filas.length, 0);
  assert.equal(vacio["retiro-valor"].valor, 0);
  // la parte del retiro, sin nada anotado, no dice cero arriba
  assert.equal(vacio["crec-tira"].cifras[2].valor, null);

  await a.cuenta("Afore", "retiro", { retiro_tipo: "afore" });
  await correr(ana, f("aportar_a_retiro"), { area: a.area, cuenta: "Afore", origen: "patronal", monto: "100.00", fecha: "2026-03-01", motivo: "estado" });
  await correr(ana, f("capturar_valor"), { area: a.area, cuenta: "Afore", valor: "130.00", fecha: "2026-12-01", motivo: "estado" });
  const lleno = await ver(retiro.id);
  assert.equal(lleno["retiro-valor"].valor, 13000);
  assert.deepEqual(lleno["retiro-tira"].cifras.map((c: any) => c.valor), [10000, 3000]);
  assert.equal(lleno["retiro-lista"].filas.length, 1);
  assert.equal(lleno["crec-tira"].cifras[2].valor, 13000);
  assert.equal(lleno["crec-valor"].valor, 13000);
  assert.equal(lleno["crec-tira"].cifras[3].valor, 3000);

  // un área de antes (sin las colecciones, los campos ni el tablero) se actualiza; un tablero editado con el mismo nombre no se pisa
  const admin = await base.admin();
  try {
    const b = await areaNueva();
    await admin.query("delete from dashboards where area_id = $1 and name = 'Inversiones'", [b.area]);
    await admin.query("delete from collections where area_id = $1 and key in ('regimenes_de_retiro', 'aportaciones_retiro', 'topes_de_retiro', 'umas')", [b.area]);
    // quitar campos propios del módulo lo impide la base: se apaga ese disparador solo para armar el área «de antes»
    await admin.query("alter table collections disable trigger collections_owner");
    await admin.query(
      `update collections set schema = jsonb_set(schema #- '{campos,retiro_tipo}' #- '{campos,regimen}' #- '{campos,retiro_desde}', '{orden}',
         (select jsonb_agg(x) from jsonb_array_elements(schema -> 'orden') x where (x #>> '{}') not in ('retiro_tipo', 'regimen', 'retiro_desde'))) where area_id = $1 and key = 'cuentas'`,
      [b.area],
    );
    await admin.query("alter table collections enable trigger collections_owner");
    await assert.rejects(correr(ana, f("definir_retiro"), { area: b.area, cuenta: "X", crear: true, tipo: "ppr", motivo: "antes" }), falla("invalido", /actualizar_area/));
    const u = await correr(ana, f("actualizar_area"), { area: b.area, motivo: "al día" });
    assert.deepEqual(u.creadas.sort(), ["aportaciones_retiro", "regimenes_de_retiro", "topes_de_retiro", "umas"]);
    assert.deepEqual(u.campos_anadidos.cuentas.sort(), ["regimen", "retiro_desde", "retiro_tipo"]);
    assert.deepEqual(u.tableros_cambiados, ["Inversiones"]);
    assert.deepEqual((await correr(ana, f("actualizar_area"), { area: b.area, motivo: "otra vez" })).tableros_cambiados, []);
    assert.equal((await correr(ana, f("definir_retiro"), { area: b.area, cuenta: "PPR", crear: true, tipo: "ppr", regimen: "art. 151", motivo: "ya sí" })).creada, true);

    const c = await areaNueva();
    await admin.query("update dashboards set definition = '{\"bloques\":[]}'::jsonb where area_id = $1 and name = 'Inversiones'", [c.area]);
    await admin.query("delete from dashboards where area_id = $1 and name <> 'Inversiones'", [c.area]);
    const w = await correr(ana, f("actualizar_area"), { area: c.area, motivo: "al día" });
    assert.ok(w.tableros_cambiados.includes("Inversiones con rendimientos y retiro"));
    const lista = await tableros(c.area);
    assert.deepEqual(lista.find((t) => t.name === "Inversiones")!.definition, { bloques: [] });
    assert.ok(lista.find((t) => t.name === "Inversiones con rendimientos y retiro"));
  } finally {
    await admin.end();
  }
});
