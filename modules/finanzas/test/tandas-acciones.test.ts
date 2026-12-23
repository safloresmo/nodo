import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Tandas con base real: cifras redondas e inventadas. Lo que se prueba es el dinero: ninguna de las operaciones cuenta como gasto, ingreso ni cambia
// el patrimonio, se anotan una sola vez y se deshacen.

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

async function areaNueva() {
  const { area, colecciones } = await correr(ana, f("crear_finanzas"), { espacio, motivo: "preparo la prueba" });
  const cuenta = async (nombre: string, clase: string) =>
    (await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones.cuentas, change: { kind: "create", data: { nombre, clase, moneda: "MXN" } }, reason: "preparo la prueba", unit: "centavos" }))).recordId as string;
  await cuenta("Banco", "corriente");
  await correr(ana, f("saldo_inicial"), { area, cuenta: "Banco", saldo: "50000.00", fecha: "2026-11-01", motivo: "preparo la prueba" });
  const lee = async (clave: string) => (await withActor(pool, ana, (tx) => tx.query("select id, version, data from records where collection_id = $1 and not archived order by created_at", [colecciones[clave]]))).rows as { id: string; version: number; data: any }[];
  /** Lo que el dueño mira: patrimonio, gasto e ingreso del mes, dinero libre, y los saldos de las dos cuentas. */
  const mirar = async () => {
    const r = await correr(ana, f("resumen"), { area, hoy: HOY, campos: ["por_moneda", "cuentas", "puedes_gastar"] });
    const m = r.por_moneda.MXN;
    const c = (n: string) => r.cuentas.find((x: any) => x.nombre === n)?.saldo as string | undefined;
    return { neto: m.neto, gasto: m.gasto_mes, ingreso: m.ingreso_mes, libre: (Number(m.disponible) - Number(m.deuda)).toFixed(2), puedes: r.puedes_gastar.puedes as string, banco: c("Banco")!, tanda: c("Tanda Oficina") ?? c("Tanda Familia") };
  };
  return { area: area as string, colecciones: colecciones as Record<string, string>, lee, mirar };
}

const nombres10 = ["Rosa", "Tomás", "Elena", "Iván", "Lucía", "Daniel", "Tú", "Nora", "Óscar", "Julia"];
const oficina = (area: string, extra: object = {}) => ({
  area,
  nombre: "Oficina",
  rol: "participo",
  aportacion: "1000.00",
  frecuencia: "quincenal",
  primera_fecha: "2026-10-31",
  participantes: nombres10.map((nombre) => ({ nombre, tuyo: nombre === "Tú" })),
  organiza: "Rosa",
  cuenta_pago: "Banco",
  motivo: "alta de la tanda",
  ...extra,
});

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

test("crear una tanda: sus números, su pozo y su cuenta; las reglas se explican", async () => {
  const a = await areaNueva();
  await assert.rejects(correr(ana, f("crear_tanda"), oficina(a.area, { primera_fecha: "2026-10-30" })), falla("invalido", /15 o el último día/));
  await assert.rejects(correr(ana, f("crear_tanda"), oficina(a.area, { participantes: nombres10.map((nombre) => ({ nombre })) })), falla("invalido", /tuyo/));
  await assert.rejects(correr(ana, f("crear_tanda"), oficina(a.area, { aportacion: "0" })), falla("invalido"));
  const t = await correr(ana, f("crear_tanda"), oficina(a.area));
  assert.equal(t.turnos, 10);
  assert.equal(t.pozo, "10000.00");
  assert.equal(t.nombre_de_la_cuenta, "Tanda Oficina");
  await assert.rejects(correr(ana, f("crear_tanda"), oficina(a.area)), falla("repetido"));
  const v = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0];
  assert.equal(v.nombre, "Oficina");
  assert.equal(v.pozo, "10000.00");
  assert.equal(v.mio.pones_en_total, "10000.00");
  assert.equal(v.turnos[6].fecha, "2027-01-31", "el turno 7 de una quincenal que empieza el 31 de octubre");
  // crear no mueve dinero ni cuenta como nada
  const m = await a.mirar();
  assert.deepEqual([m.neto, m.gasto, m.ingreso, m.banco, m.tanda], ["50000.00", "0.00", "0.00", "50000.00", "0.00"]);
  // deshacer el alta la quita entera
  await correr(ana, f("deshacer_operacion"), { lote: t.lote, motivo: "me equivoqué" });
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas.length, 0);
});

