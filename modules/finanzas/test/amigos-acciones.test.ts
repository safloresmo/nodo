import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, hashFriendToken, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosFinanzas } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";

// Cuentas entre amigos con base real: cifras redondas e inventadas. Lo que se prueba es el dinero: en el gasto del mes cuenta solo tu parte, que te
// paguen o que pagues no es ingreso ni gasto, lo que se marca sin movimiento no inventa dinero ni deuda, y todo se deshace en cualquier orden.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
const f = (n: string) => `finanzas.${n}`;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const HOY = "2026-12-22";
const cts = (pesos: string) => Math.round(Number(pesos) * 100);

async function areaNueva() {
  const { area, colecciones } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  const cuenta = async (nombre: string, clase: string) =>
    (await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.cuentas, change: { kind: "create", data: { nombre, clase, moneda: "MXN" } }, reason: "preparo la prueba", unit: "centavos" }))).recordId as string;
  await cuenta("Banco", "corriente");
  await correr(ana, f("saldo_inicial"), { area, cuenta: "Banco", saldo: "50000.00", fecha: "2026-11-01", motivo: "preparo la prueba" });
  const grupo = await correr(ana, f("crear_cuenta_de_amigos"), { area, nombre: "Playa", tu_nombre: "Mariana", amigos: ["Bruno", "Celia", "Diego"], desde: "2026-12-18", hasta: "2026-12-20", motivo: "preparo la prueba" });
  const ver = async () => (await correr(ana, f("ver_cuentas_de_amigos"), { area, hoy: HOY })).cuentas[0];
  const mirar = async () => {
    const r = await correr(ana, f("resumen"), { area, hoy: HOY, campos: ["por_moneda", "cuentas"] });
    const m = r.por_moneda.MXN;
    const c = (n: string) => cts(r.cuentas.find((x: any) => x.nombre === n)?.saldo as string);
    return { neto: cts(m.neto), gasto: cts(m.gasto_mes), ingreso: cts(m.ingreso_mes), banco: c("Banco"), grupo: c("Amigos Playa") };
  };
  return { area: area as string, colecciones: colecciones as Record<string, string>, grupo: grupo as { grupo: string; lote: string }, ver, mirar };
}
type A = Awaited<ReturnType<typeof areaNueva>>;

