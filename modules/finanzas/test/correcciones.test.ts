import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { repartirDiferencia } from "../src/correcciones.ts";

// corregir_movimiento y ajustar_cuota: base real, pesos MXN, cifras inventadas y calculadas a mano.
// Las fechas son de 2098 (siempre por venir) o de 2020 (siempre vencidas): así no dependen del día en que corra la prueba.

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
  const cuenta = async (datos: object) => (await crear("cuentas", datos)).recordId as string;
  const nomina = await cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  const efectivo = await cuenta({ nombre: "Efectivo", clase: "efectivo", moneda: "MXN" });
  const azul = await cuenta({ nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25, paga_con: nomina });
  await correr(ana, f("saldo_inicial"), { area, cuenta: "Nómina", saldo: "50000.00", fecha: "2019-12-01", motivo: "arranque" });
  await correr(ana, f("saldo_inicial"), { area, cuenta: "Azul", saldo: "-2000.00", fecha: "2019-12-01", motivo: "arranque" });
  const gasto = async (cuenta: string, concepto: string, monto: string, fecha: string, extra: object = {}) => (await correr(ana, f("registrar_movimiento"), { area, cuenta, concepto, monto, fecha, motivo: "preparo la prueba", ...extra })) as { movimiento: string; version: number };
  const leerMov = async (id: string) => (await withActor(pool, ana, (tx) => tx.query("select data, version, fingerprint from records where id = $1", [id]))).rows[0] as { data: Record<string, any>; version: number; fingerprint: string | null };
  const saldos = async () => Object.fromEntries((await correr(ana, f("resumen"), { area, campos: ["cuentas"], hoy: "2098-01-01" })).cuentas.map((c: any) => [c.nombre, c.saldo]));
  const libro = async () => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from ledger where area_id = $1", [area]))).rows[0].n);
  const llave = (nivel: string): Promise<Actor> =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${++llaves}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  return { area: area as string, colecciones: colecciones as Record<string, string>, crear, nomina, efectivo, azul, gasto, leerMov, saldos, libro, llave };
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

test("repartir la diferencia: partes iguales y el resto de centavos en la primera, en un sentido o en el otro", () => {
  assert.deepEqual(repartirDiferencia(1667, 2), [834, 833]);
  assert.deepEqual(repartirDiferencia(-1667, 2), [-834, -833]);
  assert.deepEqual(repartirDiferencia(1000, 4), [250, 250, 250, 250]);
  assert.deepEqual(repartirDiferencia(5, 3), [3, 1, 1]);
  assert.equal(repartirDiferencia(7777, 3).reduce((a, b) => a + b, 0), 7777);
});

test("corregir_movimiento: cambia el texto, la procedencia y la nota sin mover el importe ni el saldo, deja renglón y se deshace con su lote", async () => {
  const a = await areaNueva();
  const m = await a.gasto(a.nomina, "Cafe  centro", "45.00", "2098-02-10");
  const saldos = await a.saldos();
  const antes = await a.libro();
  const r = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: m.version, concepto: "Café del centro", procedencia: "ganado", nota: "con la ruta nueva", motivo: "así se llama el local" });
  assert.deepEqual(r.corregidos.map((c: any) => [c.movimiento, c.version, c.arrastrado]), [[m.movimiento, 2, false]]);
  assert.deepEqual(r.corregidos[0].cambios, { concepto: { antes: "Cafe  centro", despues: "Café del centro" }, procedencia: { antes: null, despues: "ganado" }, nota: { antes: null, despues: "con la ruta nueva" } });
  assert.deepEqual(r.avisos, []);
  const d = (await a.leerMov(m.movimiento)).data;
  assert.deepEqual([d.concepto, d.procedencia, d.nota, d.importe, d.clase, d.fecha], ["Café del centro", "ganado", "con la ruta nueva", -4500, "gasto", "2098-02-10"]);
  assert.deepEqual(await a.saldos(), saldos);
  // un renglón del libro con su motivo, ligado al lote
  const renglon = (await withActor(pool, ana, (tx) => tx.query("select reason, batch, action from ledger where id = $1", [r.corregidos[0].renglon]))).rows[0];
  assert.deepEqual(renglon, { reason: "así se llama el local", batch: r.lote, action: "update" });
  assert.equal(await a.libro(), antes + 1);

  // con la versión vieja, conflicto; sin nada que cambiar o con un campo que no existe, invalido
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 1, concepto: "otro", motivo: "tarde" }), falla("conflicto"));
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 2, motivo: "nada" }), falla("invalido"));
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 2, importe: "1.00", motivo: "no se puede" }), falla("invalido"));
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 2, movimientos: [{ movimiento: m.movimiento, version: 2, nota: "x" }], motivo: "las dos formas" }), falla("invalido"));
  assert.equal((await a.leerMov(m.movimiento)).version, 2);
  // el lote lo deshace entero, también con un agente que solo puede usar las acciones de Finanzas
  const agente = await a.llave("write");
  const deshecho = await correr(agente, f("deshacer_operacion"), { lote: r.lote, motivo: "me equivoqué" });
  assert.equal(deshecho.deshechos, 1);
  const vuelto = (await a.leerMov(m.movimiento)).data;
  assert.deepEqual([vuelto.concepto, vuelto.procedencia ?? null, vuelto.nota ?? null], ["Cafe  centro", null, null]);
  await assert.rejects(correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "otra vez" }), falla("conflicto"));
  await assert.rejects(correr(ana, f("deshacer_operacion"), { lote: randomUUID(), motivo: "no hay" }), falla("no_existe"));
  await assert.rejects(correr(ana, f("deshacer_operacion"), { motivo: "ninguno" }), falla("invalido"));
  // lo que ya tiene esos valores no se toca
  const igual = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 3, concepto: "Cafe  centro", nota: "otra nota", motivo: "repito" });
  assert.deepEqual(igual.corregidos.map((c: any) => Object.keys(c.cambios)), [["nota"]]);

});