test("participas: poner, cobrar y deshacer no son gasto ni ingreso, no cambian el patrimonio y se anotan una sola vez", async () => {
  const a = await areaNueva();
  await correr(ana, f("crear_tanda"), oficina(a.area));
  const inicial = await a.mirar();
  assert.deepEqual([inicial.neto, inicial.gasto, inicial.ingreso, inicial.libre], ["50000.00", "0.00", "0.00", "50000.00"]);

  // poner tu parte del turno 1 en tu cuenta: el doble toque (misma huella) no duplica
  const poner = (extra: object = {}) => correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Oficina", turno: 1, cuenta: "Banco", fecha: HOY, huella: "tanda:1", motivo: "ya pagué", ...extra });
  const p1 = await poner();
  assert.equal(p1.repetido, false);
  assert.equal((await poner()).repetido, true, "misma huella: nada nuevo");
  assert.equal((await poner({ huella: "otra" })).repetido, true, "el turno ya está completo: nada nuevo");
  const puesto = await a.mirar();
  assert.deepEqual([puesto.neto, puesto.gasto, puesto.ingreso, puesto.banco, puesto.tanda, puesto.libre], ["50000.00", "0.00", "0.00", "49000.00", "1000.00", "49000.00"]);

  // deshacer y volver a poner con la misma huella sí escribe
  await correr(ana, f("deshacer_operacion"), { lote: p1.lote, motivo: "no era" });
  assert.deepEqual(await a.mirar(), inicial);
  assert.equal((await poner()).repetido, false);

  // «sin movimiento»: queda marcado y tus cuentas no se tocan
  const marca = await correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Oficina", turno: 2, sin_movimiento: true, huella: "tanda:2", motivo: "ya pagué" });
  assert.deepEqual(marca.movimientos, []);
  assert.equal((await a.mirar()).banco, "49000.00");
  const ver = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0];
  assert.equal(ver.mio.pagos_hechos, 2);

  // un pago incompleto se ve: falta lo que falta, y no se pasa de la aportación
  await assert.rejects(correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Oficina", turno: 3, monto: "1500.00", sin_movimiento: true, motivo: "x" }), falla("invalido", /solo le faltan 1000/));
  await correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Oficina", turno: 3, monto: "600.00", sin_movimiento: true, motivo: "abono" });
  const parcial = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0].matriz.find((fila: any) => fila.tuyo).celdas[2];
  assert.deepEqual([parcial.estado, parcial.resta], ["parcial", "400.00"]);

  // tu turno es el 7: cobras los $10,000. No es ingreso; lo que falta por poner es deuda y no es dinero libre
  const antes = await a.mirar();
  const cobro = await correr(ana, f("cobrar_tanda"), { area: a.area, tanda: "Oficina", cuenta: "Banco", fecha: HOY, huella: "cobro:7", confirmacion: undefined, motivo: "cobré" }).catch((e) => e);
  // $10,000 pide confirmación: la primera llamada trae el código
  assert.ok(cobro instanceof DomainError && (cobro.detail as any)?.confirmacion, "un movimiento de $5,000 o más pide confirmar");
  const hecho = await correr(ana, f("cobrar_tanda"), { area: a.area, tanda: "Oficina", cuenta: "Banco", fecha: HOY, huella: "cobro:7", confirmacion: (cobro.detail as any).confirmacion, motivo: "cobré" });
  assert.equal(hecho.monto, "10000.00");
  const cobrado = await a.mirar();
  assert.equal(cobrado.neto, antes.neto, "cobrar no sube el patrimonio");
  assert.equal(cobrado.ingreso, "0.00", "cobrar no es ingreso");
  assert.equal(cobrado.gasto, "0.00");
  assert.equal(cobrado.banco, "59000.00");
  assert.equal(cobrado.tanda, "-7400.00", "lo puesto (1,000 con movimiento y 1,600 sin él) menos lo cobrado");
  assert.equal(cobrado.libre, "51600.00", "lo que cobraste y aún debes poner no es dinero libre");
  const reintento = await correr(ana, f("cobrar_tanda"), { area: a.area, tanda: "Oficina", sin_movimiento: true, motivo: "otra vez" });
  assert.equal(reintento.repetido, true, "no se cobra dos veces");

  await correr(ana, f("deshacer_operacion"), { lote: hecho.lote, motivo: "no cobré" });
  assert.deepEqual(await a.mirar(), antes);
});

