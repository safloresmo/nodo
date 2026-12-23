import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, type Tx, applyChange, createPool, undo, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction, solicitudesPendientes } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Las pruebas de aceptación de la Fase 3: base real, pesos MXN, cifras inventadas.
// Lo genérico (archivar un lado, crear un registro suelto) se hace con applyChange: es la misma puerta que
// usan las acciones del núcleo, y la base impone las reglas sin saber quién escribe.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let personal = "";
let finanzas = "";
let colecciones: Record<string, string> = {};
const ids: Record<string, string> = {};

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const fn = (nombre: string) => `finanzas.${nombre}`;

async function resumen(area = finanzas, hoy = "2026-12-13", actor = ana) {
  return correr(actor, fn("resumen"), { area, hoy });
}
const saldoDe = async (nombre: string, area = finanzas, actor = ana): Promise<string> => (await resumen(area, "2026-12-13", actor)).cuentas.find((c: any) => c.nombre === nombre).saldo;
const libro = (tx: Tx, where: string, params: unknown[]) => tx.query(`select id, action, actor_user_id, key_id, reason, batch, undoes from ledger where ${where} order by id`, params).then((r) => r.rows);
const filasDelLibro = async (area: string) => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from ledger where area_id = $1", [area]))).rows[0].n);

async function areaConCuentas(actor: Actor, espacio: string, nombre: string) {
  const { area, colecciones: cols } = await correr(actor, fn("crear_finanzas"), { espacio, nombre, motivo: "mis cuentas" });
  const cuenta = (datos: object) => withActor(pool, actor, (tx) => applyChange(tx, { collectionId: cols.cuentas, change: { kind: "create", data: datos as Record<string, unknown> }, reason: "cuenta de prueba", unit: "centavos" })).then((r) => r.recordId);
  return { area: area as string, cols: cols as Record<string, string>, cuenta };
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    personal = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  const f = await areaConCuentas(ana, personal, "Finanzas");
  finanzas = f.area;
  colecciones = f.cols;
  ids.nomina = await f.cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  ids.efectivo = await f.cuenta({ nombre: "Efectivo", clase: "efectivo", moneda: "MXN" });
  ids.azul = await f.cuenta({ nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25, terminaciones: ["4242"] });
  ids.comida = (await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.categorias!, change: { kind: "create", data: { nombre: "Comida", clave: "comida", tipo: "gasto" } }, reason: "categoría", unit: "centavos" }))).recordId;
  for (const [cuenta, saldo] of [["Nómina", "10000.00"], ["Efectivo", "500.00"], ["Azul", "-2000.00"]]) {
    await correr(ana, fn("saldo_inicial"), { area: finanzas, cuenta, saldo, fecha: "2026-11-30", motivo: "punto de partida" });
  }
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("punto de partida: disponible 10,500.00, deuda 2,000.00, neto 8,500.00", async () => {
  const r = await resumen();
  assert.deepEqual(r.por_moneda.MXN, { disponible: "10500.00", inversiones: "0.00", deuda: "2000.00", a_favor: "0.00", tienes: "10500.00", neto: "8500.00", gasto_mes: "0.00", ingreso_mes: "0.00" });
  assert.deepEqual(r.cuentas.map((c: any) => [c.nombre, c.saldo]), [["Efectivo", "500.00"], ["Nómina", "10000.00"], ["Azul", "-2000.00"]]);
  // un saldo inicial solo arranca una cuenta sin movimientos
  await assert.rejects(correr(ana, fn("saldo_inicial"), { area: finanzas, cuenta: "Nómina", saldo: "1.00", motivo: "otra vez" }), falla("invalido", /ya tiene movimientos/));
});