test("corregir_movimiento en lote: todo o nada, y renombrar varios con un solo lote", async () => {
  const a = await areaNueva();
  const uno = await a.gasto(a.nomina, "Nomina q1", "10.00", "2098-02-01");
  const dos = await a.gasto(a.nomina, "NOMINA Q2", "20.00", "2098-02-02");
  const tres = await a.gasto(a.nomina, "nómina quincena 2", "30.00", "2098-02-03");
  const antes = await a.libro();
  // el tercero lleva una versión vieja: no cambia ninguno
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimientos: [{ movimiento: uno.movimiento, version: 1, concepto: "Nómina" }, { movimiento: dos.movimiento, version: 1, concepto: "Nómina" }, { movimiento: tres.movimiento, version: 7, concepto: "Nómina" }], motivo: "unifico" }), falla("conflicto"));
  assert.equal(await a.libro(), antes);
  assert.deepEqual((await Promise.all([uno, dos, tres].map((x) => a.leerMov(x.movimiento)))).map((x) => x.data.concepto), ["Nomina q1", "NOMINA Q2", "nómina quincena 2"]);
  // el mismo movimiento dos veces no se acepta
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimientos: [{ movimiento: uno.movimiento, version: 1, concepto: "A" }, { movimiento: uno.movimiento, version: 1, concepto: "B" }], motivo: "doble" }), falla("invalido"));

  const r = await correr(ana, f("corregir_movimiento"), { area: a.area, movimientos: [uno, dos, tres].map((x) => ({ movimiento: x.movimiento, version: 1, concepto: "Nómina", procedencia: "ganado" })), motivo: "unifico el nombre" });
  assert.equal(r.corregidos.length, 3);
  assert.equal(await a.libro(), antes + 3);
  assert.deepEqual((await Promise.all([uno, dos, tres].map((x) => a.leerMov(x.movimiento)))).map((x) => [x.data.concepto, x.data.procedencia]), [["Nómina", "ganado"], ["Nómina", "ganado"], ["Nómina", "ganado"]]);
  const lotes = (await withActor(pool, ana, (tx) => tx.query("select distinct batch from ledger where id = any($1::uuid[])", [r.corregidos.map((c: any) => c.renglon)]))).rows;
  assert.deepEqual(lotes.map((x) => x.batch), [r.lote]);
  assert.equal((await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "no era así" })).deshechos, 3);
});

test("corregir_movimiento con «prueba»: dice lo que cambiaría y no escribe nada", async () => {
  const a = await areaNueva();
  const m = await a.gasto(a.nomina, "Super", "80.00", "2098-03-31");
  const antes = await a.libro();
  const r = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 1, fecha: "2098-04-02", motivo: "se pasó el día", prueba: true });
  assert.equal(r.prueba, true);
  assert.deepEqual(r.corregidos[0].cambios, { fecha: { antes: "2098-03-31", despues: "2098-04-02" } });
  assert.deepEqual(r.avisos, ["«Super» (2098-03-31 → 2098-04-02): cambia de mes, del 2098-03 al 2098-04; el gasto y el ingreso de cada mes se recalculan", "«Super» (2098-03-31 → 2098-04-02): queda con fecha futura"]);
  assert.equal(await a.libro(), antes);
  assert.equal((await a.leerMov(m.movimiento)).data.fecha, "2098-03-31");
});

