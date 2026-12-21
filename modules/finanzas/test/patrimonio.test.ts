import assert from "node:assert/strict";
import { test } from "node:test";
import { computeBlock, validateDashboard } from "@nodo/blocks";
import type { Datos, Movimiento, Reg } from "../src/leer.ts";
import { calcularResumen, paraBloques } from "../src/resumen.ts";
import { patrimonioPorSemana } from "../src/series.ts";
import { tableroFinanzas } from "../src/tableros.ts";

const HOY = "2026-12-13";
const reg = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const cuenta = (id: string, clase: string, moneda = "MXN") => reg(id, { nombre: id, clase, moneda, banco: null, terminaciones: null, dia_corte: null, dia_pago: null, limite: null, tasa: null, pago_minimo: null, paga_con: null } as never);
const mov = (id: string, c: string, fecha: string, importe: number, clase: Movimiento["clase"], moneda = "MXN") => reg(id, { cuenta: c, fecha, importe, moneda, clase, concepto: "x", operacion: null, categoria: null, origen: null, tipo_cambio: null, fuente: null, esperado: null });

function datos(parte: Partial<Datos>): Datos {
  return { area: "a", colecciones: {}, cuentas: [], movimientos: [], cuotas: [], categorias: [], recurrentes: [], metas: [], aportes: [], por_confirmar: [], tipos_de_cambio: [], ingresos_recurrentes: [], valuaciones: [], condiciones: [], retenciones: [], regimenes_de_retiro: [], aportaciones_retiro: [], topes_de_retiro: [], umas: [], subvalores: [], ...parte };
}

// Un caso hecho a mano, en centavos: lo que se tiene (cuentas, ahorro, inversiones al valor capturado), lo que se debe
// (tarjeta con la compra a meses completa, préstamo) y un saldo a favor.
const base = () =>
  datos({
    cuentas: [cuenta("C", "corriente"), cuenta("E", "efectivo"), cuenta("A", "ahorro"), cuenta("I", "inversion"), cuenta("R", "retiro"), cuenta("T", "credito"), cuenta("P", "prestamo"), cuenta("B", "credito")],
    movimientos: [
      mov("1", "C", "2026-10-01", 1_000_000, "saldo_inicial"),
      mov("2", "C", "2026-11-01", -300_000, "traspaso"), // el aporte a la inversión sale de la cuenta...
      mov("3", "I", "2026-11-01", 300_000, "traspaso"), // ...y entra a la inversión: cada lado cuenta una vez
      mov("4", "C", "2026-11-10", -50_000, "gasto"),
      mov("5", "E", "2026-10-01", 20_000, "saldo_inicial"),
      mov("6", "A", "2026-10-01", 500_000, "saldo_inicial"),
      mov("7", "R", "2026-10-01", 100_000, "saldo_inicial"),
      mov("8", "T", "2026-11-20", -300_000, "gasto"),
      mov("9", "T", "2026-11-25", -1_200_000, "compra_meses"),
      mov("10", "P", "2026-10-01", -4_000_000, "saldo_inicial"),
      mov("11", "B", "2026-12-01", 50_000, "ajuste"),
    ],
    // seis cuotas pendientes de la compra a meses: ya están dentro del saldo de la tarjeta, no se suman
    cuotas: Array.from({ length: 6 }, (_, k) => reg(`q${k}`, { cuenta: "T", fecha: `2027-0${k + 1}-05`, monto: 200_000, moneda: "MXN", numero: k + 1, operacion: null, concepto: "Compra" })),
    // una meta es dinero apartado dentro de una cuenta: no es otro dinero
    metas: [reg("m", { nombre: "Viaje", objetivo: 500_000, moneda: "MXN", limite: null, cuenta: "C" })],
    aportes: [reg("ap", { meta: "m", fecha: "2026-11-02", monto: 100_000, moneda: "MXN" })],
    valuaciones: [reg("v1", { cuenta: "I", fecha: "2026-11-15", valor: 310_000, moneda: "MXN" }), reg("v2", { cuenta: "I", fecha: "2026-12-05", valor: 340_000, moneda: "MXN" })],
  });

test("patrimonio: tienes (cuentas, ahorro, inversiones a su valor, a favor) menos debes (tarjeta completa y préstamo), sin contar nada dos veces", () => {
  const t = calcularResumen(base(), HOY).por_moneda.MXN!;
  assert.equal(t.disponible, 650_000 + 20_000 + 500_000);
  assert.equal(t.inversiones, 340_000 + 100_000); // I a su último valor; R, sin valor, por lo aportado
  assert.equal(t.a_favor, 50_000);
  assert.equal(t.deuda, 1_500_000 + 4_000_000);
  assert.equal(t.tienes, 1_170_000 + 440_000 + 50_000);
  assert.equal(t.neto, 1_660_000 - 5_500_000); // negativo: debe más de lo que tiene
  assert.equal(t.neto, t.tienes - t.deuda);
});

test("«Libre después de deudas»: lo líquido (sin inversiones ni retiro) menos lo que se debe; «Disponible» sigue igual y avisa si es negativo", () => {
  const d = base();
  const cifra = (r: ReturnType<typeof calcularResumen>, clave: string) => (paraBloques(r, d)(clave) as { cifra: { valor: number; nota?: string; meta?: number } }).cifra;
  const r = calcularResumen(d, HOY);
  // 11,700 líquidos menos 55,000 de deuda: negativo, y la nota lo dice
  const libre = cifra(r, "patrimonio_libre");
  assert.equal(libre.valor, 1_170_000 - 5_500_000);
  assert.match(libre.nota!, /Debes más/);
  assert.equal(libre.meta, r.por_moneda.MXN!.tienes);
  assert.equal(cifra(r, "patrimonio_disponible").valor, 1_170_000);
  // sin deudas queda lo líquido; las inversiones y el retiro no cuentan
  const sinDeuda = calcularResumen({ ...d, movimientos: d.movimientos.filter((m) => !["8", "9", "10"].includes(m.id)) }, HOY);
  const l = cifra(sinDeuda, "patrimonio_libre");
  assert.equal(l.valor, 1_170_000);
  assert.doesNotMatch(l.nota!, /Debes más/);
});