test("1-4. traspaso, pago de tarjeta y compra a meses con las cifras del plan, y cada uno se deshace al centavo", async () => {
  const antesDelLibro = await filasDelLibro(finanzas);

  // 1. traspaso
  const t = await correr(ana, fn("registrar_traspaso"), { area: finanzas, de: "Nómina", a: "Efectivo", monto: "1500.00", fecha: "2026-12-01", motivo: "saco efectivo" });
  assert.deepEqual(t.movimientos.map((m: any) => m.importe), ["-1500.00", "1500.00"]);
  assert.deepEqual(t.saldos.map((s: any) => s.saldo), ["8500.00", "2000.00"]);
  let r = await resumen();
  assert.equal(r.por_moneda.MXN.disponible, "10500.00");
  assert.equal(r.por_moneda.MXN.gasto_mes, "0.00");
  const lados = (await withActor(pool, ana, (tx) => tx.query("select data from records where data->>'operacion' = $1", [t.operacion]))).rows.map((x) => x.data);
  assert.deepEqual(lados.map((d) => d.importe).sort((a, b) => a - b), [-150000, 150000]);

  // 2. pago de tarjeta
  const p = await correr(ana, fn("pagar_tarjeta"), { area: finanzas, de: "Nómina", tarjeta: "Azul", monto: "2000.00", fecha: "2026-12-10", motivo: "pago de la tarjeta" });
  assert.deepEqual(p.saldos.map((s: any) => s.saldo), ["6500.00", "0.00"]);
  r = await resumen();
  assert.deepEqual([r.por_moneda.MXN.disponible, r.por_moneda.MXN.deuda, r.por_moneda.MXN.neto, r.por_moneda.MXN.gasto_mes], ["8500.00", "0.00", "8500.00", "0.00"]);

  // 3. compra a meses
  const c = await correr(ana, fn("registrar_compra_a_meses"), { area: finanzas, tarjeta: "Azul", monto: "1000.00", meses: 3, concepto: "Laptop", fecha: "2026-12-12", motivo: "compra a meses" });
  assert.equal(c.saldo, "-1000.00");
  assert.deepEqual(c.cuotas.map((q: any) => [q.fecha, q.monto]), [["2027-01-25", "333.34"], ["2027-02-25", "333.33"], ["2027-03-25", "333.33"]]);
  r = await resumen();
  assert.deepEqual([r.por_moneda.MXN.neto, r.por_moneda.MXN.gasto_mes], ["7500.00", "1000.00"]);
  const tarjeta = (await correr(ana, fn("resumen"), { area: finanzas, hoy: "2027-01-10", campos: ["tarjetas"] })).tarjetas[0];
  assert.equal(tarjeta.proximo_pago, "2027-01-25");
  assert.equal(tarjeta.estado_de_cuenta.a_pagar, "333.34");
  // todas las cifras del estado de cuenta salen en pesos, ninguna en centavos crudos
  for (const k of ["anterior", "despues_del_corte", "cuotas", "cargos", "pagos"]) assert.equal(typeof tarjeta.estado_de_cuenta[k], "string", k);
  assert.equal(tarjeta.estimado, true);
  // «Lo que vence»: las cuotas de los 30 días, y la de mañana en la de 7
  const vence = (await correr(ana, fn("resumen"), { area: finanzas, hoy: "2027-01-24", campos: ["vence"] })).vence;
  assert.deepEqual(vence.map((v: any) => [v.concepto, v.monto]), [["Cuota 1/3 · Laptop", "333.34"]]);

  // 4. deshacer en orden inverso
  const compra = (await withActor(pool, ana, (tx) => tx.query("select id from records where data->>'operacion' = $1 and data->>'clase' = 'compra_meses'", [c.operacion]))).rows[0].id;
  const d1 = await correr(ana, fn("deshacer_operacion"), { movimiento: compra, motivo: "no era a meses" });
  assert.equal(d1.deshechos, 4);
  assert.equal(await saldoDe("Azul"), "0.00");
  assert.equal((await resumen()).por_moneda.MXN.gasto_mes, "0.00");
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from records where collection_id = $1 and not archived", [colecciones.cuotas]))).rows[0].n, "0");
  await correr(ana, fn("deshacer_operacion"), { movimiento: p.movimientos[0].movimiento, motivo: "pago equivocado" });
  assert.equal(await saldoDe("Nómina"), "8500.00");
  assert.equal(await saldoDe("Azul"), "-2000.00");
  await correr(ana, fn("deshacer_operacion"), { movimiento: t.movimientos[1].movimiento, motivo: "traspaso equivocado" });
  assert.deepEqual([await saldoDe("Nómina"), await saldoDe("Efectivo"), await saldoDe("Azul")], ["10000.00", "500.00", "-2000.00"]);

  // el libro: 8 altas y 8 renglones inversos, todos con autor y motivo
  const operaciones = [t.operacion, p.operacion, c.operacion];
  const filas = await withActor(pool, ana, (tx) => libro(tx, "batch = any($1::uuid[])", [operaciones]));
  assert.equal(filas.filter((f) => f.action === "create").length, 8);
  const inversos = await withActor(pool, ana, (tx) => libro(tx, "undoes = any($1::uuid[])", [filas.map((f) => f.id)]));
  assert.equal(inversos.length, 8);
  assert.ok([...filas, ...inversos].every((f) => f.actor_user_id === ana.userId && f.reason.length > 0));
  assert.equal(await filasDelLibro(finanzas), antesDelLibro + 16);
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from ledger where undoes is not null and batch is null and area_id = $1", [finanzas]))).rows[0].n, "8");

  // deshacer la misma operación dos veces no vuelve a mover nada
  await assert.rejects(correr(ana, fn("deshacer_operacion"), { movimiento: t.movimientos[0].movimiento, motivo: "otra vez" }), falla("conflicto"));
});

