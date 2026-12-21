import assert from "node:assert/strict";
import { test } from "node:test";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { claseDeCategoria, comprobarMedida, grupoAlClasificar, lecturaDePlan, mesDelPlan, mesesAnterioresDelPlan, planBaseCero, ritmoDeGasto, planPagaPrimero, planSobres, planVivo, planPorPorcentajes, sugerirClase } from "../src/plan-de-gasto.ts";
import { calcularResumen, enPesos } from "../src/resumen.ts";

const HOY = "2026-12-20";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string, moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null } as never);
const cat = (id: string, extra: object = {}) => reg(id, { nombre: id, clave: null, tipo: "gasto", tope_mensual: null, oculta: null, ...extra } as never);
let n = 0;
const mov = (c: string, fecha: string, importe: number, clase: Movimiento["clase"], extra: object = {}) => reg(`m${++n}`, { cuenta: c, fecha, importe, moneda: "MXN", clase, concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null, ...extra } as never);
const traspaso = (de: string, a: string, fecha: string, monto: number, op: string) => [mov(de, fecha, -monto, "traspaso", { operacion: op }), mov(a, fecha, monto, "traspaso", { operacion: op })];
const pagoTarjeta = (de: string, tarjeta: string, fecha: string, monto: number, op: string) => [mov(de, fecha, -monto, "pago_tarjeta", { operacion: op }), mov(tarjeta, fecha, monto, "pago_tarjeta", { operacion: op })];
const sueldo = (monto: number) => mov("C", "2026-12-01", monto, "ingreso");
function datos(movs: Reg<Movimiento>[], parte: Partial<Datos> = {}): Datos {
  return { area: "a", colecciones: {}, cuentas: [cuenta("C", "corriente"), cuenta("A", "ahorro"), cuenta("I", "inversion"), cuenta("T", "credito")], movimientos: movs, cuotas: [], categorias: [cat("Renta", { necesidad: true }), cat("Cine", { necesidad: false })], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte } as Datos;
}
const plan = (d: Datos, hoy: string, tipo: "50_30_20" | "70_20_10" | "80_20" | "a_tu_medida" = "50_30_20", medida?: number[]) => planPorPorcentajes(d, hoy, tipo, medida);
const por = (p: ReturnType<typeof plan>, clave: string) => p.renglones.find((r) => r.clave === clave)!;

test("la regla de clase: «necesidad» manda; vacía, vale el grupo sin importar mayúsculas ni acentos; lo demás no se clasifica", () => {
  assert.equal(claseDeCategoria({ necesidad: true, grupo: "Gustos" }), "necesidad");
  assert.equal(claseDeCategoria({ necesidad: false, grupo: "Necesidades" }), "gusto");
  assert.equal(claseDeCategoria({ necesidad: null, grupo: "NECESIDADES" }), "necesidad");
  assert.equal(claseDeCategoria({ grupo: " gústo " }), "gusto");
  assert.equal(claseDeCategoria({ grupo: "Hogar" }), null);
  assert.equal(claseDeCategoria({}), null);
  assert.equal(grupoAlClasificar({ grupo: null }, "gusto"), "Gustos");
  assert.equal(grupoAlClasificar({ grupo: "necesidades" }, "gusto"), "Gustos");
  assert.equal(grupoAlClasificar({ grupo: "Hogar" }, "gusto"), null);
  assert.equal(sugerirClase("Renta"), "necesidad");
  assert.equal(sugerirClase("Cine y salidas"), "gusto");
  assert.equal(sugerirClase("Varios"), null);
});

test("sin ingreso: no hay porcentajes ni metas, pero lo que llevas se ve", () => {
  const p = plan(datos([mov("C", "2026-12-05", -10_000, "gasto", { categoria: "Renta" })]), HOY);
  assert.equal(p.sin_ingreso, true);
  assert.deepEqual(p.renglones.map((r) => [r.meta, r.diferencia]), [[null, null], [null, null], [null, null]]);
  assert.equal(por(p, "necesidades").llevas, 10_000);
});

test("con ingreso recibido de 20,000.01: 50 / 30 / 20 y el centavo sobrante va a ahorro; los tres suman la base exacta", () => {
  const p = plan(datos([sueldo(2_000_001)]), HOY);
  assert.deepEqual(p.renglones.map((r) => r.meta), [1_000_000, 600_000, 400_001]);
  assert.equal(p.renglones.reduce((a, r) => a + r.meta!, 0), p.ingreso.base);
  // centavos: 33.33 → 16.66 + 9.99 + 6.68
  const c = plan(datos([sueldo(3_333)]), HOY);
  assert.deepEqual(c.renglones.map((r) => r.meta), [1_666, 999, 668]);
});