test("organizas: lo que juntas pasa por tu cuenta pero no es tuyo; entregar lo devuelve; tu parte no mueve nada", async () => {
  const a = await areaNueva();
  const nombres = ["Mariana", "Hugo", "Irma", "Pablo", "Carmen", "Sofía", "Raúl", "Tere"];
  await correr(ana, f("crear_tanda"), { area: a.area, nombre: "Familia", rol: "organizo", aportacion: "500.00", frecuencia: "semanal", primera_fecha: "2026-12-04", participantes: nombres.map((nombre) => ({ nombre, tuyo: nombre === "Mariana" })), cuenta_pago: "Banco", motivo: "alta" });
  const antes = await a.mirar();
  const pago = (quien: string, extra: object = {}) => correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Familia", lugar: quien, turno: 1, fecha: HOY, huella: `f:${quien}`, motivo: "pagó", ...extra });
  for (const q of ["Hugo", "Irma", "Pablo"]) await pago(q);
  assert.deepEqual((await pago("Mariana")).movimientos, [], "tu propia parte ya está contigo");
  const juntando = await a.mirar();
  assert.equal(juntando.banco, "51500.00");
  assert.equal(juntando.neto, antes.neto, "lo que juntas no suma a tu patrimonio");
  assert.equal(juntando.libre, antes.libre, "ni a tu dinero libre");
  assert.equal(juntando.puedes, antes.puedes, "ni a lo que puedes gastar");
  assert.deepEqual([juntando.ingreso, juntando.gasto], ["0.00", "0.00"]);

  const ver = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0];
  assert.equal(ver.actual.reunido, "2000.00");
  assert.equal(ver.actual.faltan.length, 4);
  assert.match(ver.actual.faltan.find((g: any) => g.nombre === "Carmen").mensaje, /^Hola, Carmen\. Falta tu parte de la tanda, \$500, para el /);

  // entregar el turno 1 (lo reunido, $2,000) a Mariana (tú): ya está contigo, solo se marca
  const propia = await correr(ana, f("entregar_tanda"), { area: a.area, tanda: "Familia", fecha: HOY, motivo: "entregué" });
  assert.deepEqual(propia.movimientos, []);
  assert.equal((await a.mirar()).banco, "51500.00");
  // el turno 2 es de Hugo: lo reunido sale de tu cuenta, sin ser gasto
  await correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Familia", lugar: "Hugo", turno: 2, huella: "f2", fecha: HOY, motivo: "pagó" });
  const entregado = await correr(ana, f("entregar_tanda"), { area: a.area, tanda: "Familia", cuenta: "Banco", fecha: HOY, huella: "e2", motivo: "entregué" });
  assert.equal(entregado.monto, "500.00");
  assert.equal((await correr(ana, f("entregar_tanda"), { area: a.area, tanda: "Familia", lugar: "Hugo", sin_movimiento: true, motivo: "otra vez" })).repetido, true);
  const despues = await a.mirar();
  assert.deepEqual([despues.gasto, despues.ingreso], ["0.00", "0.00"]);
  await correr(ana, f("deshacer_operacion"), { lote: entregado.lote, motivo: "no era" });
  const ver2 = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0];
  assert.equal(ver2.lugares.find((l: any) => l.nombre === "Hugo").entregado, null);
});