test("4b. deshacer el traspaso antes que los demás funciona; deshacer una compra ya pagada en parte deja saldo a favor y validar lo avisa", async () => {
  const t = await correr(ana, fn("registrar_traspaso"), { area: finanzas, de: "Nómina", a: "Efectivo", monto: "100.00", fecha: "2026-12-02", motivo: "prueba" });
  const deuda = await correr(ana, fn("pagar_tarjeta"), { area: finanzas, de: "Nómina", tarjeta: "Azul", monto: "2000.00", fecha: "2026-12-10", motivo: "salda la tarjeta" });
  const c = await correr(ana, fn("registrar_compra_a_meses"), { area: finanzas, tarjeta: "Azul", monto: "1000.00", meses: 3, concepto: "Laptop", fecha: "2026-12-12", motivo: "compra a meses" });
  const cuota = await correr(ana, fn("pagar_tarjeta"), { area: finanzas, de: "Nómina", tarjeta: "Azul", monto: "333.34", fecha: "2027-01-20", motivo: "pago de la cuota" });
  await correr(ana, fn("deshacer_operacion"), { movimiento: t.movimientos[0].movimiento, motivo: "el traspaso primero" });
  assert.equal(await saldoDe("Efectivo"), "500.00");
  const compra = (await withActor(pool, ana, (tx) => tx.query("select id from records where data->>'operacion' = $1 and data->>'clase' = 'compra_meses'", [c.operacion]))).rows[0].id;
  await correr(ana, fn("deshacer_operacion"), { movimiento: compra, motivo: "la compra se canceló" });
  assert.equal(await saldoDe("Azul"), "333.34");
  const v = await correr(ana, fn("validar"), { area: finanzas });
  assert.deepEqual(v.errores, []);
  assert.ok(v.avisos.some((a: any) => /«Azul» tiene saldo a favor \(333\.34\)/.test(a.mensaje)));
  // se deja el estado de arranque para lo que sigue
  await correr(ana, fn("deshacer_operacion"), { movimiento: cuota.movimientos[0].movimiento, motivo: "limpio" });
  await correr(ana, fn("deshacer_operacion"), { movimiento: deuda.movimientos[0].movimiento, motivo: "limpio" });
  assert.deepEqual([await saldoDe("Nómina"), await saldoDe("Azul")], ["10000.00", "-2000.00"]);
});

