import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { conRendimientos, finanzasSinRendimientos } from "../src/tableros.ts";

// Condiciones de rendimiento, retención e interés real: base real, cifras inventadas y calculadas a mano
// Las fechas son de 2020 y 2098 para no depender del día en que corre la prueba;
// las lecturas pasan «hoy» explícito.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let llaves = 0;
const f = (n: string) => `finanzas.${n}`;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const TRAMOS = [{ hasta: "25000", tasa: 13 }, { hasta: "1000000", tasa: 7 }, { tasa: 4.5 }];

async function areaNueva() {
  const { area, colecciones, tablero } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  const crear = (clave: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones[clave], change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
  const cuenta = async (nombre: string, clase = "ahorro") => (await crear("cuentas", { nombre, clase, moneda: "MXN" })).recordId as string;
  const revolut = await cuenta("Revolut");
  const conTope = await cuenta("Tope");
  const azul = await cuenta("Azul", "credito");
  const mov = (c: string, fecha: string, monto: string) => correr(ana, f("saldo_inicial"), { area, cuenta: c, saldo: monto, fecha, motivo: "arranque" });
  const lee = async (clave: string) => (await withActor(pool, ana, (tx) => tx.query("select id, version, data from records where collection_id = $1 and not archived order by created_at", [colecciones[clave]]))).rows as { id: string; version: number; data: Record<string, any> }[];
  const llave = (nivel: string): Promise<Actor> =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${++llaves}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  const lectura = (hoy: string, cuenta?: string) => correr(ana, f("rendimientos"), { area, hoy, ...(cuenta ? { cuenta } : {}) });
  return { area: area as string, colecciones: colecciones as Record<string, string>, tablero: tablero as string, crear, revolut, conTope, azul, mov, lee, llave, lectura };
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

test("(a) 13 % hasta 25,000, 7 % hasta 1,000,000 y 4.5 % arriba, base 360, retención 0.90 %: define, lee el interés del día y no guarda nada estimado", async () => {
  const a = await areaNueva();
  await a.mov("Revolut", "2020-12-14", "20000.00");
  const antes = (await a.lee("movimientos")).length;
  const r = await correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-12-01", tramos: TRAMOS, base_dias: 360, retencion: 0.9, motivo: "términos del banco" });
  assert.deepEqual(r.tramos, [{ hasta: "25000.00", tasa: 13 }, { hasta: "1000000.00", tasa: 7 }, { hasta: null, tasa: 4.5 }]);
  assert.deepEqual([r.desde, r.base_dias, r.retiene, r.anterior, r.retencion], ["2020-12-01", 360, true, null, { tasa: 0.9, desde: "2020-12-01", regla_nueva: true }]);
  assert.equal((await a.lee("condiciones")).length, 1);
  assert.deepEqual((await a.lee("retenciones")).map((x) => [x.data.desde, x.data.tasa]), [["2020-12-01", 0.9]]);
  // E1: 20,000.00 un día: interés $7.22, retención $0.49
  const v = (await a.lectura("2020-12-14", "Revolut")).cuentas[0];
  assert.deepEqual([v.dia.bruto, v.dia.retencion, v.dia.neto], ["7.22", "0.49", "6.73"]);
  assert.deepEqual([v.tramo.tasa, v.tramo.queda], [13, "5000.00"]);
  assert.equal(v.estimado, true);
  assert.equal(v.tope, null);
  // nada estimado se vuelve movimiento ni cambia un saldo
  assert.equal((await a.lee("movimientos")).length, antes);
  const resumen = await correr(ana, f("resumen"), { area: a.area, campos: ["cuentas"], hoy: "2020-12-20" });
  assert.equal(resumen.cuentas.find((c: any) => c.nombre === "Revolut").saldo, "20000.00");
  // definir otra vez no se puede: se cambia añadiendo una condición
  await assert.rejects(correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", tramos: [{ tasa: 5 }], motivo: "otra vez" }), falla("invalido", /cambiar_condiciones/));
});

test("(b) 13 % con tope de aportación de 25,000: lo aportado, cuánto queda y que lo generado sigue rindiendo", async () => {
  const a = await areaNueva();
  await a.mov("Tope", "2020-12-01", "21000.00");
  const r = await correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Tope", desde: "2020-12-01", tramos: [{ tasa: 13 }], tope_aportacion: 25000, motivo: "ahorro con tope" });
  assert.deepEqual([r.retiene, r.tope_aportacion, r.retencion], [false, "25000.00", null]);
  let v = (await a.lectura("2020-12-10", "Tope")).cuentas[0];
  assert.deepEqual(v.tope, { tope: "25000.00", aportado: "21000.00", queda: "4000.00", excedido: false });
  assert.equal(v.dia.retencion, "0.00");
  // un traspaso más completa el tope; lo generado sigue rindiendo por encima
  await a.mov("Revolut", "2020-12-02", "10000.00");
  await correr(ana, f("registrar_traspaso"), { area: a.area, de: "Revolut", a: "Tope", monto: "4000.00", fecha: "2020-12-02", motivo: "aporte" });
  v = (await a.lectura("2020-12-20", "Tope")).cuentas[0];
  assert.deepEqual([v.tope.aportado, v.tope.queda, v.tope.excedido], ["25000.00", "0.00", false]);
  assert.ok(Number(v.saldo_que_rinde) > 25000);
  assert.ok(Number(v.mes.bruto) > 0);
  // sin retención en la cuenta no hay tasa neta menor que la nominal: 13 % × 365/360 = 13.18 %
  assert.equal(v.tasa_neta, 13.18);
});

test("cambiar_condiciones añade una condición con su fecha, hereda lo demás y recalcula el pasado sin tocar la anterior (E6)", async () => {
  const a = await areaNueva();
  await a.mov("Revolut", "2020-12-14", "20000.00");
  await correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-12-01", tramos: TRAMOS, retencion: 0.9, motivo: "alta" });
  const antes = await a.lee("condiciones");
  const r = await correr(ana, f("cambiar_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-12-16", tramos: [{ hasta: "25000", tasa: 11 }, { hasta: "1000000", tasa: 7 }, { tasa: 4.5 }], motivo: "el banco bajó el primer tramo" });
  assert.deepEqual([r.anterior!.desde, r.anterior!.tramos[0], r.base_dias, r.retiene, r.retencion], ["2020-12-01", { hasta: "25000.00", tasa: 13 }, 360, true, null]);
  assert.ok(Number(r.cambio_estimado.diferencia) < 0, "bajar la tasa baja lo estimado");
  assert.ok(r.avisos.some((x: string) => /recalcula/.test(x)));
  // la anterior no se tocó: dos condiciones vivas y la primera intacta
  const despues = await a.lee("condiciones");
  assert.equal(despues.length, 2);
  assert.deepEqual(despues[0]!.data, antes[0]!.data);
  assert.equal(despues[0]!.version, antes[0]!.version);
  // E6 a mano: del 16 al 19 el estimado baja $4.45; el 14 y el 15 siguen al 13 %
  const v = (await a.lectura("2020-12-19", "Revolut")).cuentas[0];
  assert.equal(v.mes.neto, "35.95");
  assert.equal(v.condicion.desde, "2020-12-16");
  assert.deepEqual(v.condicion.tramos[0], { hasta: "25000.00", tasa: 11 });
  const h = (await a.lectura("2020-12-19", "Revolut")).historial[0].condiciones;
  assert.deepEqual(h.map((x: any) => [x.desde, x.tramos[0].tasa]), [["2020-12-01", 13], ["2020-12-16", 11]]);
  // una fecha ya usada no se pisa; sin condiciones no hay qué cambiar; una tarjeta no rinde
  await assert.rejects(correr(ana, f("cambiar_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-12-16", tramos: [{ tasa: 9 }], motivo: "pisar" }), falla("invalido", /no se pisan/));
  await assert.rejects(correr(ana, f("cambiar_condiciones"), { area: a.area, cuenta: "Tope", tramos: [{ tasa: 9 }], motivo: "sin definir" }), falla("invalido", /definir_condiciones/));
  await assert.rejects(correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Azul", tramos: [{ tasa: 9 }], motivo: "tarjeta" }), falla("invalido", /no rinde/));
  // y todo se deshace con el lote
  await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "me equivoqué" });
  assert.equal((await a.lee("condiciones")).length, 1);
  assert.equal((await a.lectura("2020-12-19", "Revolut")).cuentas[0].mes.neto, "40.40");
});

test("tramos mal armados, tasas fuera de rango y una retención sin regla se rechazan con palabras claras", async () => {
  const a = await areaNueva();
  const mal = (tramos: unknown, re: RegExp, extra: object = {}) => assert.rejects(correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", tramos, motivo: "prueba", ...extra }), falla("invalido", re));
  await mal([{ hasta: "100", tasa: 7 }, { hasta: "100", tasa: 5 }], /ordenados/);
  await mal([{ tasa: 7 }, { hasta: "100", tasa: 5 }], /último/);
  await mal([{ tasa: 101 }], /tasa/);
  await mal([{ tasa: 13.12345 }], /tasa/);
  await mal([{ tasa: 7 }], /retención/, { retiene: true });
  await mal([{ hasta: "-5", tasa: 7 }], /mayor que cero/);
  assert.equal((await a.lee("condiciones")).length, 0);
});

test("la base cuida lo que las acciones cuidan: tramos, vigencias que se encimen y el desglose del interés real, también por la vía directa de una persona", async () => {
  const a = await areaNueva();
  const dato = (extra: object) => ({ cuenta: a.revolut, desde: "2020-01-01", tramos: [":13"], base_dias: 360, retiene: false, moneda: "MXN", ...extra });
  await a.crear("condiciones", dato({}));
  for (const [extra, re] of [[{ desde: "2020-01-01" }, /ya tiene una condición/], [{ desde: "2020-02-01", tramos: ["500:13", "400:7"] }, /menor a mayor/], [{ desde: "2020-02-01", tramos: [":13", "500:7"] }, /último/], [{ desde: "2020-02-01", tramos: ["500:101"] }, /centavos:porcentaje/], [{ desde: "2020-02-01", base_dias: 361 }, /base de días/], [{ desde: "2020-02-01", cuenta: a.azul, moneda: "MXN" }, /no rinde/]] as const) {
    await assert.rejects(a.crear("condiciones", dato(extra)), (e) => falla("invalido", re)(e), JSON.stringify(extra));
  }
  await a.mov("Revolut", "2020-01-01", "1000.00");
  const real = (extra: object) => a.crear("movimientos", { fecha: "2020-02-01", cuenta: a.revolut, importe: 9500, moneda: "MXN", concepto: "Rendimientos", clase: "ingreso", bruto: 10000, retencion: 500, periodo_desde: "2020-01-01", periodo_hasta: "2020-01-31", ...extra });
  await assert.rejects(real({ retencion: 10001, importe: -1 }), falla("invalido"));
  await assert.rejects(real({ importe: 9400 }), falla("invalido", /interés menos la retención/));
  await assert.rejects(real({ clase: "gasto", importe: -9500 }), falla("invalido", /solo un ingreso/));
  await assert.rejects(real({ periodo_hasta: "2019-12-31" }), falla("invalido", /no pasa de/));
  await assert.rejects(real({ bruto: null }), falla("invalido", /bruto/));
  await real({});
  await assert.rejects(real({ periodo_desde: "2020-01-15", periodo_hasta: "2020-02-15" }), falla("invalido", /se encima/));
  // un ingreso con bruto y retención que no es un rendimiento (un sueldo) sigue como siempre
  await a.crear("movimientos", { fecha: "2020-02-01", cuenta: a.revolut, importe: 7000, moneda: "MXN", concepto: "Nómina", clase: "ingreso", bruto: 10000, retencion: 2000, imss: 1000 });
});

test("registrar_rendimiento: el interés real entra como ingreso con bruto y retención, el saldo cuadra, repetirlo no lo duplica y se compara con lo estimado", async () => {
  const a = await areaNueva();
  await a.mov("Revolut", "2020-11-01", "100000.00");
  await correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-11-01", tramos: TRAMOS, retencion: 0.9, motivo: "alta" });
  const entrada = { area: a.area, cuenta: "Revolut", desde: "2020-11-01", hasta: "2020-11-30", bruto: "700.00", retencion: "72.00", motivo: "estado de cuenta de noviembre" };
  const r = await correr(ana, f("registrar_rendimiento"), entrada);
  assert.deepEqual([r.importe, r.bruto, r.retencion, r.saldo, r.repetido], ["628.00", "700.00", "72.00", "100628.00", false]);
  // 30 días de noviembre con 100,000.00 y capitalización: el estimado es de a mano casi $710 de interés
  assert.ok(Number(r.estimado.bruto) > 700 && Number(r.estimado.bruto) < 730, JSON.stringify(r.estimado));
  assert.equal(r.estimado.diferencia, (628 - Number(r.estimado.neto)).toFixed(2));
  const m = (await a.lee("movimientos")).find((x) => x.id === r.movimiento)!.data;
  assert.deepEqual([m.clase, m.procedencia, m.bruto, m.retencion, m.importe, m.periodo_desde, m.periodo_hasta, m.fecha], ["ingreso", "rendimiento", 70000, 7200, 62800, "2020-11-01", "2020-11-30", "2020-11-30"]);
  // el mismo periodo con la misma huella es un repetido y no escribe
  const otra = await correr(ana, f("registrar_rendimiento"), entrada);
  assert.equal(otra.repetido, true);
  assert.equal((await a.lee("movimientos")).filter((x) => x.data.periodo_desde).length, 1);
  // un periodo encimado, una retención mayor que el bruto o un periodo al revés se rechazan
  await assert.rejects(correr(ana, f("registrar_rendimiento"), { ...entrada, desde: "2020-11-15", hasta: "2020-12-15" }), falla("invalido", /se encima/));
  await assert.rejects(correr(ana, f("registrar_rendimiento"), { ...entrada, desde: "2020-12-01", hasta: "2020-12-31", retencion: "800.00" }), falla("invalido", /no puede pasar/));
  await assert.rejects(correr(ana, f("registrar_rendimiento"), { ...entrada, desde: "2020-12-31", hasta: "2020-12-01" }), falla("invalido", /después de terminar/));
  // la lectura pone lo real contra lo estimado del periodo
  const v = (await a.lectura("2020-12-05", "Revolut")).cuentas[0];
  assert.equal(v.periodos.length, 1);
  assert.deepEqual([v.periodos[0].desde, v.periodos[0].hasta, v.periodos[0].real.neto], ["2020-11-01", "2020-11-30", "628.00"]);
  assert.equal(v.periodos[0].diferencia, (628 - Number(v.periodos[0].estimado.neto)).toFixed(2));
  // y se deshace con «deshacer_operacion»
  await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "no era" });
  const resumen = await correr(ana, f("resumen"), { area: a.area, campos: ["cuentas"], hoy: "2020-12-20" });
  assert.equal(resumen.cuentas.find((c: any) => c.nombre === "Revolut").saldo, "100000.00");
});

test("fijar_retencion añade la regla de 2027 sin tocar la de 2026; la retención usa la que rige cada día y marca la supuesta", async () => {
  const a = await areaNueva();
  await a.mov("Revolut", "2020-12-14", "100000.00");
  await correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-12-01", tramos: TRAMOS, retencion: 0.9, motivo: "alta" });
  const r = await correr(ana, f("fijar_retencion"), { area: a.area, tasa: 0.68, desde: "2021-01-01", nota: "Ley de Ingresos 2021", motivo: "nueva tasa" });
  assert.deepEqual([r.tasa, r.desde, r.anterior], [0.68, "2021-01-01", { tasa: 0.9, desde: "2020-12-01" }]);
  const dia = async (hoy: string) => (await a.lectura(hoy, "Revolut")).cuentas[0];
  assert.deepEqual([(await dia("2020-12-14")).dia.retencion, (await dia("2020-12-14")).retencion], ["2.46", { tasa: 0.9, desde: "2020-12-01", supuesta: false }]);
  const v21 = await dia("2021-01-10");
  assert.deepEqual([v21.retencion.tasa, v21.retencion.supuesta], [0.68, false]);
  // sin la regla de otro año, la última rige y se marca como supuesta
  assert.deepEqual([(await dia("2022-06-01")).retencion.tasa, (await dia("2022-06-01")).retencion.supuesta], [0.68, true]);
  await assert.rejects(correr(ana, f("fijar_retencion"), { area: a.area, tasa: 0.5, desde: "2021-01-01", motivo: "otra" }), falla("invalido", /no se pisan/));
  // la tasa neta efectiva es menor que la nominal por la retención
  assert.ok((await dia("2021-01-10")).tasa_neta < 8.62 * 1.0);
});

test("con una llave, definir o cambiar condiciones solo se propone: espera a una persona; el ensayo no pide aprobación; la vía genérica sigue cerrada", async () => {
  const a = await areaNueva();
  await a.mov("Revolut", "2020-12-14", "20000.00");
  const agente = await a.llave("write");
  const entrada = { area: a.area, cuenta: "Revolut", desde: "2020-12-01", tramos: TRAMOS, retencion: 0.9, motivo: "lo leí en los términos del banco" };
  // el ensayo corre y no guarda
  assert.equal((await correr(agente, f("definir_condiciones"), { ...entrada, prueba: true })).prueba, true);
  assert.equal((await a.lee("condiciones")).length, 0);
  const pedida = await correr(agente, f("definir_condiciones"), entrada).catch((e) => e);
  assert.ok(pedida instanceof DomainError && pedida.code === "invalido" && (pedida.detail as any)?.solicitud, String(pedida));
  assert.match(pedida.message, /una persona la apruebe/);
  assert.equal((await a.lee("condiciones")).length, 0);
  assert.equal((await a.lee("retenciones")).length, 0);
  assert.equal(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, (pedida.detail as any).solicitud)), true);
  assert.equal((await correr(agente, f("definir_condiciones"), entrada)).retiene, true);
  assert.equal((await a.lee("condiciones")).length, 1);
  // la aprobación vale una sola vez y solo para esa llamada
  const cambio = { area: a.area, cuenta: "Revolut", desde: "2020-12-16", tramos: [{ tasa: 11 }], motivo: "bajó" };
  const otra = await correr(agente, f("cambiar_condiciones"), cambio).catch((e) => e);
  assert.ok(otra instanceof DomainError && (otra.detail as any)?.solicitud);
  const fija = await correr(agente, f("fijar_retencion"), { area: a.area, tasa: 0.68, desde: "2021-01-01", motivo: "ley" }).catch((e) => e);
  assert.ok(fija instanceof DomainError && (fija.detail as any)?.solicitud);
  // una persona lo hace directo, sin aprobación
  assert.equal((await correr(ana, f("cambiar_condiciones"), cambio)).desde, "2020-12-16");
  // la vía genérica de las colecciones del módulo, con llave, se rechaza
  for (const clave of ["condiciones", "retenciones"]) {
    await assert.rejects(withActor(pool, agente, (tx) => applyChange(tx, { collectionId: a.colecciones[clave]!, change: { kind: "create", data: { desde: "2030-01-01", tasa: 1 } }, reason: "directo", unit: "centavos" })), falla("sin_permiso"));
  }
  // un agente de solo lectura lee pero no escribe
  const lector = await a.llave("read");
  assert.equal((await correr(lector, f("rendimientos"), { area: a.area, hoy: "2020-12-14" })).cuentas.length, 1);
  await assert.rejects(correr(lector, f("registrar_rendimiento"), { area: a.area, cuenta: "Revolut", desde: "2020-11-01", hasta: "2020-11-30", bruto: "1.00", motivo: "no" }), falla("sin_permiso"));
});

