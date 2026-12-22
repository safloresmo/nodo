import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { cierreDeMes, cierreDelAnio, mesPorOmision } from "../src/cierre-de-mes.ts";
import { acciones } from "../src/index.ts";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";

// «Cierre de mes»: la cuenta pura con datos a mano, y la acción contra el resumen y «movimientos». Datos redondos e inventados.

const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase = "corriente", moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null } as never);
const mov = (id: string, fecha: string, pesos: number, clase: Movimiento["clase"] = "gasto", extra: Partial<Movimiento> = {}) =>
  reg(id, { cuenta: "C", fecha, importe: Math.round(pesos * 100), moneda: "MXN", clase, concepto: id, operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null, ...extra } as Movimiento);
function datos(parte: Partial<Datos>): Datos {
  return { area: "a", colecciones: {}, cuentas: [cuenta("C")], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte };
}
const comida = reg("comida", { nombre: "Comida", clave: null, tipo: null, tope_mensual: null, oculta: null });

test("el mes por omisión: el pasado los días 1 a 10 y el en curso después", () => {
  assert.equal(mesPorOmision("2026-12-01"), "2026-11");
  assert.equal(mesPorOmision("2026-12-10"), "2026-11");
  assert.equal(mesPorOmision("2026-12-11"), "2026-12");
  assert.equal(mesPorOmision("2027-01-05"), "2026-12");
});

test("un mes cerrado: frase, categorías contra el anterior, mayores, sin categoría, reembolso y compra a meses", () => {
  const d = datos({
    categorias: [comida],
    movimientos: [
      mov("saldo", "2026-10-01", 10000, "saldo_inicial"),
      mov("sueldo", "2026-11-01", 5000, "ingreso"),
      mov("apoyo", "2026-11-02", 700, "ingreso", { procedencia: "apoyo familiar" }),
      mov("super", "2026-11-05", -1200, "gasto", { categoria: "comida" }),
      mov("devolucion", "2026-11-12", 200, "reembolso", { categoria: "comida" }),
      mov("propina", "2026-11-10", -100),
      mov("tele", "2026-11-25", -600, "compra_meses", { meses: 6 }),
      mov("octubre", "2026-10-20", -800, "gasto", { categoria: "comida" }),
      mov("diciembre", "2026-12-03", -9000),
    ],
  });
  const r = cierreDeMes(d, "2026-11", "2026-12-20") as any;
  assert.equal(r.en_curso, false);
  assert.deepEqual([r.detalle.gasto, r.detalle.ingreso, r.detalle.quedo], ["1700.00", "5000.00", "3300.00"]);
  assert.deepEqual(r.detalle.contra_anterior, { gasto: "800.00", diferencia: "900.00", hasta_el_dia: null });
  assert.deepEqual(r.detalle.categorias.map((c: any) => [c.nombre, c.gasto, c.antes, c.diferencia]), [["Comida", "1000.00", "800.00", "200.00"], ["Sin categoría", "700.00", "0.00", "700.00"]]);
  assert.deepEqual(r.detalle.mayores.map((m: any) => [m.concepto, m.importe, m.a_meses]), [["super", "1200.00", null], ["tele", "600.00", 6], ["propina", "100.00", null]]);
  assert.deepEqual(r.detalle.sin_categoria, { cantidad: 2, monto: "700.00" });
  assert.deepEqual(r.meses, ["2026-10", "2026-11", "2026-12"]);
});

test("un mes sin datos y el primer mes, sin anterior ni patrimonio que comparar", () => {
  const d = datos({ movimientos: [mov("a", "2026-11-05", -300)] });
  const vacio = cierreDeMes(d, "2026-09", "2026-12-20") as any;
  assert.deepEqual([vacio.monedas, vacio.detalle], [{}, null]);
  const primero = cierreDeMes(d, "2026-11", "2026-12-20") as any;
  assert.equal(primero.detalle.gasto, "300.00");
  assert.equal(primero.detalle.contra_anterior, null);
  assert.equal(primero.detalle.patrimonio, null);
  assert.equal(primero.detalle.sin_categoria.cantidad, 1);
  assert.throws(() => cierreDeMes(d, "2027-01", "2026-12-20"), DomainError);
});