test("la fecha de un traspaso mueve sus dos lados juntos; dos fechas distintas o la fecha de una compra a meses se rechazan", async () => {
  const a = await areaNueva();
  const t = await correr(ana, f("registrar_traspaso"), { area: a.area, de: "Nómina", a: "Efectivo", monto: "100.00", fecha: "2098-05-10", motivo: "al efectivo" });
  const [salida, entrada] = t.movimientos;
  const saldos = await a.saldos();

  // con uno solo: el otro lado se mueve con él y la respuesta lo dice
  const ensayo = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: salida.movimiento, version: salida.version, fecha: "2098-05-12", motivo: "fue el 12", prueba: true });
  assert.deepEqual(ensayo.corregidos.map((c: any) => [c.movimiento, c.arrastrado]).sort(), [[entrada.movimiento, true], [salida.movimiento, false]].sort());
  assert.equal((await a.leerMov(entrada.movimiento)).data.fecha, "2098-05-10");
  const r = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: salida.movimiento, version: salida.version, fecha: "2098-05-12", motivo: "fue el 12" });
  assert.equal(r.corregidos.length, 2);
  assert.deepEqual((await Promise.all([salida, entrada].map((x) => a.leerMov(x.movimiento)))).map((x) => [x.data.fecha, x.data.importe]), [["2098-05-12", -10000], ["2098-05-12", 10000]]);
  assert.deepEqual(await a.saldos(), saldos);

  // pidiendo los dos lados con la misma fecha se escriben una sola vez cada uno
  const v1 = (await a.leerMov(salida.movimiento)).version;
  const v2 = (await a.leerMov(entrada.movimiento)).version;
  const juntos = await correr(ana, f("corregir_movimiento"), { area: a.area, movimientos: [{ movimiento: salida.movimiento, version: v1, fecha: "2098-05-14" }, { movimiento: entrada.movimiento, version: v2, fecha: "2098-05-14", nota: "lado que entra" }], motivo: "fue el 14" });
  assert.deepEqual(juntos.corregidos.map((c: any) => c.arrastrado), [false, false]);
  // dos fechas distintas para la misma operación, no
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimientos: [{ movimiento: salida.movimiento, version: v1 + 1, fecha: "2098-05-15" }, { movimiento: entrada.movimiento, version: v2 + 1, fecha: "2098-05-16" }], motivo: "distintas" }), falla("invalido", /misma fecha/));
  // y el texto de un solo lado sí cambia solo
  const texto = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: entrada.movimiento, version: v2 + 1, concepto: "Para gastos chicos", motivo: "aclaro" });
  assert.equal(texto.corregidos.length, 1);

  // una compra a meses no cambia de fecha: sus cuotas salen de ella
  const compra = await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Azul", monto: "300.00", meses: 3, concepto: "Silla", fecha: "2098-06-01", motivo: "a meses" });
  await assert.rejects(correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: compra.compra, version: 1, fecha: "2098-06-20", motivo: "otro día" }), falla("invalido", /compra a meses/));
  const nombre = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: compra.compra, version: 1, concepto: "Silla de oficina", motivo: "aclaro" });
  assert.equal(nombre.corregidos.length, 1);
  assert.deepEqual((await a.leerMov(compra.compra)).data.fecha, "2098-06-01");
});