test("registrar_rendimiento con llave: desde $5,000 de interés espera a una persona", async () => {
  const a = await areaNueva();
  const agente = await a.llave("write");
  await a.mov("Revolut", "2020-11-01", "10.00");
  const e = { area: a.area, cuenta: "Revolut", desde: "2020-11-01", hasta: "2020-11-30", bruto: "6000.00", motivo: "estado de cuenta" };
  const pedida = await correr(agente, f("registrar_rendimiento"), e).catch((x) => x);
  assert.ok(pedida instanceof DomainError && (pedida.detail as any)?.solicitud, String(pedida));
  assert.equal((await correr(agente, f("registrar_rendimiento"), { ...e, desde: "2020-12-01", hasta: "2020-12-31", bruto: "100.00" })).importe, "100.00");
});

test("el resumen y el tablero de Finanzas traen los rendimientos; actualizar_area los añade a un área anterior sin pisar un tablero editado", async () => {
  const a = await areaNueva();
  await a.mov("Revolut", "2020-12-14", "20000.00");
  await correr(ana, f("definir_condiciones"), { area: a.area, cuenta: "Revolut", desde: "2020-12-01", tramos: TRAMOS, retencion: 0.9, motivo: "alta" });
  const r = await correr(ana, f("resumen"), { area: a.area, campos: ["rendimientos"], hoy: "2020-12-14" });
  assert.equal(r.rendimientos.length, 1);
  assert.equal(r.rendimientos[0].dia.neto, "6.73");
  // el tablero de Finanzas calcula sus bloques de rendimientos
  const v = await correr(ana, f("ver_tablero_finanzas"), { tablero: a.tablero, hoy: "2020-12-14" });
  assert.doesNotThrow(() => validateDashboard(v.definicion));
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  // «Finanzas» lleva una sola cifra de rendimientos, en la tira del mes; el detalle va en «Inversiones»
  assert.equal(v.datos["resumen-mes"].cifras[2].valor, 673);
  assert.ok(!("rendimientos" in v.datos));
  const inversiones = await correr(ana, f("ver_tablero_finanzas"), { tablero: (await withActor(pool, ana, (tx) => tx.query("select id from dashboards where area_id = $1 and name = 'Inversiones'", [a.area]))).rows[0].id, hoy: "2020-12-14" });
  assert.deepEqual(Object.entries(inversiones.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  assert.equal(inversiones.datos["rend-resumen"].cifras[0].valor, 673);
  assert.equal(inversiones.datos["rend-barras"].barras.length, 1);
  // lo que crece suma lo que rinde con tasa; las partes sin nada anotado no dicen cero
  assert.equal(inversiones.datos["crec-valor"].valor, 2000000);
  assert.deepEqual(inversiones.datos["crec-tira"].cifras.map((c: any) => c.valor), [2000000, null, null, inversiones.datos["rend-resumen"].cifras[1].valor]);

  // un área hecha antes (el tablero con patrimonio, sin rendimientos): el tablero intacto los recibe
  const admin = createPool(base.adminUrl, 1);
  const ponerAntes = async (area: { area: string; tablero: string; colecciones: Record<string, string> }, definicion: unknown) => {
    await admin.query("delete from dashboards where area_id = $1 and id <> $2", [area.area, area.tablero]);
    await admin.query("update dashboards set definition = $2 where id = $1", [area.tablero, JSON.stringify(definicion)]);
    await admin.query("delete from collections where area_id = $1 and key in ('condiciones', 'retenciones')", [area.area]);
  };
  const tableros = async (area: string) => (await withActor(pool, ana, (tx) => tx.query("select id, name, definition from dashboards where area_id = $1 order by id", [area]))).rows as { id: string; name: string; definition: { bloques: { id: string }[] } }[];
  try {
    const b = await areaNueva();
    await ponerAntes(b, finanzasSinRendimientos(b.colecciones));
    const u = await correr(ana, f("actualizar_area"), { area: b.area, motivo: "pongo al día" });
    assert.deepEqual(u.creadas.sort(), ["condiciones", "retenciones"]);
    assert.ok(u.tableros_cambiados.includes("Finanzas") && !u.tableros_cambiados.includes("Finanzas con patrimonio"));
    const t = (await tableros(b.area)).filter((x) => x.name.startsWith("Finanzas"));
    assert.equal(t.length, 1);
    assert.ok(t[0]!.definition.bloques.some((x) => x.id === "resumen-mes"));
    assert.deepEqual((await correr(ana, f("actualizar_area"), { area: b.area, motivo: "otra vez" })).tableros_cambiados, []);
    const claves = (def: { bloques: { id: string; opciones: any }[] }) => def.bloques.find((x) => x.id === "desglose")!.opciones.cifras.map((c: { resumen: { clave: string } }) => c.resumen.clave);
    assert.deepEqual(claves(t[0]!.definition as never), ["patrimonio_tienes", "patrimonio_debes", "patrimonio_libre"]);

    // el tablero con patrimonio y rendimientos de antes de «Libre después de deudas» (con «Disponible»), sin editar, pasa al de ahora sin duplicarse
    const e = await areaNueva();
    await ponerAntes(e, conRendimientos(finanzasSinRendimientos(e.colecciones), e.colecciones));
    const ue = await correr(ana, f("actualizar_area"), { area: e.area, motivo: "pongo al día" });
    assert.ok(ue.tableros_cambiados.includes("Finanzas") && !ue.tableros_cambiados.includes("Finanzas con patrimonio") && !ue.tableros_cambiados.includes("Rendimientos"));
    const te = (await tableros(e.area)).filter((x) => x.name.startsWith("Finanzas"));
    assert.equal(te.length, 1);
    assert.deepEqual(claves(te[0]!.definition as never), ["patrimonio_tienes", "patrimonio_debes", "patrimonio_libre"]);
    assert.ok(!te[0]!.definition.bloques.some((x) => x.id === "rendimientos"));
    const ve = await correr(ana, f("ver_tablero_finanzas"), { tablero: te[0]!.id, hoy: "2020-12-14" });
    assert.deepEqual(Object.entries(ve.datos).filter(([, d]: any) => d.estado !== "ok"), []);
    assert.deepEqual((await correr(ana, f("actualizar_area"), { area: e.area, motivo: "otra vez" })).tableros_cambiados, []);

    // si el tablero se editó, queda el suyo: los rendimientos ya están en «Inversiones», no hace falta otro tablero
    const c = await areaNueva();
    const editado = { bloques: [{ id: "patrimonio", tipo: "cifra", ancho: 12, opciones: { titulo: "Lo mío", resumen: { clave: "disponible" } } }] };
    await ponerAntes(c, editado);
    const w = await correr(ana, f("actualizar_area"), { area: c.area, motivo: "pongo al día" });
    assert.ok(w.tableros_cambiados.includes("Inversiones") && !w.tableros_cambiados.includes("Finanzas con patrimonio"));
    const tc = await tableros(c.area);
    assert.deepEqual(tc.find((x) => x.id === c.tablero)!.definition, editado);
    assert.ok(!tc.some((x) => x.name === "Rendimientos"));
    assert.deepEqual((await correr(ana, f("actualizar_area"), { area: c.area, motivo: "otra vez" })).tableros_cambiados, []);
  } finally {
    await admin.end();
  }
});