test("una inversión con valor captura la ganancia y sin valor cuenta por lo aportado; el traspaso no se cuenta en los dos lados", () => {
  const d = base();
  const sin = calcularResumen({ ...d, valuaciones: [] }, HOY).por_moneda.MXN!;
  const con = calcularResumen(d, HOY).por_moneda.MXN!;
  assert.equal(con.neto - sin.neto, 340_000 - 300_000);
  // sacar 3,000 de la cuenta para invertirlos no cambia el patrimonio
  const sinTraspaso = calcularResumen({ ...d, valuaciones: [], movimientos: d.movimientos.filter((m) => m.id !== "2" && m.id !== "3") }, HOY).por_moneda.MXN!;
  assert.equal(sin.neto, sinTraspaso.neto);
});

test("dos monedas: el total en pesos usa el tipo de cambio guardado y dice su fecha; sin uno reciente no se inventa", () => {
  const d = base();
  const dolares = { cuentas: [...d.cuentas, cuenta("U", "corriente", "USD")], movimientos: [...d.movimientos, mov("12", "U", "2026-12-01", 10_000, "saldo_inicial", "USD")] };
  const con = calcularResumen({ ...d, ...dolares, tipos_de_cambio: [reg("t", { fecha: "2026-12-12", moneda: "USD", pesos: 18.5 })] }, HOY);
  assert.equal(con.por_moneda.USD!.neto, 10_000);
  assert.equal(con.total_en_pesos!.neto, con.por_moneda.MXN!.neto + 185_000);
  assert.equal(con.total_en_pesos!.neto, con.total_en_pesos!.tienes - con.total_en_pesos!.deuda);
  assert.equal(con.total_en_pesos!.fecha, "2026-12-12");
  const nota = (paraBloques(con, { ...d, ...dolares })("patrimonio") as { cifra: { nota?: string } }).cifra.nota;
  assert.match(nota!, /18\.50 por dólar, del 12 dic 2026/);

  const viejo = calcularResumen({ ...d, ...dolares, tipos_de_cambio: [reg("t", { fecha: "2026-11-01", moneda: "USD", pesos: 18.5 })] }, HOY);
  assert.equal(viejo.total_en_pesos, null);
  const sinTc = paraBloques(viejo, { ...d, ...dolares })("patrimonio") as { cifra: { valor: number; nota?: string } };
  assert.equal(sinTc.cifra.valor, viejo.por_moneda.MXN!.neto);
  assert.match(sinTc.cifra.nota!, /No incluye tus cuentas en dólares/);
  // solo en pesos no hay nada que aclarar
  assert.equal((paraBloques(calcularResumen(d, HOY), d)("patrimonio") as { cifra: { nota?: string } }).cifra.nota, undefined);
});

test("la serie del patrimonio termina en el neto de hoy y mueve la inversión con su valor de cada fecha", () => {
  const d = base();
  const serie = patrimonioPorSemana(d, HOY, undefined, 12);
  assert.equal(serie.at(-1)!.valor, calcularResumen(d, HOY).por_moneda.MXN!.neto);
  assert.ok(serie.every((p, i) => i === 0 || p.fecha > serie[i - 1]!.fecha));
  // al 2026-11-08 la inversión valía lo aportado (sin valor capturado todavía)
  const antes = serie.find((p) => p.fecha === "2026-11-08")!;
  assert.equal(antes.valor, 1_000_000 - 300_000 + 300_000 + 20_000 + 500_000 + 100_000 - 4_000_000);
  assert.deepEqual(patrimonioPorSemana(datos({}), HOY), []);
});

test("el tablero de Finanzas valida y calcula arriba el patrimonio, su frase y su desglose", () => {
  const [finanzas] = tableroFinanzas({ movimientos: "00000000-0000-7000-8000-000000000001", por_confirmar: "00000000-0000-7000-8000-000000000002", cuentas: "00000000-0000-7000-8000-000000000003" });
  const def = validateDashboard(finanzas!.definicion) as { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] };
  const d = base();
  const resumen = paraBloques(calcularResumen(d, HOY), d);
  const calculados = Object.fromEntries(def.bloques.filter((b) => b.opciones.resumen || b.tipo === "tira").map((b) => [b.id, computeBlock(b as never, () => undefined, HOY, resumen)])) as Record<string, any>;
  assert.equal(calculados.patrimonio.valor, -3_840_000);
  assert.ok(calculados.patrimonio.serie.length >= 2);
  assert.deepEqual(calculados.desglose.cifras.map((c: { titulo: string; valor: number }) => [c.titulo, c.valor]), [["Tienes", 1_660_000], ["Debes", 5_500_000], ["Libre después de deudas", 1_170_000 - 5_500_000]]);
  assert.deepEqual(calculados.partes.filas.map((f: { valores: { nombre: string; monto: number } }) => [f.valores.nombre, f.valores.monto]), [["En cuentas", 670_000], ["Ahorro", 500_000], ["Inversiones", 440_000], ["Tarjetas", -1_450_000], ["Préstamos", -4_000_000]]);
  assert.equal(def.bloques[0]!.id, "patrimonio");
});