test("el mes en curso se compara con el pasado hasta el mismo día y lo futuro no cuenta", () => {
  const d = datos({ movimientos: [mov("s", "2026-10-01", 5000, "saldo_inicial"), mov("n1", "2026-11-03", -100), mov("n2", "2026-11-20", -500), mov("d1", "2026-12-10", -200), mov("d2", "2026-12-18", -50), mov("futuro", "2026-12-28", -900)] });
  const r = cierreDeMes(d, "2026-12", "2026-12-15") as any;
  assert.equal(r.en_curso, true);
  assert.equal(r.dia, 15);
  assert.equal(r.detalle.gasto, "200.00");
  assert.deepEqual(r.detalle.contra_anterior, { gasto: "100.00", diferencia: "100.00", hasta_el_dia: 15 });
  assert.equal(r.detalle.patrimonio.cierre, "4200.00");
  assert.equal(r.detalle.patrimonio.anterior, "4400.00");
});

test("enero contra diciembre del año anterior y marzo contra un febrero de 28 días", () => {
  const d = datos({ movimientos: [mov("s", "2026-11-01", 5000, "saldo_inicial"), mov("dic", "2026-12-31", -400), mov("ene", "2027-01-05", -250), mov("feb", "2027-02-28", -300), mov("mar", "2027-03-02", -60)] });
  const enero = cierreDeMes(d, "2027-01", "2027-03-31") as any;
  assert.equal(enero.mes_anterior, "2026-12");
  assert.deepEqual(enero.detalle.contra_anterior, { gasto: "400.00", diferencia: "-150.00", hasta_el_dia: null });
  assert.equal(enero.detalle.patrimonio.anterior, "4600.00");
  const marzo = cierreDeMes(d, "2027-03", "2027-03-31") as any;
  assert.equal(marzo.detalle.contra_anterior.gasto, "300.00");
  assert.equal(marzo.detalle.contra_anterior.hasta_el_dia, 28);
});

test("cada moneda aparte y el detalle solo en pesos", () => {
  const d = datos({
    cuentas: [cuenta("C"), cuenta("D", "corriente", "USD")],
    movimientos: [mov("a", "2026-11-05", -300), mov("b", "2026-11-06", -50, "gasto", { cuenta: "D", moneda: "USD" }), mov("c", "2026-11-07", 100, "ingreso", { cuenta: "D", moneda: "USD" })],
  });
  const r = cierreDeMes(d, "2026-11", "2026-12-20") as any;
  assert.deepEqual(r.monedas, { MXN: { gasto: "300.00", ingreso: "0.00", quedo: "-300.00" }, USD: { gasto: "50.00", ingreso: "100.00", quedo: "50.00" } });
  assert.equal(r.detalle.gasto, "300.00");
  const solo = cierreDeMes(datos({ cuentas: [cuenta("D", "corriente", "USD")], movimientos: [mov("b", "2026-11-06", -50, "gasto", { cuenta: "D", moneda: "USD" })] }), "2026-11", "2026-12-20") as any;
  assert.equal(solo.detalle, null);
  assert.equal(solo.monedas.USD.gasto, "50.00");
});

test("el año: meses, categorías mayores y «Otras», mes de más gasto y promedio de meses completos", () => {
  const cats = ["a", "b", "c", "d", "e", "f", "g"].map((id) => reg(id, { nombre: id.toUpperCase(), clave: null, tipo: null, tope_mensual: null, oculta: null }));
  const d = datos({
    categorias: cats,
    movimientos: [
      mov("s", "2026-01-01", 9000, "saldo_inicial"),
      mov("sueldo", "2026-02-01", 3000, "ingreso"),
      ...cats.map((c, i) => mov(`g${c.id}`, "2026-02-10", -(700 - i * 100), "gasto", { categoria: c.id })),
      mov("mar", "2026-03-05", -1000),
      mov("jun", "2026-06-05", -500),
      mov("jul", "2026-07-05", -50, "gasto", { categoria: "a" }),
      mov("traspaso", "2026-03-06", -400, "traspaso"),
    ],
  });
  const r = cierreDelAnio(d, "2026", "2026-07-20") as any;
  assert.equal(r.en_curso, true);
  assert.deepEqual(r.detalle.meses.map((m: any) => m.mes), ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]);
  assert.deepEqual([r.detalle.gasto, r.detalle.ingreso, r.detalle.quedo], ["4350.00", "3000.00", "-1350.00"]);
  assert.deepEqual(r.detalle.categorias.map((c: any) => [c.nombre, c.gasto]), [["Sin categoría", "1500.00"], ["A", "750.00"], ["B", "600.00"], ["C", "500.00"], ["D", "400.00"], ["E", "300.00"], ["Otras", "300.00"]]);
  assert.deepEqual(r.detalle.mes_mayor, { mes: "2026-02", gasto: "2800.00" });
  // febrero, marzo y junio tienen movimientos; julio es el mes en curso y no cuenta
  assert.deepEqual(r.detalle.promedio, { gasto: "1433.33", numero_de_meses: 3 });
  assert.equal(r.detalle.contra_anterior, null);
});