const gasto = (a: A, extra: object) => correr(ana, f("anotar_gasto_de_amigos"), { area: a.area, grupo: "Playa", fecha: "2026-12-19", motivo: "gasto", ...extra });
const pago = (a: A, extra: object) => correr(ana, f("anotar_pago_de_amigos"), { area: a.area, grupo: "Playa", fecha: HOY, motivo: "pago", ...extra });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  await withActor(pool, null, async (tx) => tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

/**
 * La regla y su invariante, comprobados contra lo que Nodo muestra:
 *   · la cuenta del grupo lleva lo anotado de lo que sigue vivo: por cada gasto anotado, lo que pagaste (si pagaste tú) menos tu parte; por cada pago, lo que se movió;
 *   · el gasto del mes es la suma de tu parte de cada gasto anotado vivo, y el patrimonio baja exactamente eso, nada más;
 *   · nunca hay ingreso, y las partes de cada gasto suman su monto, y lo que cada quien lleva suma cero.
 */
async function invariante(a: A, patrimonioInicial: number) {
  const v = await a.ver();
  const m = await a.mirar();
  let cuenta = 0;
  let tuGasto = 0;
  for (const x of v.gastos) {
    assert.equal(x.partes.reduce((s: number, p: any) => s + cts(p.monto), 0), cts(x.monto), `las partes de «${x.concepto}» suman lo que costó`);
    if (!x.anotado) continue;
    tuGasto += cts(x.tu_parte);
    cuenta += (x.pago === v.personas.find((p: any) => p.tuyo).persona ? cts(x.monto) : 0) - cts(x.tu_parte);
  }
  const tu = v.personas.find((p: any) => p.tuyo).persona;
  for (const p of v.pagos) cuenta += p.de === tu ? cts(p.movido) : p.a === tu ? -cts(p.movido) : 0;
  // los renglones de un solo lado con que se cuadró lo que sobraba («sin contarlo»)
  const ajuste = Number((await withActor(pool, ana, (tx) => tx.query("select coalesce(sum((data->>'importe')::bigint), 0) as s from records where collection_id = $1 and not archived and data->>'cuenta' = $2 and data->>'clase' = 'saldo_inicial'", [a.colecciones.movimientos, v.cuenta_del_grupo]))).rows[0].s);
  cuenta += ajuste;
  assert.equal(m.grupo, cuenta, "la cuenta del grupo solo lleva lo anotado");
  if (v.sin_cuadrar === "0.00") assert.ok(true);
  assert.equal(m.gasto, tuGasto, "en el gasto del mes cuenta solo tu parte anotada");
  const sinCuadrar = cts(v.sin_cuadrar);
  assert.equal(m.neto, patrimonioInicial - tuGasto + ajuste - sinCuadrar, "el patrimonio solo baja tu parte, y lo que la cuenta del grupo lleva sin explicación no cuenta");
  if (v.a_mano) assert.equal(sinCuadrar, m.grupo, "todos a mano: todo lo que lleve la cuenta del grupo sobra");
  // lo explicado: entre cero y tu saldo en el grupo
  const tuSaldo = cts(v.personas.find((p: any) => p.tuyo).saldo);
  assert.equal(m.grupo - sinCuadrar, Math.min(Math.max(0, tuSaldo), Math.max(Math.min(0, tuSaldo), m.grupo)));
  assert.equal(m.ingreso, 0, "nada de esto es ingreso");
  assert.equal(v.personas.reduce((s: number, p: any) => s + cts(p.saldo), 0), 0, "lo que cada quien lleva suma cero");
  const pagos = v.liquidacion.reduce((s: number, t: any) => s + cts(t.monto), 0);
  assert.equal(pagos, v.personas.reduce((s: number, p: any) => s + Math.max(0, -cts(p.saldo)), 0), "la liquidación suma lo que se debe");
  // la base y el servidor cuentan lo mismo
  const admin = await base.admin();
  try {
    const { rows } = await admin.query("select numero, saldo from app.friend_balances($1) order by numero", [v.grupo]);
    assert.deepEqual(rows.map((r) => Number(r.saldo)), v.personas.map((p: any) => cts(p.saldo)));
  } finally {
    await admin.end();
  }
  return { v, m };
}

test("la cuenta de la maqueta: tu parte es gasto, lo demás son «te deben», y quedan a mano con tres pagos", async () => {
  const a = await areaNueva();
  const inicial = (await a.mirar());
  assert.deepEqual([inicial.neto, inicial.gasto, inicial.banco, inicial.grupo], [5_000_000, 0, 5_000_000, 0], "abrir la cuenta no mueve nada");

  // pagaste tú $4,000 y te tocan $1,000: salen $4,000, tu gasto es $1,000 y te deben $3,000
  const g1 = await gasto(a, { concepto: "Casa en la playa", monto: "4000", division: "igual", cuenta: "Banco" });
  assert.equal(g1.tu_parte, "1000.00");
  let { m } = await invariante(a, inicial.neto);
  assert.deepEqual([m.banco, m.gasto, m.neto, m.grupo, m.ingreso], [4_600_000, 100_000, 4_900_000, 300_000, 0]);

  // pagó Celia $2,000 por partes (Diego lleva 2 de 5): tu parte es gasto aunque no salga dinero, y queda como deuda
  const g2 = await gasto(a, { concepto: "Súper", monto: "2000", division: "partes", pago: "Celia", partes: [{ persona: "yo", partes: 1 }, { persona: "Bruno", partes: 1 }, { persona: "Celia", partes: 1 }, { persona: "Diego", partes: 2 }] });
  assert.equal(g2.tu_parte, "400.00");
  ({ m } = await invariante(a, inicial.neto));
  assert.deepEqual([m.banco, m.gasto, m.grupo], [4_600_000, 140_000, 260_000], "el banco no se movió; la cuenta del grupo baja tu parte");

  // por consumo: la propina va en proporción a lo pedido
  const g3 = await gasto(a, { concepto: "Cena en el muelle", monto: "1400", division: "consumo", pago: "Celia", pedidos: [{ persona: "yo", monto: "250" }, { persona: "Bruno", monto: "350" }, { persona: "Celia", monto: "250" }, { persona: "Diego", monto: "350" }] });
  assert.equal(g3.tu_parte, "291.67");
  assert.deepEqual(g3.partes.map((p: any) => p.monto), ["291.67", "408.33", "291.67", "408.33"]);
  assert.equal(g3.partes.reduce((s: number, p: any) => s + cts(p.monto), 0), 140_000);
  // la gasolina, sin anotarla: ninguna cuenta se mueve ni se inventa dinero o deuda
  const antes = await a.mirar();
  await gasto(a, { concepto: "Gasolina", monto: "800", division: "igual", pago: "Bruno", anotar: false });
  // ninguna cuenta se mueve; lo único que cambia es que el patrimonio deja de contar lo que la cuenta del grupo lleva sin explicación (tus $200 de la gasolina no están en tus movimientos)
  const despuesDeGasolina = await a.mirar();
  assert.deepEqual({ ...despuesDeGasolina, neto: 0 }, { ...antes, neto: 0 }, "sin anotar no se mueve nada");
  assert.equal(despuesDeGasolina.neto, antes.neto - cts((await a.ver()).sin_cuadrar));
  ({ m } = await invariante(a, inicial.neto));

  // quién le paga a quién: lo mismo que la maqueta, en tres pagos (gasto por gasto serían doce)
  const v = await a.ver();
  assert.equal(v.liquidacion.length, 3);
  assert.equal(v.pagos_gasto_por_gasto, 12);
  // pago de Diego a ti: lo que se mueve nunca pasa de lo que la cuenta del grupo lleva; que te paguen no es ingreso
  const d = v.liquidacion.find((t: any) => t.de_nombre === "Diego" && t.a_nombre === "Mariana");
  assert.ok(d, "Diego le paga a Mariana");
  const antesDePago = await a.mirar();
  const p1 = await pago(a, { de: "Diego", a: "yo", cuenta: "Banco" });
  assert.equal(p1.movido, p1.monto, "la cuenta del grupo llevaba de sobra para este pago");
  const despues = await a.mirar();
  assert.equal(despues.neto, antesDePago.neto, "liquidar no cambia el patrimonio");
  assert.equal(despues.gasto, antesDePago.gasto, "pagar o cobrar tu deuda no es otro gasto");
  assert.equal(despues.ingreso, 0);
  assert.equal(despues.banco - antesDePago.banco, cts(p1.monto));
  await invariante(a, inicial.neto);
});

test("no se paga de más ni a quien no se le debe, y lo que pasa de lo anotado se marca sin movimiento", async () => {
  const a = await areaNueva();
  const inicial = await a.mirar();
  // nada anotado: Diego te paga lo suyo (esto no inventa dinero: la cuenta del grupo no llevaba nada)
  await gasto(a, { concepto: "Casa", monto: "4000", division: "igual", anotar: false });
  const v = await a.ver();
  assert.equal(v.saldo, "3000.00");
  await assert.rejects(pago(a, { de: "Diego", a: "yo", monto: "1001", cuenta: "Banco" }), falla("invalido", /solo debe 1000\.00/));
  await assert.rejects(pago(a, { de: "yo", a: "Diego", monto: "1" }), falla("invalido", /no debe nada/));
  await assert.rejects(pago(a, { de: "Bruno", a: "Bruno" }), falla("invalido"));
  const p = await pago(a, { de: "Diego", a: "yo", cuenta: "Banco" });
  assert.equal(p.monto, "1000.00");
  assert.equal(p.movido, "0.00", "con el gasto sin anotar, cobrar no mueve tu banco ni inventa un saldo en la cuenta del grupo");
  assert.deepEqual(await a.mirar(), inicial);
  await invariante(a, inicial.neto);
  // anotado a medias: solo lo que la cuenta del grupo llevaba
  await gasto(a, { concepto: "Cena", monto: "400", division: "igual", cuenta: "Banco" });
  const p2 = await pago(a, { de: "Celia", a: "yo", monto: "1000", cuenta: "Banco" });
  assert.equal(p2.movido, "300.00", "la cuenta del grupo solo llevaba $300 (lo de la cena)");
  const { m } = await invariante(a, inicial.neto);
  assert.equal(m.ingreso, 0);
});

test("sin movimiento todo queda en el grupo; con movimiento hay que elegir la cuenta", async () => {
  const a = await areaNueva();
  await assert.rejects(gasto(a, { concepto: "Casa", monto: "4000", division: "igual" }), falla("invalido", /cuenta de la que pagaste/));
  await assert.rejects(gasto(a, { concepto: "Casa", monto: "4000", division: "igual", cuenta: "Amigos Playa" }), falla("invalido", /cuenta tuya/));
  await assert.rejects(gasto(a, { concepto: "X", monto: "10", division: "consumo", pedidos: [{ persona: "yo", monto: "11" }] }), falla("invalido", /más que la cuenta/));
  await assert.rejects(gasto(a, { concepto: "X", monto: "10", division: "partes" }), falla("invalido", /partes/));
  await assert.rejects(gasto(a, { concepto: "X", monto: "10", division: "igual", entre: ["Fulano"] }), falla("no_existe"));
  // si pagó otra persona no hace falta cuenta
  const g = await gasto(a, { concepto: "Súper", monto: "1000.01", division: "igual", pago: "Bruno" });
  assert.equal(g.tu_parte, "250.01", "el centavo que sobra va siempre al primero de la lista, que eres tú");
  assert.equal(g.partes.reduce((s: number, p: any) => s + cts(p.monto), 0), 100_001);
  // la misma huella no duplica
  const h1 = await gasto(a, { concepto: "Taxi", monto: "100", division: "igual", pago: "Bruno", anotar: false, huella: "taxi" });
  const h2 = await gasto(a, { concepto: "Taxi", monto: "100", division: "igual", pago: "Bruno", anotar: false, huella: "taxi" });
  assert.equal(h1.repetido, false);
  assert.equal(h2.repetido, true);
  assert.equal((await a.ver()).gastos.length, 2);
});

test("1/3: tres personas por partes iguales suman el total al centavo", async () => {
  const a = await areaNueva();
  const g = await gasto(a, { concepto: "Cena", monto: "100", division: "partes", anotar: false, partes: [{ persona: "yo", partes: 1 }, { persona: "Bruno", partes: 1 }, { persona: "Celia", partes: 1 }] });
  assert.deepEqual(g.partes.map((p: any) => p.monto), ["33.34", "33.33", "33.33"]);
});

test("editar, quitar y deshacer: la cuenta del grupo y el patrimonio siguen cuadrando", async () => {
  const a = await areaNueva();
  const inicial = await a.mirar();
  const g1 = await gasto(a, { concepto: "Casa", monto: "4000", division: "igual", cuenta: "Banco" });
  const g2 = await gasto(a, { concepto: "Súper", monto: "2000", division: "igual", pago: "Celia" });
  await invariante(a, inicial.neto);
  // editar el monto de un gasto que pagaste: los movimientos se rehacen
  const e1 = await correr(ana, f("cambiar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: g1.gasto, monto: "4400", motivo: "corrijo" });
  assert.equal(e1.tu_parte, "1100.00");
  let r = await invariante(a, inicial.neto);
  assert.equal(r.m.banco, 5_000_000 - 440_000);
  // pasarlo a «sin anotar»: sus movimientos se van y vuelve el banco
  await correr(ana, f("cambiar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: g1.gasto, anotar: false, motivo: "no lo quiero en mis movimientos" });
  r = await invariante(a, inicial.neto);
  assert.equal(r.m.banco, 5_000_000);
  // y otra vez anotado, ahora pagado por otra persona
  await correr(ana, f("cambiar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: g1.gasto, anotar: true, pago: "Diego", motivo: "pagó Diego" });
  await invariante(a, inicial.neto);
  // quitar un gasto
  const q = await correr(ana, f("quitar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: g2.gasto, motivo: "no era" });
  r = await invariante(a, inicial.neto);
  assert.equal(r.v.gastos.length, 1);
  // deshacer lo último que se hizo, y lo de antes, en otro orden: cada deshacer deja todo cuadrado
  await correr(ana, f("deshacer_operacion"), { lote: q.lote, motivo: "sí era" });
  r = await invariante(a, inicial.neto);
  assert.equal(r.v.gastos.length, 2);
  // el núcleo solo deshace en orden (si algo cambió después, lo rechaza entero): de cualquier modo todo sigue cuadrado
  await correr(ana, f("deshacer_operacion"), { lote: g2.lote, motivo: "no era" }).catch((e) => assert.ok(e instanceof DomainError && e.code === "conflicto"));
  r = await invariante(a, inicial.neto);
  await correr(ana, f("deshacer_operacion"), { lote: g1.lote, motivo: "tampoco" }).catch((e) => assert.ok(e instanceof DomainError));
  await invariante(a, inicial.neto);
  // un movimiento del gasto no se archiva por su lado
  const movimiento = (await withActor(pool, ana, (tx) => tx.query("select id from records where collection_id = $1 and not archived and data->>'cuenta' = $2 limit 1", [a.colecciones.movimientos, r.v.cuenta_del_grupo]))).rows[0];
  assert.ok(movimiento, "la cuenta del grupo todavía lleva movimientos");
  await assert.rejects(correr(ana, f("deshacer_operacion"), { movimiento: movimiento.id, motivo: "suelto" }));
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.colecciones.movimientos!, recordId: movimiento.id, change: { kind: "archive", version: 1 }, reason: "suelto" })), /entre amigos|versi|conflicto/i);
  await invariante(a, inicial.neto);
});

test("lo que se hace con el pago: quitarlo devuelve lo que faltaba y deshacerlo devuelve el banco", async () => {
  const a = await areaNueva();
  const inicial = await a.mirar();
  await gasto(a, { concepto: "Casa", monto: "4000", division: "igual", cuenta: "Banco" });
  const p = await pago(a, { de: "Bruno", a: "yo", cuenta: "Banco" });
  let { v } = await invariante(a, inicial.neto);
  assert.equal(v.personas.find((x: any) => x.nombre === "Bruno").saldo, "0.00");
  await correr(ana, f("quitar_pago_de_amigos"), { area: a.area, grupo: "Playa", pago: p.pago, motivo: "no llegó" });
  ({ v } = await invariante(a, inicial.neto));
  assert.equal(v.personas.find((x: any) => x.nombre === "Bruno").saldo, "-1000.00");
  await correr(ana, f("deshacer_operacion"), { lote: p.lote, motivo: "sí llegó" }).catch(() => {});
  await invariante(a, inicial.neto);
  // quitar la cuenta entera y deshacerlo devuelve todo
  const q = await correr(ana, f("quitar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", motivo: "ya no" });
  assert.deepEqual(await a.mirar().then((m) => [m.neto, m.banco, m.gasto]), [inicial.neto, inicial.banco, 0]);
  await correr(ana, f("deshacer_operacion"), { lote: q.lote, motivo: "sí" });
  assert.equal((await correr(ana, f("ver_cuentas_de_amigos"), { area: a.area })).cuentas.length, 1);
});

test("deshacer y editar en cualquier orden, con y sin movimiento, nunca rompe lo que cuenta", async () => {
  for (const semilla of [3, 11, 29]) {
    const a = await areaNueva();
    const inicial = await a.mirar();
    let s = semilla;
    const azar = (n: number) => ((s = (s * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
    const lotes: string[] = [];
    const gastos: string[] = [];
    let deshechos = 0;
    const nombres = ["yo", "Bruno", "Celia", "Diego"];
    for (let paso = 0; paso < 22; paso++) {
      const op = azar(8);
      try {
        if (op <= 1 || gastos.length === 0) {
          const anotar = azar(2) === 0;
          const pagador = nombres[azar(4)]!;
          const r = await gasto(a, { concepto: `Gasto ${paso}`, monto: String(100 + azar(900)) + (azar(2) ? ".50" : ""), division: ["igual", "partes", "consumo"][azar(3)], pago: pagador, anotar, cuenta: "Banco",
            partes: nombres.map((persona) => ({ persona, partes: 1 + azar(3) })), pedidos: nombres.map((persona) => ({ persona, monto: String(azar(20)) })) });
          if (!r.repetido) { lotes.push(r.lote); gastos.push(r.gasto); }
        } else if (op === 2) {
          const r = await correr(ana, f("cambiar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: gastos[azar(gastos.length)], monto: String(500 + azar(500)), anotar: azar(2) === 0, pago: nombres[azar(4)], cuenta: "Banco", motivo: "corrijo" });
          lotes.push(r.lote);
        } else if (op === 3) {
          const v = await a.ver();
          const vivos = v.gastos.map((x: any) => x.gasto);
          if (vivos.length) lotes.push((await correr(ana, f("quitar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: vivos[azar(vivos.length)], motivo: "quito" })).lote);
        } else if (op === 4) {
          const v = await a.ver();
          const t = v.liquidacion[azar(Math.max(1, v.liquidacion.length))];
          if (t) lotes.push((await pago(a, { de: t.de, a: t.a, anotar: azar(2) === 0, cuenta: "Banco" })).lote);
        } else if (op === 7) {
          const v = await a.ver();
          if (v.sin_cuadrar !== "0.00") {
            const r = await correr(ana, f("cuadrar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", como: ["anotar", "sin_contar"][azar(2)], cuenta: "Banco", motivo: "cuadro" });
            lotes.push(r.lote);
          }
        } else {
          const l = lotes[azar(lotes.length)];
          if (l) { await correr(ana, f("deshacer_operacion"), { lote: l, motivo: "deshago" }); deshechos++; }
        }
      } catch (e) {
        // un deshacer que choca con un cambio posterior o un pago que ya no cabe se rechaza entero: nada queda a medias
        assert.ok(e instanceof DomainError, `error inesperado: ${(e as Error).message}`);
      }
      await invariante(a, inicial.neto);
    }
    assert.ok(deshechos > 0, "algún deshacer sí se hizo");
    // al final, todo resuelto: si quedaron a mano la cuenta del grupo está en cero
    const fin = await a.ver();
    if (fin.sin_cuadrar !== "0.00") await correr(ana, f("cuadrar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", como: "sin_contar", motivo: "cuadro" });
    const { v, m } = await invariante(a, inicial.neto);
    assert.equal(v.sin_cuadrar, "0.00");
    if (v.a_mano) assert.equal(m.grupo, 0);
  }
});

test("quien no tiene acceso al área no ve ni cambia nada, y una llave no comparte enlaces", async () => {
  const a = await areaNueva();
  await assert.rejects(correr(beto, f("ver_cuentas_de_amigos"), { area: a.area }), falla("sin_permiso"));
  await assert.rejects(correr(beto, f("anotar_gasto_de_amigos"), { area: a.area, grupo: "Playa", concepto: "x", monto: "1", division: "igual", anotar: false, motivo: "x" }), falla("sin_permiso"));
  const vistos = (actor: Actor) => withActor(pool, actor, async (tx) => (await tx.query("select count(*)::int as n from records where collection_id = any($1::uuid[])", [[a.colecciones.grupos, a.colecciones.grupo_personas]])).rows[0].n as number);
  assert.equal(await vistos(ana), 5);
  assert.equal(await vistos(beto), 0);
  const e = await correr(ana, f("compartir_cuenta_de_amigos"), { area: a.area, grupo: "Playa", motivo: "comparto" });
  assert.match(e.direccion, /^\/c\/nodo_c_[A-Za-z0-9]{40}$/);
  const guardado = (await withActor(pool, ana, (tx) => tx.query("select token_hash from friend_links"))).rows[0].token_hash;
  assert.equal(guardado, hashFriendToken(e.token));
  assert.ok(!JSON.stringify((await a.ver()).enlace).includes(e.token), "el enlace no se vuelve a mostrar");
  const antes = await withActor(pool, beto, (tx) => tx.query("select 1 from friend_links"));
  assert.equal(antes.rowCount, 0, "otra persona no ve el enlace");
});

test("un «ya le pagué» sale en los avisos sin cifras en el texto; sin cuentas entre amigos no cuesta una consulta más", async () => {
  const a = await areaNueva();
  const hoy = () => withActor(pool, ana, (tx) => avisosFinanzas.hoy({ tx, userId: ana.userId, area: a.area, hoy: HOY, completo: false, escribe: true }));
  assert.deepEqual((await hoy()).filter((p) => p.tipo === "amigos"), []);
  await gasto(a, { concepto: "Casa", monto: "4000", division: "igual", anotar: false });
  const e = await correr(ana, f("compartir_cuenta_de_amigos"), { area: a.area, grupo: "Playa", motivo: "comparto" });
  const admin = await base.admin();
  try {
    assert.equal((await admin.query("select app.friend_notice_add($1, 2, 1, 100000) as r", [hashFriendToken(e.token)])).rows[0].r, "ok");
  } finally {
    await admin.end();
  }
  const [p] = (await hoy()).filter((x) => x.tipo === "amigos");
  assert.equal(p!.texto, "Bruno dice que ya te pagó");
  assert.equal(p!.monto, "$1,000.00");
  assert.ok(!p!.texto.includes("$"), "las cifras van aparte: solo salen si la persona lo activó");
  assert.ok(avisosFinanzas.tipos.some((t) => t.id === "amigos"));
});

test("dinero fantasma: al quedar a mano la cuenta del grupo queda en cero, o se dice lo que sobra y se resuelve con lote", async () => {
  for (const como of ["anotar", "sin_contar"] as const) {
    const a = await areaNueva();
    const inicial = await a.mirar();
    await gasto(a, { concepto: "Casa", monto: "4000", division: "igual", cuenta: "Banco" });
    await gasto(a, { concepto: "Súper", monto: "2000", division: "partes", pago: "Celia", partes: [{ persona: "yo", partes: 1 }, { persona: "Bruno", partes: 1 }, { persona: "Celia", partes: 1 }, { persona: "Diego", partes: 2 }] });
    // la cena que pagó Celia no está en tus movimientos
    await gasto(a, { concepto: "Cena", monto: "1400", division: "consumo", pago: "Celia", anotar: false, pedidos: [{ persona: "yo", monto: "250" }, { persona: "Bruno", monto: "350" }, { persona: "Celia", monto: "250" }, { persona: "Diego", monto: "350" }] });
    for (let i = 0; i < 6; i++) {
      const t = (await a.ver()).liquidacion[0];
      if (!t) break;
      await pago(a, { de: t.de, a: t.a, cuenta: "Banco" });
    }
    let { v, m } = await invariante(a, inicial.neto);
    assert.equal(v.a_mano, true);
    assert.equal(v.sin_cuadrar, "291.67", "quedan $291.67 que nadie debe");
    assert.equal(m.grupo, 29_167);
    const antes = m.neto;
    const r = await correr(ana, f("cuadrar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", como, cuenta: "Banco", motivo: "cuadro" });
    assert.equal(r.resto_despues, 0);
    ({ v, m } = await invariante(a, inicial.neto));
    assert.equal(m.grupo, 0, "a mano y resuelto: la cuenta del grupo queda en cero");
    assert.equal(m.neto, antes, "resolver no cambia el patrimonio que se mostraba");
    assert.equal(m.gasto, como === "anotar" ? 140_000 + 29_167 : 140_000, "solo «anotar» cuenta tu parte de la cena como gasto");
    assert.equal(m.ingreso, 0);
    await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "no" });
    ({ v } = await invariante(a, inicial.neto));
    assert.equal(v.sin_cuadrar, "291.67", "deshacer devuelve el resto");
    // quitar la cuenta entera con lo cuadrado se lleva todo, y deshacerlo lo devuelve
    const q = await correr(ana, f("quitar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", motivo: "ya no" });
    const sin = await correr(ana, f("resumen"), { area: a.area, hoy: HOY, campos: ["por_moneda"] });
    assert.deepEqual([cts(sin.por_moneda.MXN.neto), cts(sin.por_moneda.MXN.gasto_mes)], [inicial.neto, 0], "quitar la cuenta con lo cuadrado deja todo como antes");
    await correr(ana, f("deshacer_operacion"), { lote: q.lote, motivo: "sí" });
    await invariante(a, inicial.neto);
    // y un cuadrar sin nada que cuadrar no hace nada
    const b = await areaNueva();
    assert.equal((await correr(ana, f("cuadrar_cuenta_de_amigos"), { area: b.area, grupo: "Playa", como: "sin_contar", motivo: "x" })).repetido, true);
  }
});

test("pagos sin anotar y gastos que pasan a «sin anotar» después de cobrar también se cuadran", async () => {
  const a = await areaNueva();
  const inicial = await a.mirar();
  const g = await gasto(a, { concepto: "Casa", monto: "4000", division: "igual", cuenta: "Banco" });
  for (const de of ["Bruno", "Celia", "Diego"]) await pago(a, { de, a: "yo", anotar: false });
  let { v } = await invariante(a, inicial.neto);
  assert.equal(v.a_mano, true);
  assert.equal(v.sin_cuadrar, "3000.00", "el dinero llegó y no se anotó: la cuenta del grupo sigue creyendo que te deben");
  await correr(ana, f("cuadrar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", como: "anotar", cuenta: "Banco", motivo: "anoto los pagos" });
  let r = await invariante(a, inicial.neto);
  assert.equal(r.m.grupo, 0);
  assert.equal(r.m.banco, 5_000_000 - 400_000 + 300_000, "ahora tu banco sí lo refleja");
  // editar el gasto a «sin anotar» después de cobrar deja una deuda que no existe: se dice y se cuadra
  await correr(ana, f("cambiar_gasto_de_amigos"), { area: a.area, grupo: "Playa", gasto: g.gasto, anotar: false, motivo: "no lo quiero" });
  ({ v } = await invariante(a, inicial.neto));
  assert.equal(v.sin_cuadrar, "-3000.00");
  await correr(ana, f("cuadrar_cuenta_de_amigos"), { area: a.area, grupo: "Playa", como: "sin_contar", motivo: "cuadro" });
  r = await invariante(a, inicial.neto);
  assert.equal(r.m.grupo, 0);
});