test("ingreso por llegar: se suma lo recibido y lo esperado del mes, sin contar dos veces el que ya llegó", () => {
  const ingreso = (siguiente: string) => reg("n", { nombre: "Nómina", clase: null, monto: 1_500_000, moneda: "MXN", frecuencia: "quincenal" as const, dia: null, siguiente_fecha: siguiente, cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
  // ya llegó el del día 15 (la siguiente fecha avanzó al 31): se esperan solo los 15,000 del 31
  const p = plan(datos([mov("C", "2026-12-15", 1_500_000, "ingreso", { fuente: "n" })], { ingresos_recurrentes: [ingreso("2026-12-31")] }), HOY);
  assert.deepEqual([p.ingreso.recibido, p.ingreso.esperado, p.ingreso.base], [1_500_000, 1_500_000, 3_000_000]);
  // el apoyo familiar no es ingreso propio
  const a = plan(datos([sueldo(1_000_000), mov("C", "2026-12-02", 500_000, "ingreso", { procedencia: "apoyo familiar" })]), HOY);
  assert.equal(a.ingreso.recibido, 1_000_000);
});

test("sin clasificar y reembolso: los tres grupos suman exactamente gasto_mes, también con un «Por clasificar» negativo", () => {
  const d = datos(
    [
      sueldo(2_000_000),
      mov("C", "2026-12-03", -800_000, "gasto", { categoria: "Renta" }),
      mov("C", "2026-12-04", -150_000, "gasto", { categoria: "Cine" }),
      mov("C", "2026-12-05", 50_000, "reembolso", { categoria: "Cine" }),
      mov("C", "2026-12-06", -70_000, "gasto", { categoria: "Varios" }),
      mov("C", "2026-12-07", -20_000, "gasto"),
      mov("C", "2026-12-08", 90_000, "reembolso"), // sin categoría, mayor que su gasto: el renglón queda negativo
      mov("C", "2026-11-30", -999, "gasto", { categoria: "Renta" }), // otro mes
    ],
    { categorias: [cat("Renta", { necesidad: true }), cat("Cine", { grupo: "Gustos" }), cat("Varios", { grupo: "Hogar" })] },
  );
  const p = plan(d, HOY);
  assert.equal(por(p, "necesidades").llevas, 800_000);
  assert.equal(por(p, "gustos").llevas, 100_000); // 150,000 menos el reembolso de 50,000
  assert.deepEqual([p.por_clasificar!.llevas, p.por_clasificar!.sin_categoria], [70_000 + 20_000 - 90_000, -70_000]);
  assert.deepEqual(p.por_clasificar!.categorias.map((c) => [c.nombre, c.gasto_mes]), [["Varios", 70_000]]);
  assert.deepEqual(p.categorias.map((c) => [c.nombre, c.clase, c.grupo_libre]).sort(), [["Cine", "gusto", true], ["Renta", "necesidad", true], ["Varios", null, false]]);
  const r = calcularResumen(d, HOY);
  assert.equal(p.gasto_mes, r.por_moneda.MXN!.gasto_mes);
  assert.equal(por(p, "necesidades").llevas + por(p, "gustos").llevas + p.por_clasificar!.llevas, r.por_moneda.MXN!.gasto_mes);
});

test("traspaso de ida y vuelta: lo que se saca resta; ahorro a inversión y rendimientos no cuentan", () => {
  const d = datos([
    ...traspaso("C", "A", "2026-12-02", 500_000, "o1"),
    ...traspaso("A", "C", "2026-12-03", 120_000, "o2"),
    ...traspaso("A", "I", "2026-12-04", 300_000, "o3"), // entre cuentas de ahorro: no cuenta
    ...traspaso("C", "I", "2026-12-05", 100_000, "o4"),
    mov("A", "2026-12-06", 7_000, "ingreso", { procedencia: "rendimiento" }),
    mov("A", "2026-12-01", 9_000_000, "saldo_inicial"),
    mov("A", "2026-12-07", 1_000, "ajuste"),
    ...traspaso("C", "A", "2026-11-28", 777_000, "o5"), // otro mes
  ]);
  const p = plan(d, HOY);
  assert.equal(p.ahorro.traspasos, 500_000 - 120_000 + 100_000);
  assert.equal(por(p, "ahorro").llevas, 480_000);
});

test("pago de la tarjeta de compras del mes: no es ahorro; un pago que baja deuda vieja, sí", () => {
  const compras = [mov("T", "2026-12-02", -600_000, "gasto", { categoria: "Cine" })];
  const mismoMes = plan(datos([...compras, ...pagoTarjeta("C", "T", "2026-12-10", 600_000, "p1")]), HOY);
  assert.deepEqual(mismoMes.ahorro.deuda, { pagos: 600_000, compras_con_credito: 600_000, bajo: 0 });
  assert.equal(por(mismoMes, "ahorro").llevas, 0);
  // se pagan 900,000 con 600,000 de compras nuevas: 300,000 bajaron deuda de antes
  const vieja = plan(datos([mov("T", "2026-10-01", -2_000_000, "saldo_inicial"), ...compras, ...pagoTarjeta("C", "T", "2026-12-10", 900_000, "p2")]), HOY);
  assert.equal(vieja.ahorro.deuda.bajo, 300_000);
  assert.equal(por(vieja, "ahorro").llevas, 300_000);
  // nunca resta: comprar más de lo que se paga no da deuda negativa
  assert.equal(plan(datos([...compras, ...pagoTarjeta("C", "T", "2026-12-10", 100_000, "p3")]), HOY).ahorro.deuda.bajo, 0);
});

test("compra a meses: cuenta completa como compra del mes; la cuota de otro mes se ve como pago que baja deuda", () => {
  const d = datos([mov("T", "2026-12-04", -1_200_000, "compra_meses", { categoria: "Cine", meses: 6 }), ...pagoTarjeta("C", "T", "2026-12-10", 200_000, "p1")]);
  const p = plan(d, HOY);
  assert.equal(p.ahorro.deuda.compras_con_credito, 1_200_000);
  assert.equal(p.ahorro.deuda.bajo, 0);
  assert.equal(por(p, "gustos").llevas, 1_200_000);
  // un mes después, sin compras nuevas, pagar la cuota sí baja la deuda
  assert.equal(plan(d, "2027-01-20").ahorro.deuda.bajo, 0);
  const sig = datos([mov("T", "2026-12-04", -1_200_000, "compra_meses", { meses: 6 }), ...pagoTarjeta("C", "T", "2027-01-10", 200_000, "p2")]);
  assert.equal(plan(sig, "2027-01-20").ahorro.deuda.bajo, 200_000);
});

test("dólares: fuera de todo y se avisa; traspasos sin pareja se cuentan aparte, no se suponen", () => {
  const d = datos([sueldo(1_000_000), mov("D", "2026-12-03", 50_000, "ingreso", { moneda: "USD" }), mov("D", "2026-12-04", -20_000, "gasto", { moneda: "USD", categoria: "Renta" }), mov("A", "2026-12-05", 100_000, "traspaso")], { cuentas: [cuenta("C", "corriente"), cuenta("A", "ahorro"), cuenta("D", "corriente", "USD")] });
  const p = plan(d, HOY);
  assert.equal(p.ingreso.recibido, 1_000_000);
  assert.equal(p.gasto_mes, 0);
  assert.equal(p.sin_contar_otras_monedas, true);
  assert.equal(p.ahorro.sin_pareja, 1);
  assert.equal(por(p, "ahorro").llevas, 0);
});

test("el resumen lo expone en pesos, con cuánto queda o de cuánto te pasaste", () => {
  const d = datos([sueldo(1_000_000), mov("C", "2026-12-04", -350_000, "gasto", { categoria: "Cine" })], { colecciones: { plan: "p" }, plan: [reg("p1", { gasto: "50_30_20", pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: null, pago_extra: null })] });
  const r = enPesos(calcularResumen(d, HOY)) as { plan: { lectura: { renglones: { clave: string; meta: string; llevas: string; diferencia: string }[]; ingreso: { base: string } } } };
  assert.equal(r.plan.lectura.ingreso.base, "10000.00");
  const g = r.plan.lectura.renglones.find((x) => x.clave === "gustos")!;
  assert.deepEqual([g.meta, g.llevas, g.diferencia], ["3000.00", "3500.00", "-500.00"]); // te pasaste 500
});

test("70/20/10: vivir (todo el gasto, sin clasificar), ahorro y deudas por separado; el centavo sobrante va a ahorro", () => {
  const d = datos([sueldo(1_000_001), mov("C", "2026-12-03", -300_000, "gasto", { categoria: "Varios" }), ...traspaso("C", "A", "2026-12-04", 150_000, "o1"), mov("T", "2026-10-01", -900_000, "saldo_inicial"), ...pagoTarjeta("C", "T", "2026-12-06", 80_000, "p1")]);
  const p = plan(d, HOY, "70_20_10");
  assert.equal(p.por_clasificar, null);
  assert.deepEqual(p.renglones.map((r) => [r.clave, r.porcentaje, r.meta, r.llevas]), [["vivir", 70, 700_000, 300_000], ["ahorro", 20, 200_001, 150_000], ["deudas", 10, 100_000, 80_000]]);
  assert.equal(p.renglones.reduce((a, r) => a + r.meta!, 0), 1_000_001);
});

test("80/20: gastar y ahorro con deudas juntos", () => {
  const d = datos([sueldo(1_000_000), mov("C", "2026-12-03", -300_000, "gasto"), ...traspaso("C", "A", "2026-12-04", 100_000, "o1"), mov("T", "2026-10-01", -900_000, "saldo_inicial"), ...pagoTarjeta("C", "T", "2026-12-06", 50_000, "p1")]);
  const p = plan(d, HOY, "80_20");
  assert.deepEqual(p.renglones.map((r) => [r.nombre, r.meta, r.llevas]), [["Gastar", 800_000, 300_000], ["Ahorro y deudas", 200_000, 150_000]]);
});

test("a tu medida: tres enteros que suman 100", () => {
  assert.equal(comprobarMedida([60, 25, 15]), null);
  assert.match(comprobarMedida([60, 25, 20])!, /suman 105/);
  assert.match(comprobarMedida([60.5, 24.5, 15])!, /enteros/);
  assert.match(comprobarMedida([-10, 60, 50])!, /enteros/);
  const p = plan(datos([sueldo(1_000_001)]), HOY, "a_tu_medida", [60, 25, 15]);
  assert.deepEqual(p.renglones.map((r) => r.meta), [600_000, 250_000, 150_001]);
});

const guardado = (extra: object) => ({ colecciones: { plan: "p" }, plan: [{ id: "p1", version: 3, d: { gasto: null, pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: null, pago_extra: null, ...extra } }] }) as Partial<Datos>;

test("págate primero: de cada ingreso un porcentaje o un monto fijo; compara con lo apartado y recuerda el último cobro", () => {
  const cobros = [mov("C", "2026-12-01", 1_000_001, "ingreso"), mov("C", "2026-12-15", 500_000, "ingreso"), mov("C", "2026-12-16", 100_000, "ingreso", { procedencia: "apoyo familiar" })];
  const pct = planPagaPrimero(datos(cobros), HOY, { porcentaje: 10, monto: null });
  assert.deepEqual(pct.cobros.map((c) => c.apartar), [100_000, 50_000]); // 10 % de 10,000.01 son 1,000.00 (se trunca el centavo)
  assert.deepEqual([pct.apartar, pct.apartado, pct.falta], [150_000, 0, 150_000]);
  assert.deepEqual(pct.recordar, { fecha: "2026-12-15", importe: 500_000, apartar: 50_000 });
  const fijo = planPagaPrimero(datos(cobros), HOY, { porcentaje: null, monto: 300_000 });
  assert.deepEqual(fijo.cobros.map((c) => c.apartar), [300_000, 300_000]);
  // lo apartado de verdad (traspaso a ahorro, la misma medida del plan por porcentajes) baja lo que falta; sin deuda que baje, nada más cuenta
  const hecho = planPagaPrimero(datos([...cobros, ...traspaso("C", "A", "2026-12-17", 120_000, "o1")]), HOY, { porcentaje: 10, monto: null });
  assert.deepEqual([hecho.apartado, hecho.falta], [120_000, 30_000]);
  // el recordatorio pide lo menor entre lo que tocaba de ese cobro (50,000) y lo que falta (30,000)
  assert.deepEqual(hecho.recordar, { fecha: "2026-12-15", importe: 500_000, apartar: 30_000 });
  const cumplido = planPagaPrimero(datos([...cobros, ...traspaso("C", "A", "2026-12-17", 200_000, "o1")]), HOY, { porcentaje: 10, monto: null });
  assert.deepEqual([cumplido.falta, cumplido.recordar], [0, null]);
  // un monto fijo nunca pasa de lo cobrado
  assert.equal(planPagaPrimero(datos([mov("C", "2026-12-01", 20_000, "ingreso")]), HOY, { porcentaje: null, monto: 300_000 }).apartar, 20_000);
});

test("sin plan elegido, o con «ninguno», no hay lectura; sin la colección se dice que no está disponible", () => {
  assert.deepEqual(lecturaDePlan(datos([sueldo(1)]), HOY), { disponible: false, version: null, elegido: null, lectura: null, estrategia: { elegida: null, pago_extra: null, lectura: null } });
  assert.deepEqual(lecturaDePlan(datos([sueldo(1)], guardado({ gasto: null })), HOY), { disponible: true, version: 3, elegido: null, lectura: null, estrategia: { elegida: null, pago_extra: null, lectura: null } });
  const l = lecturaDePlan(datos([sueldo(1_000_000)], guardado({ gasto: "a_tu_medida", pct_1: 40, pct_2: 40, pct_3: 20 })), HOY);
  assert.equal(l.version, 3);
  assert.deepEqual((l.lectura as ReturnType<typeof plan>).renglones.map((r) => r.meta), [400_000, 400_000, 200_000]);
  assert.equal(lecturaDePlan(datos([sueldo(1_000_000)], guardado({ gasto: "paga_primero", apartar_pct: 10 })), HOY).lectura!.tipo, "paga_primero");
});

test("pagar la tarjeta o un préstamo desde el ahorro baja la deuda y también el ahorro: neto cero, no ahorro nuevo", () => {
  const d = datos([sueldo(1_000_000), mov("T", "2026-10-01", -900_000, "saldo_inicial"), mov("A", "2026-10-01", 800_000, "saldo_inicial"), ...pagoTarjeta("A", "T", "2026-12-10", 500_000, "p1")]);
  const p = plan(d, HOY, "80_20");
  assert.deepEqual([p.ahorro.traspasos, p.ahorro.pagos_desde_ahorro, p.ahorro.deuda.bajo], [-500_000, 500_000, 500_000]);
  assert.equal(por(p, "ahorro").llevas, 0);
  // en 70/20/10 el ahorro baja y la deuda sube, cada uno en su renglón
  const s = plan(d, HOY, "70_20_10");
  assert.deepEqual(s.renglones.map((r) => [r.clave, r.llevas]), [["vivir", 0], ["ahorro", -500_000], ["deudas", 500_000]]);
  // pagar desde la cuenta corriente sí cuenta como deuda que bajó y no toca el ahorro
  const corriente = plan(datos([sueldo(1_000_000), mov("T", "2026-10-01", -900_000, "saldo_inicial"), ...pagoTarjeta("C", "T", "2026-12-10", 500_000, "p1")]), HOY, "70_20_10");
  assert.deepEqual(corriente.renglones.map((r) => r.llevas), [0, 0, 500_000]);
  // un pago desde ahorro a un préstamo, igual
  const prestamo = datos([sueldo(1_000_000), mov("P", "2026-10-01", -900_000, "saldo_inicial"), ...pagoTarjeta("A", "P", "2026-12-10", 200_000, "p2")], { cuentas: [cuenta("C", "corriente"), cuenta("A", "ahorro"), cuenta("P", "prestamo")] });
  assert.equal(plan(prestamo, HOY, "80_20").renglones[1]!.llevas, 0);
});

test("un reembolso a la tarjeta mayor que las compras no hace negativas las compras con crédito ni cuenta como pago tuyo", () => {
  const d = [mov("T", "2026-12-02", -100_000, "gasto", { categoria: "Cine" }), mov("T", "2026-12-03", 300_000, "reembolso", { categoria: "Cine" })];
  const sin = plan(datos(d), HOY);
  assert.deepEqual(sin.ahorro.deuda, { pagos: 0, compras_con_credito: 0, bajo: 0 });
  assert.equal(sin.gasto_mes, -200_000); // el reembolso ya restó del gasto
  assert.equal(plan(datos([...d, mov("T", "2026-10-01", -900_000, "saldo_inicial"), ...pagoTarjeta("C", "T", "2026-12-10", 50_000, "p1")]), HOY).ahorro.deuda.bajo, 50_000);
});

test("si por una carrera hubiera dos registros del plan, todos leen el de id menor", () => {
  const a = { id: "a-1", version: 2, d: { gasto: "80_20", pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: null, pago_extra: null } };
  const b = { id: "b-2", version: 5, d: { ...a.d, gasto: "70_20_10" } };
  for (const orden of [[a, b], [b, a]]) {
    const dd = datos([sueldo(1)], { colecciones: { plan: "p" }, plan: orden });
    assert.equal(planVivo(dd)!.id, "a-1");
    assert.deepEqual([lecturaDePlan(dd, HOY).elegido!.gasto, lecturaDePlan(dd, HOY).version], ["80_20", 2]);
  }
});

const conTope = (id: string, tope: number | null, extra: object = {}) => cat(id, { tope_mensual: tope, ...extra });

test("base cero: ingreso (recibido y por llegar) menos topes menos ahorro previsto; negativo si se asignó de más; no mira el gasto real", () => {
  const cats = [conTope("Renta", 800_000), conTope("Comida", 300_000), conTope("Cine", null)];
  const d = datos([sueldo(1_500_000), mov("C", "2026-12-05", -9_999_999, "gasto", { categoria: "Renta" })], { categorias: cats });
  const p = planBaseCero(d, HOY, 200_000);
  assert.deepEqual([p.ingreso.base, p.topes, p.ahorro_previsto, p.por_asignar, p.sin_topes], [1_500_000, 1_100_000, 200_000, 200_000, false]); // el gasto real no cambia nada
  assert.equal(planBaseCero(d, HOY, 500_000).por_asignar, -100_000); // asignaste 1,000.00 de más
  assert.equal(planBaseCero(datos([sueldo(1_500_000)], { categorias: [conTope("Renta", null)] }), HOY, 0).sin_topes, true);
  // sin ingreso: no hay por asignar que decir
  assert.equal(planBaseCero(datos([], { categorias: cats }), HOY, 0).sin_ingreso, true);
  // ingreso por llegar suma
  const ingreso = reg("n", { nombre: "Nómina", clase: null, monto: 1_000_000, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2026-12-28", cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
  assert.deepEqual([planBaseCero(datos([sueldo(1_500_000)], { categorias: cats, ingresos_recurrentes: [ingreso] }), HOY, 0).ingreso.esperado], [1_000_000]);
});

test("base cero y sobres: la sugerencia es lo gastado el mes pasado, por categoría", () => {
  const d = datos([sueldo(1_000_000), mov("C", "2026-11-10", -250_000, "gasto", { categoria: "Comida" }), mov("C", "2026-11-30", -50_000, "gasto", { categoria: "Comida" }), mov("C", "2026-10-31", -777, "gasto", { categoria: "Comida" }), mov("C", "2026-12-02", -10_000, "gasto", { categoria: "Comida" })], { categorias: [conTope("Comida", null)] });
  const c = planBaseCero(d, HOY, 0).categorias[0]!;
  assert.deepEqual([c.mes_pasado, c.gasto_mes, c.tope], [300_000, 10_000, null]);
});

test("sobres: del más usado al más holgado, lo que queda en cada uno y el gasto sin sobre aparte (con sin categoría y reembolsos)", () => {
  const cats = [conTope("Comida", 300_000), conTope("Ocio", 100_000), conTope("Renta", 800_000), conTope("Varios", null)];
  const d = datos(
    [
      sueldo(2_000_000),
      mov("C", "2026-12-02", -200_000, "gasto", { categoria: "Comida" }), // 66.7 %
      mov("C", "2026-12-03", -130_000, "gasto", { categoria: "Ocio" }), // 130 %: ya se acabó
      mov("C", "2026-12-04", -400_000, "gasto", { categoria: "Renta" }), // 50 %
      mov("C", "2026-12-05", -70_000, "gasto", { categoria: "Varios" }),
      mov("C", "2026-12-06", -20_000, "gasto"),
      mov("C", "2026-12-07", 5_000, "reembolso"),
    ],
    { categorias: cats },
  );
  const p = planSobres(d, HOY);
  assert.deepEqual(p.sobres.map((x) => [x.nombre, x.restante]), [["Ocio", -30_000], ["Comida", 100_000], ["Renta", 400_000]]);
  assert.equal(p.sin_sobre, 70_000 + 20_000 - 5_000);
  assert.equal(p.sobres.reduce((a, x) => a + x.gasto, 0) + p.sin_sobre, p.gasto_mes);
  // empate de uso: orden fijo por restante y nombre
  const e = planSobres(datos([sueldo(1)], { categorias: [conTope("B", 100), conTope("A", 100)] }), HOY);
  assert.deepEqual(e.sobres.map((x) => x.nombre), ["A", "B"]);
});

test("ingreso por llegar: uno ligado a su recurrente que no avanzó no se cuenta dos veces; uno sin ligar solo se avisa", () => {
  const ingreso = (siguiente: string) => reg("n", { nombre: "Nómina", clase: null, monto: 1_500_000, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: siguiente, cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
  // el depósito ligado (fuente «n») es de la misma fecha que la siguiente fecha sin avanzar: ya llegó
  const ligado = planPagaPrimero(datos([mov("C", "2026-12-15", 1_500_000, "ingreso", { fuente: "n" })], { ingresos_recurrentes: [ingreso("2026-12-15")] }), HOY, { porcentaje: 10, monto: null });
  assert.deepEqual([ligado.ingreso.recibido, ligado.ingreso.esperado, ligado.ingreso.base, ligado.ingreso.sin_ligar], [1_500_000, 0, 1_500_000, false]);
  // sin ligar: no se puede saber con certeza si es el mismo; se cuenta y se avisa
  const suelto = planPagaPrimero(datos([mov("C", "2026-12-15", 1_500_000, "ingreso")], { ingresos_recurrentes: [ingreso("2026-12-15")] }), HOY, { porcentaje: 10, monto: null });
  assert.deepEqual([suelto.ingreso.recibido, suelto.ingreso.esperado, suelto.ingreso.sin_ligar], [1_500_000, 1_500_000, true]);
  // un recurrente avanzado de verdad (siguiente fecha después del depósito) sigue esperando su próximo pago
  const avanzado = planPagaPrimero(datos([mov("C", "2026-12-15", 1_500_000, "ingreso", { fuente: "n" })], { ingresos_recurrentes: [ingreso("2026-12-31")] }), HOY, { porcentaje: 10, monto: null });
  assert.deepEqual([avanzado.ingreso.esperado, avanzado.ingreso.sin_ligar], [1_500_000, false]);
});

test("ritmo: entre los días que faltan con hoy incluido, hacia abajo al centavo; el último día es todo lo que queda", () => {
  assert.deepEqual(ritmoDeGasto(31_000, "2026-12-01"), { por_dia: 1_000, dia_final: 31 });
  assert.deepEqual(ritmoDeGasto(10_000, "2026-12-20"), { por_dia: 833, dia_final: 31 }); // 12 días: 833.33 → 833
  assert.deepEqual(ritmoDeGasto(5_000, "2026-12-31"), { por_dia: 5_000, dia_final: 31 });
  assert.deepEqual(ritmoDeGasto(5_000, "2028-02-28"), { por_dia: 2_500, dia_final: 29 }); // bisiesto: faltan 2 días
});

test("ritmo: sin meta, pasado, en cero o sin un centavo por día, no se dice", () => {
  assert.equal(ritmoDeGasto(null, HOY), null);
  assert.equal(ritmoDeGasto(0, HOY), null);
  assert.equal(ritmoDeGasto(-500, HOY), null);
  assert.equal(ritmoDeGasto(11, HOY), null); // 12 días y 11 centavos
});

test("ritmo y cumplir en la tarjeta: solo el gasto lleva ritmo; ahorro y deudas no; pasarse no cumple", () => {
  const d = datos([sueldo(1_000_000), mov("C", "2026-12-04", -350_000, "gasto", { categoria: "Cine" }), mov("C", "2026-12-05", -100_000, "gasto", { categoria: "Renta" })]);
  const p = plan(d, HOY);
  assert.deepEqual(p.renglones.map((r) => [r.clave, r.ritmo, r.cumple]), [["necesidades", { por_dia: Math.floor(400_000 / 12), dia_final: 31 }, true], ["gustos", null, false], ["ahorro", null, false]]);
  const sin = plan(datos([mov("C", "2026-12-05", -100_000, "gasto", { categoria: "Renta" })]), HOY);
  assert.deepEqual(sin.renglones.map((r) => [r.ritmo, r.cumple]), [[null, null], [null, null], [null, null]]);
  const s = planSobres(datos([sueldo(1_000_000), mov("C", "2026-12-04", -100_000, "gasto", { categoria: "Comida" })], { categorias: [cat("Comida", { tope_mensual: 300_000 }), cat("Ocio", { tope_mensual: 50_000 })] }), HOY);
  assert.deepEqual(s.sobres.map((x) => [x.nombre, x.ritmo?.por_dia ?? null]), [["Comida", Math.floor(200_000 / 12)], ["Ocio", Math.floor(50_000 / 12)]]);
});

test("meses anteriores: el mes en curso da exacto lo de la tarjeta; uno pasado usa su último día", () => {
  const d = datos([sueldo(1_000_000), mov("C", "2026-12-04", -350_000, "gasto", { categoria: "Cine" }), mov("C", "2026-12-18", -50_000, "gasto", { categoria: "Renta" }), mov("C", "2026-12-28", -999_000, "gasto", { categoria: "Renta" })]);
  const tarjeta = plan(d, HOY);
  const hoy = mesDelPlan(d, "2026-12", HOY, "50_30_20");
  assert.deepEqual(hoy.renglones.map((r) => [r.clave, r.meta, r.llevas, r.cumple]), tarjeta.renglones.map((r) => [r.clave, r.meta, r.llevas, r.cumple]));
  assert.equal(hoy.base, tarjeta.ingreso.base);
  // visto desde enero, diciembre ya es pasado y cuenta hasta el 31: entra lo del día 28
  const pasado = mesDelPlan(d, "2026-12", "2027-01-10", "50_30_20");
  assert.equal(pasado.renglones[0]!.llevas, 50_000 + 999_000);
});

test("meses anteriores: hasta 6, del más reciente al más antiguo, sin pasar del primer movimiento; cruza el año", () => {
  const plan503020 = { gasto: "50_30_20", pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: null, pago_extra: null };
  const movs = [mov("C", "2026-09-01", 500_000, "ingreso"), mov("C", "2026-10-02", -100_000, "gasto", { categoria: "Renta" }), mov("C", "2026-12-01", 500_000, "ingreso")];
  const r = mesesAnterioresDelPlan(datos(movs, { colecciones: { plan: "p" }, plan: [reg("p1", plan503020)] }), "2027-02-10");
  assert.deepEqual(r.meses.map((m) => m.mes), ["2027-01", "2026-12", "2026-11", "2026-10", "2026-09"]);
  // enero y noviembre no tienen ingreso: no hay metas ni cumplimiento
  assert.deepEqual(r.meses.map((m) => [m.sin_ingreso, m.cumple]), [[true, null], [false, false], [true, null], [true, null], [false, false]]);
  assert.deepEqual(r.meses[0]!.renglones.map((x) => x.meta), [null, null, null]);
  // el ahorro no llevado no cumple, el gasto sí
  assert.deepEqual(r.meses[1]!.renglones.map((x) => [x.clave, x.cumple]), [["necesidades", true], ["gustos", true], ["ahorro", false]]);
  const largo = mesesAnterioresDelPlan(datos([mov("C", "2025-01-05", 100, "ingreso")], { colecciones: { plan: "p" }, plan: [reg("p1", plan503020)] }), "2027-02-10");
  assert.equal(largo.meses.length, 6);
});

test("meses anteriores: un mes con devoluciones que lo dejan en negativo no rompe nada; otros planes no aplican", () => {
  const plan503020 = { gasto: "50_30_20", pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null, estrategia_deudas: null, pago_extra: null };
  const d = datos([mov("C", "2026-11-01", 1_000_000, "ingreso"), mov("C", "2026-11-05", 20_000, "reembolso", { categoria: "Renta" })], { colecciones: { plan: "p" }, plan: [reg("p1", plan503020)] });
  const n = mesesAnterioresDelPlan(d, HOY).meses.find((m) => m.mes === "2026-11")!;
  assert.deepEqual([n.renglones[0]!.llevas, n.renglones[0]!.cumple, n.cumple], [-20_000, true, false]);
  const otro = mesesAnterioresDelPlan(datos([sueldo(1)], { colecciones: { plan: "p" }, plan: [reg("p1", { ...plan503020, gasto: "sobres" })] }), HOY);
  assert.deepEqual([otro.aplica, otro.meses.length], [false, 0]);
  assert.deepEqual(mesesAnterioresDelPlan(datos([sueldo(1)]), HOY), { aplica: false, tipo: null, meses: [] });
});

test("meses anteriores: un ingreso recurrente atrasado que nunca cayó no infla un mes pasado", () => {
  const nomina = reg("n", { nombre: "Nómina", clase: null, monto: 1_500_000, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2026-11-15", cuenta: "C", categoria: null, estado: "activo", bruto: null, retencion: null } as never);
  const d = datos([mov("C", "2026-11-01", 200_000, "ingreso")], { ingresos_recurrentes: [nomina] });
  assert.equal(mesDelPlan(d, "2026-11", HOY, "50_30_20").base, 200_000);
  assert.equal(mesDelPlan(d, "2026-12", HOY, "50_30_20").base, plan(d, HOY).ingreso.base);
});

test("lo que falta clasificar no se presume: baja el ritmo y deja en duda si se cumplió", () => {
  const con = (suelto: number) => datos([sueldo(1_000_000), mov("C", "2026-12-05", -100_000, "gasto", { categoria: "Renta" }), mov("C", "2026-12-06", -suelto, "gasto")]);
  // quedan 400,000 en necesidades y 300,000 en gustos; 250,000 sin clasificar caben en cualquiera
  assert.deepEqual(plan(con(250_000), HOY).renglones.map((r) => [r.ritmo?.por_dia ?? null, r.cumple]), [[Math.floor(150_000 / 12), true], [Math.floor(50_000 / 12), true], [null, false]]);
  // 350,000 ya no caben en gustos
  assert.deepEqual(plan(con(350_000), HOY).renglones.map((r) => [r.ritmo?.por_dia ?? null, r.cumple]), [[Math.floor(50_000 / 12), true], [null, null], [null, false]]);
  const ahorra = mesDelPlan(datos([sueldo(1_000_000), mov("C", "2026-12-06", -600_000, "gasto")]), "2026-12", HOY, "50_30_20");
  assert.deepEqual([ahorra.renglones.map((r) => r.cumple), ahorra.cumple], [[null, null, false], false]);
});