test("la fecha avisa cuando cruza el corte de una tarjeta (y si ese estado de cuenta ya venció) o deja un posible repetido", async () => {
  const a = await areaNueva();
  // Azul corta el 5 y paga el 25: el 3 de enero cae en el estado que se paga el 25 de enero y el 10, en el del 25 de febrero
  const futuro = await a.gasto(a.azul, "Gasolina", "500.00", "2098-01-03");
  const r = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: futuro.movimiento, version: 1, fecha: "2098-01-10", motivo: "fue el 10", prueba: true });
  assert.ok(r.avisos.includes("«Gasolina» (2098-01-03 → 2098-01-10): cruza un corte de «Azul» y pasa del estado de cuenta que se paga el 2098-01-25 al del 2098-02-25"), JSON.stringify(r.avisos));
  assert.equal(r.avisos.some((x: string) => /cambia de mes/.test(x)), false);
  // sin cruzar el corte, no avisa de eso
  const mismo = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: futuro.movimiento, version: 1, fecha: "2098-01-04", motivo: "fue el 4", prueba: true });
  assert.equal(mismo.avisos.some((x: string) => /corte/.test(x)), false);

  const viejo = await a.gasto(a.azul, "Peaje", "50.00", "2020-01-03");
  const v = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: viejo.movimiento, version: 1, fecha: "2020-01-10", motivo: "fue el 10", prueba: true });
  assert.ok(v.avisos.some((x: string) => /cruza un corte de «Azul».*2020-01-25 al del 2020-02-25; el del 2020-01-25 y el del 2020-02-25 ya venció y quizá ya está pagado/.test(x)), JSON.stringify(v.avisos));

  // dos gastos iguales de días distintos: moverlos al mismo día los deja como un posible repetido
  const uno = await a.gasto(a.nomina, "Tacos", "70.00", "2098-02-01");
  const dos = await a.gasto(a.nomina, "tacos", "70.00", "2098-02-02");
  const p = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: dos.movimiento, version: 1, fecha: "2098-02-01", motivo: "mismo día", prueba: true });
  assert.ok(p.avisos.some((x: string) => /parece repetido|¿está repetido\?/.test(x)), JSON.stringify(p.avisos));
  assert.ok(uno.movimiento);
});

test("corregir_movimiento con una llave de datos: sí, salvo un ajuste de saldo, que afirma una persona", async () => {
  const a = await areaNueva();
  const agente = await a.llave("write");
  const lector = await a.llave("read");
  const m = await a.gasto(a.nomina, "Tienda", "15.00", "2098-02-10");
  const ajuste = await correr(ana, f("ajustar_saldo"), { area: a.area, cuenta: "Efectivo", saldo_real: "20.00", fecha: "2098-02-10", motivo: "cuadro con el banco" });
  await assert.rejects(correr(lector, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 1, concepto: "x", motivo: "m" }), falla("sin_permiso"));
  const r = await correr(agente, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 1, concepto: "Tienda de la esquina", motivo: "aclaro" });
  assert.equal(r.corregidos[0].version, 2);
  await assert.rejects(correr(agente, f("corregir_movimiento"), { area: a.area, movimiento: ajuste.movimiento, version: 1, nota: "x", motivo: "m" }), falla("sin_permiso", /ajuste/));
  // una persona sí puede
  assert.equal((await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: ajuste.movimiento, version: 1, nota: "contra el estado de cuenta", motivo: "aclaro" })).corregidos.length, 1);
  // y por la vía genérica, con una llave, seguiría cerrado: el módulo es la única puerta
  await assert.rejects(withActor(pool, agente, (tx) => applyChange(tx, { collectionId: a.colecciones.movimientos!, recordId: m.movimiento, change: { kind: "update", patch: { concepto: "x" }, version: 2 }, reason: "directo" })), falla("sin_permiso"));
});

test("la huella no se toca: repetir el alta con la misma huella sigue siendo un repetido y repetir una importación no pisa la corrección", async () => {
  const a = await areaNueva();
  const m = await a.gasto(a.nomina, "Cafe", "30.00", "2098-02-10", { huella: "aviso-0001" });
  const antes = await a.libro();
  const r = await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: m.movimiento, version: 1, concepto: "Café de la oficina", fecha: "2098-02-11", motivo: "aclaro" });
  assert.equal(r.corregidos.length, 1);
  assert.equal((await a.leerMov(m.movimiento)).fingerprint, "aviso-0001");
  // el mismo aviso otra vez: repetido, sin un segundo cargo, aunque el texto y la fecha ya no sean los de entonces
  const otra = await a.gasto(a.nomina, "Cafe", "30.00", "2098-02-10", { huella: "aviso-0001" });
  assert.equal((otra as any).repetido, true);
  assert.equal(otra.movimiento, m.movimiento);
  assert.equal(await a.libro(), antes + 1);
  assert.equal((await a.saldos()).Nómina, "49970.00");
});