test("el orden solo cambia entre turnos no entregados y se deshace", async () => {
  const a = await areaNueva();
  await correr(ana, f("crear_tanda"), { area: a.area, nombre: "Familia", rol: "organizo", aportacion: "500.00", frecuencia: "semanal", primera_fecha: "2026-12-04", participantes: ["A", "B", "C", "D"].map((nombre) => ({ nombre })), motivo: "alta" });
  await correr(ana, f("entregar_tanda"), { area: a.area, tanda: "Familia", sin_movimiento: true, monto: "500.00", motivo: "entregué" });
  await assert.rejects(correr(ana, f("cambiar_orden_de_tanda"), { area: a.area, tanda: "Familia", lugar: "A", direccion: "bajar", motivo: "x" }), falla("invalido", /no se puede mover/));
  await assert.rejects(correr(ana, f("cambiar_orden_de_tanda"), { area: a.area, tanda: "Familia", lugar: "B", direccion: "subir", motivo: "x" }), falla("invalido", /no se puede mover/));
  const c = await correr(ana, f("cambiar_orden_de_tanda"), { area: a.area, tanda: "Familia", lugar: "B", direccion: "bajar", motivo: "me conviene" });
  const orden = async () => (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0].lugares.map((l: any) => `${l.numero}${l.nombre}`);
  assert.deepEqual(await orden(), ["1A", "2C", "3B", "4D"]);
  await correr(ana, f("deshacer_operacion"), { lote: c.lote, motivo: "mejor no" });
  assert.deepEqual(await orden(), ["1A", "2B", "3C", "4D"]);
});

test("la base impone lo que no puede fallar, también por la vía cruda, y nadie más ve la tanda", async () => {
  const a = await areaNueva();
  const t = await correr(ana, f("crear_tanda"), oficina(a.area));
  const lugares = await a.lee("tanda_lugares");
  const crudo = (clave: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.colecciones[clave]!, change: { kind: "create", data: data as Record<string, unknown> }, reason: "crudo", unit: "centavos" }));
  const tanda = (await a.lee("tandas"))[0]!;
  await assert.rejects(crudo("tanda_pagos", { tanda: tanda.id, lugar: lugares[0]!.id, turno: 11, fecha: HOY, monto: 100 }), /el turno que se paga va del 1 al 10/);
  await assert.rejects(crudo("tanda_pagos", { tanda: tanda.id, lugar: lugares[0]!.id, turno: 1, fecha: HOY, monto: 100_001 }), /no pasa de la aportación/);
  await assert.rejects(crudo("tanda_lugares", { tanda: tanda.id, nombre: "Otro", numero: 3, tuyo: false }), /sin repetirse/);
  await assert.rejects(crudo("tandas", { ...tanda.data, nombre: "Otra", primera_fecha: "2026-12-10" }), /15 o el último día/);
  // un turno entregado no cambia de lugar
  await correr(ana, f("cobrar_tanda"), { area: a.area, tanda: "Oficina", sin_movimiento: true, motivo: "cobré" });
  const suyo = (await a.lee("tanda_lugares")).find((l) => l.data.tuyo)!;
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.colecciones.tanda_lugares!, recordId: suyo.id, change: { kind: "update", patch: { numero: 1 }, version: suyo.version }, reason: "x" })), /ya se entregó/);

  // otra persona no ve nada: ni por la acción ni por la base
  await assert.rejects(correr(beto, f("ver_tandas"), { area: a.area }), (e) => e instanceof DomainError);
  const vistos = await withActor(pool, beto, (tx) => tx.query("select count(*)::int as n from records where area_id = $1", [a.area]));
  assert.equal(vistos.rows[0].n, 0);
  void t;
});

test("quitar una tanda sin movimientos la archiva y se deshace; con movimientos, no", async () => {
  const a = await areaNueva();
  await correr(ana, f("crear_tanda"), oficina(a.area));
  const q = await correr(ana, f("quitar_tanda"), { area: a.area, tanda: "Oficina", motivo: "error" });
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area })).tandas.length, 0);
  await correr(ana, f("deshacer_operacion"), { lote: q.lote, motivo: "sí era" });
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area })).tandas.length, 1);
  await correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Oficina", turno: 1, cuenta: "Banco", motivo: "pagué" });
  await assert.rejects(correr(ana, f("quitar_tanda"), { area: a.area, tanda: "Oficina", motivo: "error" }), falla("invalido", /ya movió dinero/));
});