test("4c. por la puerta genérica: archivar un solo lado o cambiarlo a otro monto se rechaza y no mueve nada", async () => {
  const t = await correr(ana, fn("registrar_traspaso"), { area: finanzas, de: "Nómina", a: "Efectivo", monto: "1500.00", fecha: "2026-12-01", motivo: "prueba" });
  const [lado1, lado2] = t.movimientos;
  const antes = await filasDelLibro(finanzas);
  const generico = (recordId: string, version: number, change: any) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.movimientos!, recordId, change, reason: "por la puerta genérica", unit: "pesos" }));
  await assert.rejects(generico(lado1.movimiento, lado1.version, { kind: "archive", version: lado1.version }), falla("invalido", /deshacer_operacion/));
  await assert.rejects(generico(lado2.movimiento, lado2.version, { kind: "update", patch: { importe: "1400.00" }, version: lado2.version }), falla("invalido", /sumar cero/));
  // deshacer con el renglón del libro de un solo lado tampoco
  const renglon = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1 and action = 'create'", [lado1.movimiento]))).rows[0].id;
  await assert.rejects(withActor(pool, ana, (tx) => undo(tx, renglon, "un solo lado")), falla("invalido", /deshacer_operacion/));
  assert.equal(await saldoDe("Nómina"), "8500.00");
  assert.equal(await saldoDe("Efectivo"), "2000.00");
  assert.equal(await filasDelLibro(finanzas), antes);
  await correr(ana, fn("deshacer_operacion"), { movimiento: lado1.movimiento, motivo: "limpio" });
  assert.equal(await saldoDe("Nómina"), "10000.00");
});

test("2.4. el monto de un gasto suelto se corrige editándolo, y el saldo sigue la suma", async () => {
  const g = await correr(ana, fn("registrar_movimiento"), { area: finanzas, cuenta: "Efectivo", monto: "80.00", concepto: "Café", fecha: "2026-12-03", motivo: "gasto" });
  assert.equal(g.saldo, "420.00");
  await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.movimientos!, recordId: g.movimiento, change: { kind: "update", patch: { importe: "-95.00" }, version: g.version }, reason: "era 95", unit: "pesos" }));
  assert.equal(await saldoDe("Efectivo"), "405.00");
  // un gasto suelto se archiva y el saldo vuelve a donde estaba
  const v = (await withActor(pool, ana, (tx) => tx.query("select version from records where id = $1", [g.movimiento]))).rows[0].version;
  await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.movimientos!, recordId: g.movimiento, change: { kind: "archive", version: v }, reason: "limpio" }));
  assert.equal(await saldoDe("Efectivo"), "500.00");
});