test("ajustar_cuota en una cuota suelta (un pago pendiente del estado de cuenta): cambia sola y proyecciones, deudas y la gráfica usan el monto nuevo", async () => {
  const a = await areaNueva();
  // Azul debe 2,000.00; el estado de cuenta del 25 de abril es de 400.00 (cuota sin compra, como las que llegan de «yo»)
  const q = await a.crear("cuotas", { cuenta: a.azul, fecha: "2098-04-25", monto: 40000, moneda: "MXN", concepto: "Estado de cuenta de abril" });
  const HOY = "2098-03-01";
  const pagos = async () => (await correr(ana, f("proyecciones"), { area: a.area, meses: 3, hoy: HOY })).eventos.filter((e: any) => e.tipo === "pago").map((e: any) => [e.fecha, e.monto]);
  // 25 de marzo: 2,000.00 − 400.00 de la cuota por venir = 1,600.00
  assert.deepEqual(await pagos(), [["2098-03-25", "-1600.00"], ["2098-04-25", "-400.00"]]);

  const antes = await a.libro();
  const r = await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 1, monto: "450.00", fecha: "2098-04-27", motivo: "el banco cobró 450.00 y lo movió al 27" });
  assert.deepEqual([r.monto, r.fecha, r.anterior, r.repartido, r.avisos, r.version], ["450.00", "2098-04-27", { monto: "400.00", fecha: "2098-04-25" }, [], [], 2]);
  assert.equal(await a.libro(), antes + 1);
  assert.deepEqual(await pagos(), [["2098-03-25", "-1550.00"], ["2098-04-27", "-450.00"]]);
  const deudas = (await correr(ana, f("deudas"), { area: a.area, hoy: HOY })).deudas.find((d: any) => d.nombre === "Azul");
  assert.deepEqual([deudas.cuotas_pendientes, deudas.debe], ["450.00", "2000.00"]);
  const vence = (await correr(ana, f("resumen"), { area: a.area, campos: ["vence"], hoy: "2098-04-20" })).vence;
  assert.deepEqual(vence.map((v: any) => [v.fecha, v.monto]), [["2098-04-27", "450.00"]]);
  // el saldo de la tarjeta no se mueve: una cuota no es un movimiento
  assert.equal((await a.saldos()).Azul, "-2000.00");

  // el ensayo no escribe, y nada que cambiar o un monto mal escrito se rechaza
  const n = await a.libro();
  assert.equal((await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 2, monto: "500.00", motivo: "ensayo", prueba: true })).prueba, true);
  assert.equal(await a.libro(), n);
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 2, monto: "450.00", fecha: "2098-04-27", motivo: "igual" }), falla("invalido", /ya tiene/));
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 2, monto: "-5", motivo: "mal" }), falla("invalido"));
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 1, monto: "500.00", motivo: "vieja" }), falla("conflicto"));
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 2, motivo: "nada" }), falla("invalido"));
  // el lote la deja como estaba
  assert.equal((await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "volvió a 400" })).deshechos, 1);
  assert.deepEqual(await pagos(), [["2098-03-25", "-1600.00"], ["2098-04-25", "-400.00"]]);
  // una fecha ya vencida se avisa
  const vencida = await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 3, fecha: "2020-01-01", motivo: "ya venció" });
  assert.match(vencida.avisos[0], /ya vencida/);
});

test("ajustar_cuota en una compra a meses: la diferencia se reparte entre las cuotas que faltan y la compra sigue sumando su total", async () => {
  const a = await areaNueva();
  // 1,000.00 a 3 meses el 12 de enero (después del corte del 5): cuotas de 333.34, 333.33 y 333.33 el 25 de feb, mar y abr
  const c = await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Azul", monto: "1000.00", meses: 3, concepto: "Lavadora", fecha: "2098-01-12", motivo: "a meses" });
  assert.deepEqual(c.cuotas.map((x: any) => [x.fecha, x.monto]), [["2098-02-25", "333.34"], ["2098-03-25", "333.33"], ["2098-04-25", "333.33"]]);
  const [q1, q2, q3] = c.cuotas;
  const saldos = await a.saldos();
  const montos = async () => (await withActor(pool, ana, (tx) => tx.query("select data->>'monto' as m from records where data->>'operacion' = $1 and collection_id = $2 order by data->>'fecha'", [c.operacion, a.colecciones.cuotas]))).rows.map((x) => Number(x.m));

  // la segunda sube a 350.00 (+16.67): las otras dos bajan 8.34 y 8.33 → 325.00 y 325.00; suman 1,000.00
  const prueba = await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q2.cuota, version: 1, monto: "350.00", motivo: "el banco cobra 350.00", prueba: true });
  assert.deepEqual(prueba.repartido.map((x: any) => [x.numero, x.monto_anterior, x.monto]), [[1, "333.34", "325.00"], [3, "333.33", "325.00"]]);
  assert.deepEqual(await montos(), [33334, 33333, 33333]);
  const r = await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q2.cuota, version: 1, monto: "350.00", motivo: "el banco cobra 350.00" });
  assert.deepEqual(await montos(), [32500, 35000, 32500]);
  assert.deepEqual(r.repartido.map((x: any) => x.cuota).sort(), [q1.cuota, q3.cuota].sort());
  assert.deepEqual(await a.saldos(), saldos, "la deuda de la tarjeta sigue siendo la compra completa");
  assert.deepEqual((await correr(ana, f("validar"), { area: a.area })).errores, []);
  // las proyecciones y «lo que vence» ven los montos nuevos
  const vence = (await correr(ana, f("resumen"), { area: a.area, campos: ["vence"], hoy: "2098-02-20" })).vence;
  assert.deepEqual(vence.map((v: any) => v.monto), ["325.00"]);
  const pagos = (await correr(ana, f("proyecciones"), { area: a.area, meses: 4, hoy: "2098-02-01" })).eventos.filter((e: any) => e.tipo === "pago").map((e: any) => [e.fecha, e.monto]);
  // 25 de feb: 3,000.00 de deuda − 350.00 − 325.00 de las cuotas que vienen = 2,325.00 (2,000.00 de antes y la cuota de 325.00)
  assert.deepEqual(pagos, [["2098-02-25", "-2325.00"], ["2098-03-25", "-350.00"], ["2098-04-25", "-325.00"]]);

  // si la diferencia no cabe (las otras quedarían en cero o menos), se rechaza y no se toca nada
  const n = await a.libro();
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q1.cuota, version: 2, monto: "999.99", motivo: "no cabe" }), falla("invalido", /no cabe/));
  assert.equal(await a.libro(), n);
  // el lote deja las cuotas como estaban
  assert.equal((await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "no era 350" })).deshechos, 3);
  assert.deepEqual(await montos(), [33334, 33333, 33333]);
  // solo la fecha: sin repartir
  const fecha = await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q3.cuota, version: 3, fecha: "2098-04-28", motivo: "el banco la movió" });
  assert.deepEqual(fecha.repartido, []);
});