test("un área anterior a las tandas se pone al día con actualizar_area, sin perder nada", async () => {
  const a = await areaNueva();
  const admin = await base.admin();
  try {
    await admin.query("alter table collections disable trigger user");
    await admin.query("delete from records where collection_id = any($1::uuid[])", [[a.colecciones.tandas, a.colecciones.tanda_lugares, a.colecciones.tanda_pagos]]);
    await admin.query("delete from collections where id = any($1::uuid[])", [[a.colecciones.tandas, a.colecciones.tanda_lugares, a.colecciones.tanda_pagos]]);
    await admin.query("alter table collections enable trigger user");
  } finally {
    await admin.end();
  }
  const antes = await a.mirar();
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area })).area_al_dia, false);
  await assert.rejects(correr(ana, f("crear_tanda"), oficina(a.area)), falla("invalido", /actualizar_area/));
  const u = await correr(ana, f("actualizar_area"), { area: a.area, motivo: "al día" });
  assert.deepEqual(u.creadas.sort(), ["tanda_lugares", "tanda_pagos", "tandas"]);
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area })).area_al_dia, true);
  await correr(ana, f("crear_tanda"), oficina(a.area));
  assert.deepEqual((({ banco, neto }) => ({ banco, neto }))(await a.mirar()), { banco: antes.banco, neto: antes.neto });
});

/** La regla de quien participa: el saldo de la cuenta de la tanda es siempre lo puesto menos lo cobrado, con o sin movimiento. */
async function revisarSaldo(a: Awaited<ReturnType<typeof areaNueva>>, nombre: string, donde: string) {
  const v = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas.find((t: any) => t.nombre === nombre);
  const r = await correr(ana, f("resumen"), { area: a.area, hoy: HOY, campos: ["cuentas"] });
  const saldo = Number(r.cuentas.find((c: any) => c.nombre === `Tanda ${nombre}`).saldo);
  assert.equal(saldo, Number(v.mio.puesto) - Number(v.mio.cobrado), `${donde}: saldo = puesto − cobrado`);
  return { v, saldo };
}

test("participas: el saldo de la tanda es siempre puesto − cobrado, con y sin movimiento, parcial, con dos números tuyos y deshaciendo en cualquier orden", async () => {
  const a = await areaNueva();
  await correr(ana, f("crear_tanda"), { ...oficina(a.area), nombre: "Oficina", frecuencia: "semanal", primera_fecha: "2026-11-01", participantes: ["Ana", "Tú", "Beto", "Tú", "Caro"].map((nombre) => ({ nombre, tuyo: nombre === "Tú" })), aportacion: "1000.00" });
  const pago = (extra: object) => correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Oficina", fecha: HOY, motivo: "pago", ...extra });
  /** Una operación de $5,000 pide confirmar: se repite con el código. */
  const cobro = (extra: object) => {
    const e = { area: a.area, tanda: "Oficina", motivo: "cobro", fecha: HOY, ...extra };
    return correr(ana, f("cobrar_tanda"), e).catch((x) => (x instanceof DomainError && (x.detail as any)?.confirmacion ? correr(ana, f("cobrar_tanda"), { ...e, confirmacion: (x.detail as any).confirmacion }) : Promise.reject(x)));
  };
  const lotes: string[] = [];
  const hacer = async (extra: object) => { const r = await pago(extra); lotes.push(r.lote); await revisarSaldo(a, "Oficina", JSON.stringify(extra)); return r; };
  await hacer({ numero: 2, turno: 1, cuenta: "Banco" });
  await hacer({ numero: 2, turno: 2, sin_movimiento: true });
  await hacer({ numero: 4, turno: 1, sin_movimiento: true });
  await hacer({ numero: 4, turno: 2, monto: "400.00", cuenta: "Banco" });
  await hacer({ numero: 4, turno: 2, monto: "600.00", sin_movimiento: true });
  // cobrar el primero con movimiento y el segundo sin él
  const c1 = await cobro({ numero: 2, cuenta: "Banco" });
  await revisarSaldo(a, "Oficina", "cobro 1");
  const c2 = await cobro({ numero: 4, sin_movimiento: true });
  await revisarSaldo(a, "Oficina", "cobro 2");
  // deshacer en desorden: el último cobro, un pago del medio, el primer pago
  for (const lote of [c2.lote, lotes[2]!, lotes[0]!, c1.lote]) {
    await correr(ana, f("deshacer_operacion"), { lote, motivo: "deshago" });
    await revisarSaldo(a, "Oficina", `deshacer ${lote}`);
  }
  // se rehace todo y se termina: pagos y cobros completos dejan la cuenta en cero
  for (const numero of [2, 4]) for (let turno = 1; turno <= 5; turno++) {
    const hecho = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0].matriz.find((fila: any) => fila.numero === numero).celdas[turno - 1];
    if (hecho.resta !== "0.00") await pago({ numero, turno, monto: hecho.resta, ...(turno % 2 ? { cuenta: "Banco" } : { sin_movimiento: true }) });
  }
  for (const numero of [2, 4]) await cobro(numero === 2 ? { numero, cuenta: "Banco" } : { numero, sin_movimiento: true });
  const fin = await revisarSaldo(a, "Oficina", "al terminar");
  assert.equal(fin.saldo, 0, "al terminar, la cuenta de la tanda queda en cero");
  assert.equal(fin.v.terminada, true, "pagado y cobrado todo, y ya pasó el día del último turno");
});