test("5. dos personas a la vez en «Casa»: cada una escribe sin pisar a la otra", async () => {
  const casa = await withActor(pool, ana, async (tx) => (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws as string);
  const f = await areaConCuentas(ana, casa, "Finanzas de la casa");
  await withActor(pool, ana, async (tx) => {
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [casa, beto.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [f.area, casa, beto.userId]);
  });
  await f.cuenta({ nombre: "Gastos casa", clase: "corriente", moneda: "MXN" });
  await correr(ana, fn("saldo_inicial"), { area: f.area, cuenta: "Gastos casa", saldo: "3000.00", motivo: "arranque" });

  // el cruce se fuerza: las dos transacciones escriben antes de que cualquiera confirme
  const accion = registro.get(fn("registrar_movimiento"))!;
  let escribieron = 0;
  const gasto = (actor: Actor, monto: string, concepto: string) => withActor(pool, actor, async (tx) => {
    const r = await accion.ejecutar!({ tx, userId: actor.userId }, accion.entrada.parse({ area: f.area, cuenta: "Gastos casa", monto, concepto, motivo: "gasto de la casa" }));
    escribieron++;
    while (escribieron < 2) await new Promise((x) => setTimeout(x, 20));
    return r;
  });
  const resultados = await Promise.allSettled([gasto(ana, "450.00", "Súper"), gasto(beto, "300.00", "Gas")]);
  assert.deepEqual(resultados.map((r) => r.status), ["fulfilled", "fulfilled"]);
  assert.equal(await saldoDe("Gastos casa", f.area), "2250.00");
  const autores = (await withActor(pool, ana, (tx) => tx.query("select p.username, l.after->'data'->>'concepto' as c from ledger l join profiles p on p.user_id = l.actor_user_id where l.area_id = $1 and l.after->'data'->>'concepto' in ('Súper','Gas') order by 2", [f.area]))).rows;
  assert.deepEqual(autores.map((a) => [a.c, a.username]), [["Gas", "beto"], ["Súper", "ana"]]);

  // «Registrar» un cargo fijo con la misma versión: uno pasa y el otro recibe conflicto sin dejar movimiento
  const cuentaCasa = (await resumen(f.area)).cuentas[0].cuenta;
  const rec = await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: f.cols.recurrentes!, change: { kind: "create", data: { nombre: "Luz", monto: "600.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-15", cuenta: cuentaCasa, estado: "activo" } }, reason: "cargo fijo", unit: "pesos" }));
  const registrar = (actor: Actor) => correr(actor, fn("registrar_recurrente"), { area: f.area, recurrente: rec.recordId, version: rec.record.version, motivo: "registrar la luz" });
  const dos = await Promise.allSettled([registrar(ana), registrar(beto)]);
  assert.deepEqual(dos.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.ok(falla("conflicto")((dos.find((r) => r.status === "rejected") as PromiseRejectedResult).reason));
  assert.equal(await saldoDe("Gastos casa", f.area), "1650.00");
  const movs = (await withActor(pool, ana, (tx) => tx.query("select count(*) as n from records where area_id = $1 and data->>'concepto' = 'Luz' and collection_id = $2", [f.area, f.cols.movimientos]))).rows[0].n;
  assert.equal(movs, "1");
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select data->>'siguiente_fecha' as f from records where id = $1", [rec.recordId]))).rows[0].f, "2027-01-15");

  // el mismo gasto desde dos teléfonos con la misma huella: uno crea y el otro es un repetido
  const telefono = (actor: Actor) => correr(actor, fn("registrar_movimiento"), { area: f.area, cuenta: "Gastos casa", monto: "120.00", concepto: "Tortillas", huella: "casa-0042", motivo: "desde el teléfono" });
  const tel = await Promise.all([telefono(ana), telefono(beto)]);
  assert.deepEqual(tel.map((t) => t.repetido).sort(), [false, true]);
  assert.equal(await saldoDe("Gastos casa", f.area), "1530.00");

  // con solo leer, Beto no escribe
  await withActor(pool, ana, (tx) => tx.query("update area_grants set level = 'read' where area_id = $1 and user_id = $2", [f.area, beto.userId]));
  const antes = await filasDelLibro(f.area);
  await assert.rejects(correr(beto, fn("registrar_movimiento"), { area: f.area, cuenta: "Gastos casa", monto: "1.00", concepto: "No", motivo: "m" }), falla("sin_permiso"));
  assert.equal(await filasDelLibro(f.area), antes);
  assert.equal(await saldoDe("Gastos casa", f.area, beto), "1530.00");
});