test("ajustar_cuota: sin otras cuotas por vencer donde repartir, el monto de una compra a meses se rechaza", async () => {
  const a = await areaNueva();
  const c = await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Azul", monto: "600.00", meses: 3, concepto: "Mesa", fecha: "2020-01-12", motivo: "compra vieja" });
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: c.cuotas[1].cuota, version: 1, monto: "250.00", motivo: "no" }), falla("invalido", /deshaz la compra/));
  // la fecha sí se puede
  assert.equal((await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: c.cuotas[1].cuota, version: 1, fecha: "2020-03-26", motivo: "se corrió" })).fecha, "2020-03-26");
  await assert.rejects(correr(ana, f("ajustar_cuota"), { area: a.area, cuota: randomUUID(), version: 1, monto: "1.00", motivo: "no existe" }), falla("no_existe"));
});

test("ajustar_cuota con llave: un cambio de $5,000 o más espera a que una persona lo apruebe; uno menor pasa", async () => {
  const a = await areaNueva();
  const agente = await a.llave("write");
  const q = await a.crear("cuotas", { cuenta: a.azul, fecha: "2098-04-25", monto: 800000, moneda: "MXN", concepto: "Estado de cuenta" });
  // 8,000.00 → 1,000.00 son 7,000.00 de diferencia
  const pedida = await correr(agente, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 1, monto: "1000.00", motivo: "el banco lo bajó" }).catch((e) => e);
  assert.ok(pedida instanceof DomainError && pedida.code === "invalido" && pedida.detail && (pedida.detail as any).solicitud, String(pedida));
  assert.equal((pedida.detail as any).monto, 700000);
  assert.equal((await a.leerMov(q.recordId)).data.monto, 800000);
  assert.equal(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, (pedida.detail as any).solicitud)), true);
  assert.equal((await correr(agente, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 1, monto: "1000.00", motivo: "el banco lo bajó" })).monto, "1000.00");
  // 1,000.00 → 5,000.00 son 4,000.00: pasa sin aprobación; solo la fecha, tampoco la pide
  assert.equal((await correr(agente, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 2, monto: "5000.00", motivo: "subió" })).monto, "5000.00");
  assert.equal((await correr(agente, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 3, fecha: "2098-04-26", motivo: "otro día" })).fecha, "2098-04-26");
  // una persona recibe el código de confirmación y lo repite
  const persona = await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 4, monto: "10000.00", motivo: "sube" }).catch((e) => e);
  assert.ok(persona instanceof DomainError && (persona.detail as any).confirmacion, String(persona));
  assert.equal((await correr(ana, f("ajustar_cuota"), { area: a.area, cuota: q.recordId, version: 4, monto: "10000.00", motivo: "sube", confirmacion: (persona.detail as any).confirmacion })).monto, "10000.00");
  // y la vía genérica, con una llave, sigue cerrada
  await assert.rejects(withActor(pool, agente, (tx) => applyChange(tx, { collectionId: a.colecciones.cuotas!, recordId: q.recordId, change: { kind: "update", patch: { monto: 1 }, version: 5 }, reason: "directo", unit: "centavos" })), falla("sin_permiso"));
});