test("organizas: lo juntado o entregado sin movimiento no crea dinero que no existe y al entregar el último turno la cuenta queda en cero", async () => {
  const a = await areaNueva();
  const nombres = ["Mariana", "Hugo", "Irma"];
  await correr(ana, f("crear_tanda"), { area: a.area, nombre: "Familia", rol: "organizo", aportacion: "500.00", frecuencia: "semanal", primera_fecha: "2026-12-04", participantes: nombres.map((nombre) => ({ nombre, tuyo: nombre === "Mariana" })), cuenta_pago: "Banco", motivo: "alta" });
  const inicial = await a.mirar();
  const pone = (lugar: string, turno: number, extra: object = {}) => correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Familia", lugar, turno, fecha: HOY, motivo: "pagó", ...extra });
  const entrega = (extra: object = {}) => correr(ana, f("entregar_tanda"), { area: a.area, tanda: "Familia", fecha: HOY, motivo: "entregué", ...extra });
  // turno 1 (Mariana, tú): Hugo te da en efectivo fuera de Nodo (sin movimiento), Irma por el banco
  await pone("Hugo", 1, { sin_movimiento: true });
  await pone("Irma", 1, { cuenta: "Banco" });
  await pone("Mariana", 1);
  let m = await a.mirar();
  assert.equal(m.libre, inicial.libre, "lo marcado sin movimiento no resta del dinero libre");
  assert.equal(m.neto, inicial.neto);
  await entrega({ sin_movimiento: true });
  // turno 2 (Hugo): se junta todo por el banco y se entrega desde el banco, más de lo que entró por el banco en el turno
  await pone("Hugo", 2, { sin_movimiento: true });
  await pone("Irma", 2, { cuenta: "Banco" });
  await pone("Mariana", 2);
  m = await a.mirar();
  await entrega({ cuenta: "Banco" });
  const despues = await a.mirar();
  assert.ok(Number(despues.tanda ?? 0) <= 1000, "nunca queda un saldo a favor mayor a lo que pusiste tú");
  // turno 3 (Irma): el último; al entregarlo la cuenta de la tanda queda en cero
  for (const q of nombres) await pone(q, 3, { sin_movimiento: q !== "Irma", ...(q === "Irma" ? { cuenta: "Banco" } : {}) });
  const ultimo = await entrega({ cuenta: "Banco" });
  const fin = await a.mirar();
  assert.equal(fin.tanda, "0.00", "al terminar, saldo cero");
  assert.deepEqual([fin.gasto, fin.ingreso], ["0.00", "0.00"]);
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0].terminada, true);
  // deshacer la última entrega devuelve la cuenta a como estaba antes de entregar
  await correr(ana, f("deshacer_operacion"), { lote: ultimo.lote, motivo: "deshago" });
  assert.notEqual((await a.mirar()).tanda, undefined);
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area, hoy: HOY })).tandas[0].terminada, false);
});