test("el año en curso se compara con el anterior al mismo día, también en año bisiesto", () => {
  const d = datos({ movimientos: [mov("s", "2027-01-01", 9000, "saldo_inicial"), mov("a", "2027-02-28", -100), mov("b", "2027-03-01", -300), mov("c", "2028-01-10", -50), mov("d", "2028-02-29", -70), mov("e", "2028-03-01", -900)] });
  const r = cierreDelAnio(d, "2028", "2028-02-29") as any;
  assert.equal(r.detalle.gasto, "120.00");
  assert.deepEqual(r.detalle.contra_anterior, { gasto: "100.00", ingreso: "0.00", diferencia: "20.00", hasta: "2027-02-28" });
  const cerrado = cierreDelAnio(d, "2027", "2028-02-29") as any;
  assert.equal(cerrado.en_curso, false);
  assert.equal(cerrado.detalle.contra_anterior, null);
  assert.equal(cerrado.detalle.meses.length, 12);
  // un año ya cerrado cuenta todos sus meses completos con movimientos
  assert.deepEqual(cerrado.detalle.promedio, { gasto: "200.00", numero_de_meses: 2 });
  const bisiesto = cierreDelAnio(d, "2028", "2029-01-05") as any;
  assert.equal(bisiesto.detalle.gasto, "1020.00");
  assert.equal(bisiesto.detalle.contra_anterior.hasta, null);
  assert.deepEqual(bisiesto.detalle.contra_anterior.gasto, "400.00");
  assert.deepEqual(bisiesto.anios, ["2027", "2028", "2029"]);
});

test("el año: sin año anterior no hay comparación, no hay promedio sin meses completos y no pasa del actual", () => {
  const d = datos({ movimientos: [mov("a", "2026-12-05", -300)] });
  const r = cierreDelAnio(d, "2026", "2026-12-20") as any;
  assert.equal(r.detalle.contra_anterior, null);
  assert.equal(r.detalle.promedio, null);
  assert.deepEqual(r.detalle.mes_mayor, { mes: "2026-12", gasto: "300.00" });
  assert.deepEqual(cierreDelAnio(d, "2025", "2026-12-20").detalle, null);
  assert.throws(() => cierreDelAnio(d, "2027", "2026-12-20"), DomainError);
});

test("el año: cada moneda aparte y el detalle solo en pesos", () => {
  const d = datos({
    cuentas: [cuenta("C"), cuenta("D", "corriente", "USD")],
    movimientos: [mov("a", "2026-03-05", -300), mov("b", "2026-04-06", -50, "gasto", { cuenta: "D", moneda: "USD" }), mov("c", "2026-05-07", 100, "ingreso", { cuenta: "D", moneda: "USD" })],
  });
  const r = cierreDelAnio(d, "2026", "2026-12-20") as any;
  assert.deepEqual(r.monedas, { MXN: { gasto: "300.00", ingreso: "0.00", quedo: "-300.00" }, USD: { gasto: "50.00", ingreso: "100.00", quedo: "50.00" } });
  assert.equal(r.detalle.gasto, "300.00");
  assert.deepEqual(r.detalle.promedio, { gasto: "300.00", numero_de_meses: 1 });
});