test("deshacer_operacion con un movimiento suelto (de una carga o un correo): deshace solo su alta; si se cambió después, conflicto", async () => {
  const a = await areaNueva();
  const antes = (await a.saldos())["Nómina"];
  const suelto = (await a.crear("movimientos", { cuenta: a.nomina, fecha: "2098-01-10", importe: 20000, concepto: "Terminal abono", clase: "ingreso", moneda: "MXN" })).recordId as string;
  assert.notEqual((await a.saldos())["Nómina"], antes);
  const agente = await a.llave("write");
  const r = await correr(agente, f("deshacer_operacion"), { movimiento: suelto, motivo: "repetido" });
  assert.equal(r.deshechos, 1);
  assert.equal((await a.saldos())["Nómina"], antes);
  const otro = (await a.crear("movimientos", { cuenta: a.nomina, fecha: "2098-01-11", importe: 500, concepto: "Abono", clase: "ingreso", moneda: "MXN" })).recordId as string;
  await correr(ana, f("corregir_movimiento"), { area: a.area, movimiento: otro, version: 1, concepto: "Abono corregido", motivo: "texto" });
  await assert.rejects(correr(agente, f("deshacer_operacion"), { movimiento: otro, motivo: "ya cambió" }), falla("conflicto"));
});

test("dividir_movimiento: reparte un gasto al centavo, conserva saldo y gasto del mes, no copia la huella y se deshace entero", async () => {
  const a = await areaNueva();
  await a.crear("categorias", { nombre: "Súper", tipo: "gasto" });
  await a.crear("categorias", { nombre: "Farmacia", tipo: "gasto" });
  const m = await a.gasto(a.nomina, "Súper del barrio", "500.01", "2098-02-10", { categoria: "Súper", huella: "ticket-1" });
  const huella = (await a.leerMov(m.movimiento)).fingerprint;
  assert.ok(huella);
  const saldos = await a.saldos();
  const gasto = async () => (await correr(ana, f("resumen"), { area: a.area, campos: ["categorias"], hoy: "2098-02-20" })).gasto_mes;
  const gastoAntes = await gasto();
  const libro = await a.libro();

  // el ensayo no guarda nada
  await correr(ana, f("dividir_movimiento"), { area: a.area, movimiento: m.movimiento, version: m.version, partes: [{ monto: "380.01", categoria: "Súper" }, { monto: "120.00", categoria: "Farmacia" }], motivo: "ensayo", prueba: true });
  assert.equal(await a.libro(), libro);

  const r = await correr(ana, f("dividir_movimiento"), { area: a.area, movimiento: m.movimiento, version: m.version, partes: [{ monto: "380.01", categoria: "Súper" }, { monto: "120.00", categoria: "Farmacia", concepto: "Farmacia del súper" }], motivo: "ticket con dos cosas" });
  assert.equal(r.movimientos.length, 2);
  assert.deepEqual(r.movimientos.map((x: any) => [x.monto, x.original]), [["380.01", true], ["120.00", false]]);
  const o = await a.leerMov(m.movimiento);
  assert.deepEqual([o.data.importe, o.data.concepto, o.data.fecha, o.data.cuenta, o.fingerprint], [-38001, "Súper del barrio", "2098-02-10", a.nomina, huella]);
  const n = await a.leerMov(r.movimientos[1].movimiento);
  assert.deepEqual([n.data.importe, n.data.concepto, n.data.fecha, n.data.cuenta, n.data.clase, n.data.moneda, n.fingerprint], [-12000, "Farmacia del súper", "2098-02-10", a.nomina, "gasto", "MXN", null]);
  assert.deepEqual(await a.saldos(), saldos);
  assert.deepEqual(await gasto(), gastoAntes);

  // se deshace entero con su lote
  assert.equal((await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "mejor así" })).deshechos, 2);
  assert.equal((await a.leerMov(m.movimiento)).data.importe, -50001);
  assert.deepEqual(await a.saldos(), saldos);
  assert.equal((await a.leerMov(r.movimientos[1].movimiento)).data.importe, -12000);
  const vivos = await withActor(pool, ana, (tx) => tx.query("select archived from records where id = $1", [r.movimientos[1].movimiento]));
  assert.equal(vivos.rows[0].archived, true);
});