test("6. un agente con llave de datos solo en Finanzas", async () => {
  const llave = async (nombre: string, nivel: string): Promise<Actor> =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nombre, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, finanzas, personal, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  const atajo = await llave("atajo", "write");
  const entrada = { area: finanzas, cuenta: "Efectivo", monto: "120.50", concepto: "Tacos", categoria: "Comida", fecha: "2026-12-13", huella: "atajo-001", motivo: "gasto desde el atajo" };

  const hecho = await correr(atajo, fn("registrar_movimiento"), entrada);
  assert.equal(hecho.importe, "-120.50");
  assert.equal(hecho.saldo, "379.50");
  const dato = (await withActor(pool, ana, (tx) => tx.query("select data, app.key_label(l.key_id) as llave, p.name from records r join ledger l on l.target_id = r.id join profiles p on p.user_id = l.actor_user_id where r.id = $1 and l.action = 'create'", [hecho.movimiento]))).rows[0];
  assert.equal(dato.data.importe, -12050);
  assert.equal(`${dato.llave} · ${dato.name}`, "atajo · Ana");

  // la misma llamada otra vez
  const otra = await correr(atajo, fn("registrar_movimiento"), entrada);
  assert.equal(otra.repetido, true);
  assert.equal(await saldoDe("Efectivo"), "379.50");

  // un ensayo: responde el saldo, no deja renglón
  const antes = await filasDelLibro(finanzas);
  const ensayo = await correr(atajo, fn("registrar_movimiento"), { ...entrada, huella: "atajo-002", monto: "100.00", concepto: "Ensayo", prueba: true });
  assert.equal(ensayo.saldo, "279.50");
  assert.equal(ensayo.prueba, true);
  assert.equal(await filasDelLibro(finanzas), antes);
  assert.equal(await saldoDe("Efectivo"), "379.50");

  // 6,000.00 de Nómina pide la aprobación de una persona: el agente no puede dársela él mismo
  const grande = { area: finanzas, cuenta: "Nómina", monto: "6000.00", concepto: "Anticipo", motivo: "un gasto grande" };
  const pedido = await correr(atajo, fn("registrar_movimiento"), grande).then(() => assert.fail("debió pedir confirmación"), (e) => e);
  assert.ok(falla("invalido", /necesita que una persona la apruebe/)(pedido));
  const solicitud = pedido.detail.solicitud as string;
  assert.ok(solicitud);
  assert.equal(pedido.detail.confirmacion, undefined, "el agente no recibe un código que le sirva");
  assert.equal(await saldoDe("Nómina"), "10000.00");
  // ni repitiéndola ni con el código por delante (la acción de aprobar es del núcleo y no se ofrece a agentes)
  await assert.rejects(correr(atajo, fn("registrar_movimiento"), grande), falla("invalido", /necesita que una persona/));
  await assert.rejects(correr(atajo, fn("registrar_movimiento"), { ...grande, confirmacion: solicitud }), falla("invalido", /necesita que una persona/));
  assert.equal(await saldoDe("Nómina"), "10000.00");
  // la persona la ve y la aprueba; vale para esa llamada exacta, de esa llave, una sola vez
  assert.deepEqual((await withActor(pool, ana, solicitudesPendientes)).map((p) => [p.solicitud, p.monto]), [[solicitud, 600000]]);
  assert.equal(await withActor(pool, beto, (tx) => aprobarSolicitud(tx, solicitud)), false, "ni otra persona");
  assert.equal(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, solicitud)), true);
  await assert.rejects(correr(atajo, fn("registrar_movimiento"), { ...grande, monto: "6001.00" }), falla("invalido", /necesita que una persona/), "otra entrada no está aprobada");
  await correr(atajo, fn("registrar_movimiento"), grande);
  assert.equal(await saldoDe("Nómina"), "4000.00");
  await assert.rejects(correr(atajo, fn("registrar_movimiento"), { ...grande, huella: "otra" }), falla("invalido", /necesita que una persona/));
  // la persona, en cambio, confirma ella misma con el código de siempre (el diálogo de la web)
  const suyo = await correr(ana, fn("registrar_movimiento"), { ...grande, monto: "7000.00" }).then(() => assert.fail("debió pedir confirmación"), (e) => e);
  assert.ok(falla("invalido", /pide confirmación/)(suyo));
  await assert.rejects(correr(ana, fn("registrar_movimiento"), { ...grande, monto: "7001.00", confirmacion: suyo.detail.confirmacion }), falla("invalido", /pide confirmación/));

  // lo que un agente no puede
  await assert.rejects(correr(atajo, fn("ajustar_saldo"), { area: finanzas, cuenta: "Nómina", saldo_real: "1.00", motivo: "m" }), falla("sin_permiso"));
  const lector = await llave("lector", "read");
  await assert.rejects(correr(lector, fn("registrar_movimiento"), { ...entrada, huella: "x" }), falla("sin_permiso"));
  assert.equal((await correr(lector, fn("resumen"), { area: finanzas, campos: ["por_moneda"] })).por_moneda.MXN.disponible, "4379.50");

  // un registro suelto que apunta a la cuenta de otra área
  const ajena = (await withActor(pool, ana, async (tx) => {
    const ws = (await tx.query("select app.create_workspace('Otro') as ws")).rows[0].ws;
    return ws as string;
  }));
  const o = await areaConCuentas(ana, ajena, "Ajena");
  const cuentaAjena = await o.cuenta({ nombre: "Ajena", clase: "corriente", moneda: "MXN" });
  // con la llave, la vía genérica ya ni llega a la relación (0016: movimientos es «solo módulo»); la regla de la relación se prueba
  // como lo hace una acción del módulo, que fija su nombre en la transacción
  const suelto = (modulo: string) => withActor(pool, atajo, async (tx) => {
    await tx.query("select set_config('nodo.module', $1, true)", [modulo]);
    return applyChange(tx, { collectionId: colecciones.movimientos!, change: { kind: "create", data: { fecha: "2026-12-13", cuenta: cuentaAjena, importe: -100, moneda: "MXN", concepto: "ajena", clase: "gasto" } }, reason: "genérico", unit: "centavos" });
  });
  await assert.rejects(suelto("finanzas"), falla("invalido", /otra área/));
  await assert.rejects(suelto("nucleo"), falla("sin_permiso", /solo el módulo «finanzas»/));

  // Ana deshace desde la web (por el renglón del libro) el gasto del agente; el de 6,000 sigue vivo
  const renglon = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1 and action = 'create'", [hecho.movimiento]))).rows[0].id;
  await withActor(pool, ana, (tx) => undo(tx, renglon, "el taco no fue mío"));
  assert.equal(await saldoDe("Efectivo"), "500.00");
  assert.equal(await saldoDe("Nómina"), "4000.00");
});