test("organizas: juntas en el banco y entregas en efectivo; lo de ese turno deja de apartarse y lo adelantado para otro sigue apartado", async () => {
  const a = await areaNueva();
  await correr(ana, f("crear_tanda"), { area: a.area, nombre: "Familia", rol: "organizo", aportacion: "500.00", frecuencia: "semanal", primera_fecha: "2026-12-04", participantes: ["Hugo", "Irma", "Pablo", "Mariana"].map((nombre) => ({ nombre, tuyo: nombre === "Mariana" })), cuenta_pago: "Banco", motivo: "alta" });
  const pone = (lugar: string, turno: number, extra: object = {}) => correr(ana, f("anotar_pago_de_tanda"), { area: a.area, tanda: "Familia", lugar, turno, fecha: HOY, motivo: "pagó", ...extra });
  await pone("Hugo", 1, { cuenta: "Banco" });
  await pone("Irma", 1, { sin_movimiento: true });
  await pone("Pablo", 1, { cuenta: "Banco" });
  await pone("Mariana", 1);
  await pone("Irma", 2, { cuenta: "Banco" }); // se adelanta al turno 2
  assert.equal((await a.mirar()).tanda, "-1500.00");
  const antes = await a.mirar();
  const r = await correr(ana, f("entregar_tanda"), { area: a.area, tanda: "Familia", fecha: HOY, sin_movimiento: true, motivo: "se lo di en efectivo" });
  const luego = await a.mirar();
  assert.equal(luego.tanda, "-500.00", "solo queda apartado lo que Irma adelantó");
  assert.equal(luego.banco, antes.banco);
  assert.equal(Number(luego.libre) - Number(antes.libre), 1000);
  await correr(ana, f("deshacer_operacion"), { lote: r.lote, motivo: "no era" });
  assert.deepEqual(await a.mirar(), antes);
});

test("una tanda que ya empezó: lo que se contesta se marca sin movimiento en el mismo lote; sin contestar, queda pendiente", async () => {
  const a = await areaNueva();
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString().slice(0, 10);
  const hoyReal = hace(0);
  const base = { ...oficina(a.area), frecuencia: "semanal", primera_fecha: hace(25), aportacion: "1000.00", participantes: ["Ana", "Tú", "Beto", "Caro", "Dani"].map((nombre) => ({ nombre, tuyo: nombre === "Tú" })) };
  // la tanda empezó hace 25 días: pasaron cuatro turnos (hace 25, 18, 11 y 4 días) y el tuyo (el 2) ya pasó; el reloj es el real, porque crear la tanda marca lo que ya pasó con él
  const sin = await correr(ana, f("crear_tanda"), { ...base, nombre: "Sin contestar" });
  assert.equal(sin.marcados, 0);
  let v = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: hoyReal })).tandas.find((t: any) => t.nombre === "Sin contestar");
  assert.equal(v.mio.pagos_hechos, 0, "recién creada, sus pagos vencidos quedan pendientes");
  const con = await correr(ana, f("crear_tanda"), { ...base, nombre: "Contestada", ya_puesto: true, ya_cobrado: true });
  assert.equal(con.marcados, 5, "cuatro pagos y un cobro");
  v = (await correr(ana, f("ver_tandas"), { area: a.area, hoy: hoyReal })).tandas.find((t: any) => t.nombre === "Contestada");
  assert.equal(v.mio.pagos_hechos, 4);
  assert.equal(v.mio.cobrado, "5000.00");
  const s = await revisarSaldo(a, "Contestada", "alta de una tanda empezada");
  assert.equal(s.saldo, 4000 - 5000);
  assert.equal((await a.mirar()).banco, "50000.00", "no mueve ninguna cuenta tuya");
  await correr(ana, f("deshacer_operacion"), { lote: con.lote, motivo: "no era" });
  assert.equal((await correr(ana, f("ver_tandas"), { area: a.area, hoy: hoyReal })).tandas.filter((t: any) => t.nombre === "Contestada").length, 0);
});