test("dividir_movimiento: suma exacta, partes válidas, versión y permisos; nada queda a medias", async () => {
  const a = await areaNueva();
  await a.crear("categorias", { nombre: "Súper", tipo: "gasto" });
  await a.crear("categorias", { nombre: "Farmacia", tipo: "gasto" });
  const m = await a.gasto(a.nomina, "Súper", "500.00", "2098-02-10");
  const dividir = (actor: Actor, partes: unknown[], extra: object = {}) => correr(actor, f("dividir_movimiento"), { area: a.area, movimiento: m.movimiento, version: m.version, partes, motivo: "prueba", ...extra });
  const parte = (monto: string, categoria = "Súper") => ({ monto, categoria });
  const libro = await a.libro();
  await assert.rejects(dividir(ana, [parte("380.00"), parte("119.99")]), falla("invalido", /suman 499\.99.*faltan 0\.01/));
  await assert.rejects(dividir(ana, [parte("380.00"), parte("120.01")]), falla("invalido", /sobran 0\.01/));
  await assert.rejects(dividir(ana, [parte("500.00"), parte("0")]), falla("invalido", /mayor que cero/));
  await assert.rejects(dividir(ana, [parte("500.00")]), (e) => e instanceof Error);
  await assert.rejects(dividir(ana, Array.from({ length: 11 }, () => parte("1.00"))), (e) => e instanceof Error);
  await assert.rejects(dividir(ana, [parte("380.00"), parte("120.00", "Inexistente")]), falla("no_existe"));
  await assert.rejects(dividir(ana, [parte("380.00"), parte("120.00")], { version: 9 }), falla("conflicto"));
  assert.equal(await a.libro(), libro);
  assert.equal((await a.leerMov(m.movimiento)).data.importe, -50000);
  const lector = await a.llave("read");
  await assert.rejects(dividir(lector, [parte("380.00"), parte("120.00")]), falla("sin_permiso"));
  const agente = await a.llave("write");
  const ok = await dividir(agente, [parte("0.01"), parte("100.00", "Farmacia"), parte("399.99")]);
  assert.equal(ok.movimientos.length, 3);
  assert.equal((await a.saldos())["Nómina"], "49500.00");
});

test("dividir_movimiento: rechaza traspasos, pagos, compras a meses, nómina, cargos fijos, ingresos esperados y archivados", async () => {
  const a = await areaNueva();
  await a.crear("categorias", { nombre: "Súper", tipo: "gasto" });
  const partes = [{ monto: "1.00", categoria: "Súper" }, { monto: "1.00", categoria: "Súper" }];
  const intenta = (movimiento: string, version = 1) => correr(ana, f("dividir_movimiento"), { area: a.area, movimiento, version, partes, motivo: "prueba" });
  const t = await correr(ana, f("registrar_traspaso"), { area: a.area, de: "Nómina", a: "Efectivo", monto: "2.00", motivo: "prueba" });
  await assert.rejects(intenta(t.movimientos[0].movimiento), falla("invalido", /no se divide/));
  const p = await correr(ana, f("pagar_tarjeta"), { area: a.area, tarjeta: "Azul", de: "Nómina", monto: "2.00", motivo: "prueba" });
  await assert.rejects(intenta(p.movimientos[0].movimiento), falla("invalido", /no se divide/));
  const c = await correr(ana, f("registrar_compra_a_meses"), { area: a.area, tarjeta: "Azul", concepto: "Tele", monto: "300.00", meses: 3, fecha: "2098-02-10", motivo: "prueba" });
  await assert.rejects(intenta(c.compra), falla("invalido", /no se divide/));
  const fijo = await a.crear("recurrentes", { nombre: "Luz", monto: 200, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2098-03-15", cuenta: a.nomina });
  const rf = await correr(ana, f("registrar_recurrente"), { area: a.area, recurrente: fijo.recordId, version: fijo.record.version, motivo: "prueba" });
  await assert.rejects(intenta(rf.movimiento), falla("invalido", /no se divide/));
  const nomina = (await a.crear("movimientos", { cuenta: a.nomina, fecha: "2098-01-11", importe: 500, concepto: "Nómina", clase: "ingreso", moneda: "MXN", bruto: 600, retencion: 100 })).recordId as string;
  await assert.rejects(intenta(nomina), falla("invalido", /nómina/));
  const m = await a.gasto(a.nomina, "Café", "2.00", "2098-02-10");
  await correr(ana, f("deshacer_operacion"), { movimiento: m.movimiento, motivo: "no era" });
  await assert.rejects(intenta(m.movimiento), falla("no_existe"));
});