test("el aviso del teléfono cae en «por confirmar»; acomodarlo es una operación que se deshace", async () => {
  const aviso = { area: finanzas, comercio: "OXXO", monto: "45.00", terminacion: "4242", motivo: "aviso del teléfono" };
  const a1 = await correr(ana, fn("registrar_pago"), aviso);
  assert.equal(a1.cuenta_sugerida, "Azul");
  const repetido = await correr(ana, fn("registrar_pago"), aviso);
  assert.equal(repetido.repetido, true);
  assert.equal(repetido.pago, a1.pago);
  const hecho = await correr(ana, fn("acomodar_pago"), { area: finanzas, pago: a1.pago, version: a1.version, categoria: "Comida", motivo: "acomodo el aviso" });
  assert.equal(hecho.importe, "-45.00");
  assert.equal(await saldoDe("Azul"), "-2045.00");
  assert.equal((await correr(ana, fn("resumen"), { area: finanzas, campos: ["por_confirmar"] })).por_confirmar.length, 0);
  await correr(ana, fn("deshacer_operacion"), { movimiento: hecho.movimiento, motivo: "no era mío" });
  assert.equal(await saldoDe("Azul"), "-2000.00");
  assert.equal((await correr(ana, fn("resumen"), { area: finanzas, campos: ["por_confirmar"] })).por_confirmar.length, 1);
});