// la acción de punta a punta ----------------------------------------------------------------------------------------

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let lector: Actor;
let area = "";
const HOY = "2026-11-30";
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const crear = (coleccion: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "finanzas.crear_finanzas", { espacio: ws, motivo: "preparo la prueba" });
  area = hecha.area;
  const cols = hecha.colecciones;
  const m = (cuenta: string, fecha: string, pesos: number, concepto: string, extra: object = {}) => crear(cols.movimientos, { fecha, cuenta, importe: Math.round(pesos * 100), moneda: "MXN", concepto, clase: pesos < 0 ? "gasto" : "ingreso", ...extra });
  const nomina = (await crear(cols.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).recordId;
  const dolares = (await crear(cols.cuentas, { nombre: "Dólares", clase: "corriente", moneda: "USD" })).recordId;
  await crear(cols.cuentas, { nombre: "Ahorro", clase: "ahorro", moneda: "MXN" });
  const azul = (await crear(cols.cuentas, { nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25 })).recordId;
  const comida = (await crear(cols.categorias, { nombre: "Comida" })).recordId;
  await m(nomina, "2026-10-01", 9000, "Saldo", { clase: "saldo_inicial" });
  await m(nomina, "2026-11-01", 5000, "Sueldo");
  await m(nomina, "2026-11-05", -1200, "Súper", { categoria: comida });
  await m(nomina, "2026-11-10", -100, "Propina");
  await m(nomina, "2026-11-12", 200, "Devolución", { clase: "reembolso", categoria: comida });
  await m(nomina, "2026-11-15", 700, "Mamá", { procedencia: "apoyo familiar" });
  await correr(ana, "finanzas.registrar_traspaso", { area, de: "Nómina", a: "Ahorro", monto: "2000.00", fecha: "2026-11-20", motivo: "preparo la prueba" });
  await correr(ana, "finanzas.pagar_tarjeta", { area, de: "Nómina", tarjeta: "Azul", monto: "1000.00", fecha: "2026-11-21", motivo: "preparo la prueba" });
  await m(azul, "2026-11-25", -500, "Compra a meses", { clase: "compra_meses", meses: 3 });
  await m(nomina, "2026-10-28", -800, "Gasto de octubre", { categoria: comida });
  await m(dolares, "2026-11-08", -50, "Suscripción", { moneda: "USD" });
  await m(dolares, "2026-11-09", 100, "Pago freelance", { moneda: "USD" });
  await m(nomina, "2026-12-15", -900, "Viaje futuro");
  const k = (await withActor(pool, ana, (tx) => tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()]))).rows[0].id;
  await withActor(pool, ana, (tx) => tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, ws]));
  lector = { userId: ana.userId, keyId: k as string };
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("los totales del mes son los del resumen y los de «movimientos», en cada moneda", async () => {
  const cierre = await correr(ana, "finanzas.cierre_de_mes", { area, mes: "2026-11", hoy: HOY });
  const resumen = await correr(ana, "finanzas.resumen", { area, campos: ["por_moneda"], hoy: HOY });
  const lista = await correr(ana, "finanzas.movimientos", { area, hoy: HOY, desde: "2026-11-01", hasta: "2026-11-30" });
  for (const moneda of ["MXN", "USD"]) {
    assert.equal(cierre.monedas[moneda].gasto, resumen.por_moneda[moneda].gasto_mes, `gasto ${moneda}`);
    assert.equal(cierre.monedas[moneda].ingreso, resumen.por_moneda[moneda].ingreso_mes, `ingreso ${moneda}`);
    assert.equal(cierre.monedas[moneda].gasto, lista.totales[moneda].gasto);
    assert.equal(cierre.monedas[moneda].ingreso, lista.totales[moneda].ingreso);
  }
  assert.equal(cierre.detalle.gasto, "1600.00");
  assert.equal(cierre.detalle.ingreso, "5000.00");
  const sumaCategorias = cierre.detalle.categorias.reduce((a: number, c: any) => a + Math.round(Number(c.gasto) * 100), 0);
  assert.equal(sumaCategorias, 160_000);
  assert.deepEqual(cierre.detalle.mayores.map((x: any) => [x.concepto, x.a_meses]), [["Súper", null], ["Compra a meses", 3], ["Propina", null]]);
  assert.deepEqual(cierre.detalle.apartado, { traspasos: "2000.00", deuda_bajada: "500.00" });
  // sin «mes»: hoy es día 30, el mes en curso
  assert.equal((await correr(ana, "finanzas.cierre_de_mes", { area, hoy: HOY })).mes, "2026-11");
  assert.equal((await correr(ana, "finanzas.cierre_de_mes", { area, hoy: "2026-12-03" })).mes, "2026-11");
});

test("un lector puede leerlo y quien no tiene acceso, no", async () => {
  assert.equal((await correr(lector, "finanzas.cierre_de_mes", { area, hoy: HOY })).mes, "2026-11");
  await assert.rejects(correr(caro, "finanzas.cierre_de_mes", { area, hoy: HOY }), (e) => e instanceof DomainError && (e.code === "sin_permiso" || e.code === "no_existe"));
  await assert.rejects(correr(ana, "finanzas.cierre_de_mes", { area, mes: "2026-13" }));
});