test("el aviso de Android se lee del texto y el del iPhone sugiere la cuenta por el nombre de la tarjeta", async () => {
  const android = await correr(ana, fn("registrar_pago"), { area: finanzas, titulo: "Google Wallet", texto: "Compraste $1,234.50 en OXXO Centro con tu tarjeta ••4242", motivo: "aviso del teléfono" });
  assert.equal(android.cuenta_sugerida, "Azul");
  const iphone = await correr(ana, fn("registrar_pago"), { area: finanzas, comercio: "Starbucks", monto: "$89.00", tarjeta: "Nómina", motivo: "aviso del teléfono" });
  assert.equal(iphone.cuenta_sugerida, "Nómina");
  const avisos = (await correr(ana, fn("resumen"), { area: finanzas, campos: ["por_confirmar"] })).por_confirmar;
  assert.ok(avisos.some((p: { concepto: string; monto: string }) => p.concepto === "OXXO Centro" && p.monto === "1234.50"));
  assert.equal(avisos.find((p: { pago: string }) => p.pago === iphone.pago).cuenta_sugerida, "Nómina");
  const hecho = await correr(ana, fn("acomodar_pago"), { area: finanzas, pago: iphone.pago, version: iphone.version, motivo: "acomodo el aviso" });
  assert.equal(hecho.importe, "-89.00");
  await correr(ana, fn("deshacer_operacion"), { movimiento: hecho.movimiento, motivo: "era prueba" });
  await assert.rejects(correr(ana, fn("registrar_pago"), { area: finanzas, comercio: "Sin monto", monto: "", motivo: "aviso del teléfono" }), falla("invalido", /sin monto/));
});

test("metas: aportar y retirar no mueven dinero, y lo guardado no queda negativo", async () => {
  await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.metas!, change: { kind: "create", data: { nombre: "Viaje", objetivo: "5000.00", moneda: "MXN" } }, reason: "meta", unit: "pesos" }));
  assert.equal((await correr(ana, fn("aportar_meta"), { area: finanzas, meta: "Viaje", monto: "800.00", motivo: "ahorro" })).guardado, "800.00");
  assert.equal((await correr(ana, fn("retirar_meta"), { area: finanzas, meta: "Viaje", monto: "300.00", motivo: "uso" })).guardado, "500.00");
  await assert.rejects(correr(ana, fn("retirar_meta"), { area: finanzas, meta: "Viaje", monto: "500.01", motivo: "de más" }), falla("invalido", /negativo/));
  assert.equal((await correr(ana, fn("resumen"), { area: finanzas, campos: ["metas"] })).metas[0].guardado, "500.00");
  assert.equal(await saldoDe("Nómina"), "4000.00");
});

test("recategorizar cambia varios movimientos en una operación y la persona nunca pasa de $5,000 sin confirmar un traspaso", async () => {
  const hechos = [];
  for (const c of ["Uno", "Dos"]) hechos.push(await correr(ana, fn("registrar_movimiento"), { area: finanzas, cuenta: "Efectivo", monto: "10.00", concepto: c, fecha: "2026-12-04", motivo: "gasto" }));
  const r = await correr(ana, fn("recategorizar"), { area: finanzas, movimientos: hechos.map((h) => ({ registro: h.movimiento, version: h.version })), categoria: "comida", motivo: "van en comida" });
  assert.equal(r.cambiados, 2);
  // una versión vieja deshace todo
  await assert.rejects(correr(ana, fn("recategorizar"), { area: finanzas, movimientos: hechos.map((h) => ({ registro: h.movimiento, version: h.version })), categoria: "comida", motivo: "otra vez" }), falla("conflicto"));
  await assert.rejects(correr(ana, fn("registrar_traspaso"), { area: finanzas, de: "Nómina", a: "Efectivo", monto: "5000.00", motivo: "grande" }), falla("invalido", /pide confirmación/));
  // el ajuste lo hace la persona, con la diferencia exacta
  const aj = await correr(ana, fn("ajustar_saldo"), { area: finanzas, cuenta: "Efectivo", saldo_real: "470.00", motivo: "cuadro contra el banco" });
  assert.equal(aj.saldo, "470.00");
});
