import assert from "node:assert/strict";
import { test } from "node:test";
import { estadoDeCuenta } from "../src/calculos.ts";
import { amortizar, apartadoDeMeta, apartadoMensual, ingresosPorMes, ocurrencias, posicion, primerPago, proyectar } from "../src/planeacion.ts";
import type { EntradaProyeccion } from "../src/planeacion.ts";

// Cálculos a mano, todo en centavos. El préstamo de las pruebas: 12,000.00 al 12 % anual (1 % al mes) con pagos de 2,000.00.

test("amortización con interés: 12,000.00 al 1 % mensual con pagos de 2,000.00 se liquida en 7 pagos", () => {
  const t = amortizar(1_200_000, 12, 200_000, "2027-01-10", 10);
  assert.deepEqual(
    t.filas.map((f) => [f.numero, f.fecha, f.pago, f.interes, f.capital, f.saldo]),
    [
      [1, "2027-01-10", 200_000, 12_000, 188_000, 1_012_000],
      [2, "2027-02-10", 200_000, 10_120, 189_880, 822_120],
      [3, "2027-03-10", 200_000, 8_221, 191_779, 630_341],
      [4, "2027-04-10", 200_000, 6_303, 193_697, 436_644],
      [5, "2027-05-10", 200_000, 4_366, 195_634, 241_010],
      [6, "2027-06-10", 200_000, 2_410, 197_590, 43_420],
      [7, "2027-07-10", 43_854, 434, 43_420, 0],
    ],
  );
  assert.deepEqual([t.liquidacion, t.intereses, t.total, t.sin_fin], ["2027-07-10", 43_854, 1_243_854, false]);
});

test("amortización: sin interés, el último pago es lo que falta; si el pago no cubre el interés, nunca se liquida", () => {
  const t = amortizar(100_000, null, 30_000, "2027-01-31");
  assert.deepEqual(t.filas.map((f) => [f.fecha, f.pago]), [["2027-01-31", 30_000], ["2027-02-28", 30_000], ["2027-03-31", 30_000], ["2027-04-30", 10_000]]);
  assert.equal(t.liquidacion, "2027-04-30");
  const mal = amortizar(1_200_000, 12, 12_000, "2027-01-10");
  assert.deepEqual([mal.sin_fin, mal.liquidacion, mal.filas.length], [true, null, 0]);
  // 12,000 de interés en el primer mes y un pago de 12,001: baja un centavo por mes, pasa de 50 años
  assert.equal(amortizar(1_200_000, 12, 12_001, "2027-01-10").sin_fin, true);
});

test("el primer pago es el día de pago que sigue a hoy, o dentro de un mes", () => {
  assert.equal(primerPago(10, "2026-12-13"), "2027-01-10");
  assert.equal(primerPago(25, "2026-12-13"), "2026-12-25");
  assert.equal(primerPago(null, "2026-12-13"), "2027-01-13");
});

test("fechas que se repiten: quincenal el 15 y el último día; mensual conserva su día aunque el mes sea corto", () => {
  assert.deepEqual(ocurrencias("2026-12-15", "quincenal", null, "2027-02-28"), ["2026-12-15", "2026-12-31", "2027-01-15", "2027-01-31", "2027-02-15", "2027-02-28"]);
  assert.deepEqual(ocurrencias("2027-01-31", "mensual", null, "2027-03-31"), ["2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.deepEqual(ocurrencias("2026-12-01", "semanal", null, "2026-12-20"), ["2026-12-01", "2026-12-08", "2026-12-15"]);
  assert.deepEqual(ocurrencias("2027-01-01", "mensual", null, "2026-12-31"), []);
});

test("ingresos por mes: lo esperado de lo registrado contra lo que cayó, y lo que falta por llegar", () => {
  const sueldo = { nombre: "Sueldo", monto: 2_000_000, moneda: "MXN", frecuencia: "mensual" as const, dia: null, siguiente_fecha: "2027-01-15", estado: "activo" };
  const bono = { nombre: "Bono", monto: 500_000, moneda: "MXN", frecuencia: "anual" as const, dia: null, siguiente_fecha: "2027-02-01", estado: "estimado" };
  const depositos = [{ fuente: "s", fecha: "2026-12-15", importe: 1_950_000, esperado: 2_000_000, moneda: "MXN" }, { fuente: null, fecha: "2026-12-20", importe: 99, esperado: null, moneda: "MXN" }];
  const p = ingresosPorMes([sueldo, bono], depositos, ["2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(p.map((x) => [x.mes, x.esperado, x.real, x.diferencia, x.pendiente]), [
    ["2026-12", 2_000_000, 1_950_000, -50_000, 0],
    ["2027-01", 0, 0, 0, 2_000_000],
    ["2027-02", 0, 0, 0, 2_000_000],
  ]);
});

test("metas: lo que falta se reparte por mes hasta la fecha límite, el resto en el primero", () => {
  assert.deepEqual(apartadoDeMeta(240_000, "2026-12", "2027-02-28"), [80_000, 80_000, 80_000]);
  assert.deepEqual(apartadoDeMeta(100_000, "2026-12", "2027-02-28"), [33_334, 33_333, 33_333]);
  assert.deepEqual(apartadoDeMeta(100_000, "2026-12", "2026-12-31"), [100_000]);
  assert.deepEqual(apartadoDeMeta(100_000, "2026-12", "2026-11-30"), []);
  assert.deepEqual(apartadoDeMeta(0, "2026-12", "2027-02-28"), []);
});

test("apartado mensual: lo que falta entre los meses que quedan, hacia arriba, y casos límite", () => {
  const meta = (o: Partial<Parameters<typeof apartadoMensual>[0]>) => ({ objetivo: 600_000, limite: "2027-05-31", guardado: 100_000, moneda: "MXN", ...o });
  // de dic a may son 6 meses: 5,000.00 / 6 = 833.33 y sobra, sube a 833.34
  assert.deepEqual(apartadoMensual(meta({}), "2026-12-21"), { aparta_al_mes: 83_334, nota: "Aparta $833.34 al mes para llegar el 31 de mayo de 2027" });
  assert.equal(apartadoMensual(meta({ objetivo: 700_000 }), "2026-12-21")?.aparta_al_mes, 100_000);
  assert.equal(apartadoMensual(meta({ limite: null }), "2026-12-21"), null);
  assert.equal(apartadoMensual(meta({ objetivo: null }), "2026-12-21"), null);
  assert.deepEqual(apartadoMensual(meta({ guardado: 600_000, limite: null }), "2026-12-21"), { aparta_al_mes: null, nota: "Lista" });
  assert.deepEqual(apartadoMensual(meta({ guardado: 900_000 }), "2026-12-21"), { aparta_al_mes: null, nota: "Lista" });
  // vence este mes: todo lo que falta, también el último día
  assert.equal(apartadoMensual(meta({ limite: "2026-12-31" }), "2026-12-31")?.aparta_al_mes, 500_000);
  // vencida sin cumplir: lo dice y no divide
  assert.deepEqual(apartadoMensual(meta({ limite: "2026-11-30" }), "2026-12-21"), { aparta_al_mes: null, nota: "Venció el 30 de noviembre y aún faltan $5,000.00" });
  // cambio de año: dic y ene son 2 meses
  assert.equal(apartadoMensual(meta({ limite: "2027-01-15" }), "2026-12-31")?.aparta_al_mes, 250_000);
  // otra moneda: se dice con su clave y no se mezcla
  assert.equal(apartadoMensual(meta({ moneda: "USD", limite: "2026-12-31" }), "2026-12-21")?.nota, "Aparta $5,000.00 USD al mes para llegar el 31 de diciembre");
});

test("inversión: lo aportado es la suma de sus movimientos y el rendimiento se mide contra el último valor", () => {
  const movs = [{ importe: 500_000 }, { importe: 100_000 }, { importe: -50_000 }];
  const valores = [{ fecha: "2026-12-10", valor: 610_000 }, { fecha: "2026-12-12", valor: 590_000 }];
  const p = posicion(movs, valores, "2026-12-13");
  assert.deepEqual([p.aportes, p.retiros, p.aportado, p.n_aportes, p.valor, p.valor_al, p.rendimiento, p.rendimiento_pct, p.desactualizado], [600_000, 50_000, 550_000, 2, 590_000, "2026-12-12", 40_000, 7.27, false]);
  assert.equal(posicion(movs, valores, "2027-03-01").desactualizado, true);
  const sin = posicion(movs, [], "2026-12-13");
  assert.deepEqual([sin.valor, sin.rendimiento, sin.rendimiento_pct, sin.desactualizado], [null, null, null, true]);
});

const cuenta = (id: string, nombre: string, clase: string, saldo: number, extra: object = {}) => ({ id, nombre, clase, moneda: "MXN", saldo, dia_corte: null, dia_pago: null, tasa: null, pago_minimo: null, paga_con: null, ...extra });
const entrada = (extra: Partial<EntradaProyeccion> = {}): EntradaProyeccion => ({
  hoy: "2026-12-13",
  meses: 3,
  cuentas: [
    cuenta("n", "Nómina", "corriente", 1_000_000),
    cuenta("e", "Efectivo", "efectivo", 50_000),
    cuenta("a", "Azul", "credito", -145_000, { dia_corte: 5, dia_pago: 25, paga_con: "n" }),
    cuenta("p", "Auto", "prestamo", -1_200_000, { dia_pago: 10, tasa: 12, pago_minimo: 200_000, paga_con: "n" }),
  ],
  movimientos: [
    { cuenta: "a", fecha: "2026-11-20", importe: -45_000, clase: "gasto" },
    { cuenta: "a", fecha: "2026-12-12", importe: -100_000, clase: "compra_meses" },
  ],
  cuotas: [
    { cuenta: "a", fecha: "2027-01-25", monto: 33_334, concepto: "Cuota 1/3" },
    { cuenta: "a", fecha: "2027-02-25", monto: 33_333, concepto: "Cuota 2/3" },
    { cuenta: "a", fecha: "2027-03-25", monto: 33_333, concepto: "Cuota 3/3" },
  ],
  recurrentes: [{ nombre: "Luz", monto: 60_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2026-12-15", cuenta: "n", estado: "activo" }],
  ingresos: [{ nombre: "Sueldo", monto: 800_000, moneda: "MXN", frecuencia: "quincenal", dia: null, siguiente_fecha: "2026-12-15", cuenta: "n", estado: "activo" }],
  metas: [{ nombre: "Viaje", objetivo: 300_000, moneda: "MXN", limite: "2027-02-28", guardado: 60_000 }],
  ...extra,
});

test("proyección a 3 meses: flujo de cada mes y saldo de cada cuenta, calculados a mano", () => {
  const p = proyectar(entrada());
  assert.deepEqual([p.desde, p.hasta, p.meses], ["2026-12-13", "2027-02-28", ["2026-12", "2027-01", "2027-02"]]);
  // diciembre: +8,000 +8,000 de sueldo, −600 de luz, −450 del estado de cuenta de Azul (el cargo de noviembre; la compra a meses no cuenta)
  // enero: +16,000, −600 luz, −2,000 del préstamo, −333.34 de la cuota; febrero: +16,000, −600, −2,000, −333.33
  assert.deepEqual(p.flujo.MXN, [
    { mes: "2026-12", entradas: 1_600_000, salidas: 105_000, neto: 1_495_000, para_metas: 80_000 },
    { mes: "2027-01", entradas: 1_600_000, salidas: 293_334, neto: 1_306_666, para_metas: 80_000 },
    { mes: "2027-02", entradas: 1_600_000, salidas: 293_333, neto: 1_306_667, para_metas: 80_000 },
  ]);
  const saldos = (id: string) => p.cuentas.find((c) => c.cuenta === id)!.meses.map((m) => m.saldo);
  assert.deepEqual(saldos("n"), [2_495_000, 3_801_666, 5_108_333]);
  assert.deepEqual(saldos("e"), [50_000, 50_000, 50_000]);
  // lo que se paga baja la deuda: la tarjeta, todo el pago; el préstamo, solo el capital (188,000 y 189,880)
  assert.deepEqual(saldos("a"), [-100_000, -66_666, -33_333]);
  assert.deepEqual(saldos("p"), [-1_200_000, -1_012_000, -822_120]);
  assert.deepEqual(p.cuentas.find((c) => c.cuenta === "n")!.meses.map((m) => m.minimo), [1_000_000, 2_295_000, 3_601_666]);
  assert.equal(p.eventos.length, 14);
  assert.deepEqual(p.alertas, []);
});

test("proyección: un préstamo con cuotas apartadas usa sus cuotas y no su tabla; un pausado no entra y un estimado sí", () => {
  const p = proyectar(entrada({
    cuotas: [{ cuenta: "p", fecha: "2027-01-10", monto: 150_000, concepto: "Pago" }],
    ingresos: [{ nombre: "Bono", monto: 900_000, moneda: "MXN", frecuencia: "anual", dia: null, siguiente_fecha: "2027-01-20", cuenta: "n", estado: "estimado" }],
    recurrentes: [{ nombre: "Gym", monto: 90_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2026-12-20", cuenta: "n", estado: "pausado" }],
    metas: [],
  }));
  // Azul ya no tiene cuotas que apartar: lo que debe (1,450.00) es lo exigible el 25; el bono estimado entra, el gym pausado no
  assert.deepEqual(p.eventos.map((e) => [e.fecha, e.monto]), [["2026-12-25", -145_000], ["2027-01-10", -150_000], ["2027-01-20", 900_000]]);
  assert.deepEqual(p.cuentas.find((c) => c.cuenta === "p")!.meses.map((m) => m.saldo), [-1_200_000, -1_050_000, -1_050_000]);
});

test("proyección: un cargo fijo en una tarjeta sale de la cuenta que la paga; sin cuenta de pago cuenta en el flujo pero no baja ninguna; una cuenta que se queda en negativo avisa", () => {
  const p = proyectar(entrada({
    cuentas: [cuenta("n", "Nómina", "corriente", 100_000), cuenta("a", "Azul", "credito", 0, { paga_con: "n" }), cuenta("z", "Roja", "credito", 0)],
    movimientos: [],
    cuotas: [],
    recurrentes: [
      { nombre: "Streaming", monto: 20_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2026-12-14", cuenta: "a", estado: "activo" },
      { nombre: "Seguro", monto: 30_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2026-12-14", cuenta: "z", estado: null },
      { nombre: "Renta", monto: 150_000, moneda: "MXN", frecuencia: "mensual", dia: null, siguiente_fecha: "2026-12-01", cuenta: "n", estado: "activo" },
    ],
    ingresos: [],
    metas: [],
    meses: 1,
  }));
  // la renta atrasada cuenta hoy; Streaming sale de Nómina; Seguro no sale de ninguna cuenta
  assert.deepEqual(p.eventos.map((e) => [e.fecha, e.concepto, e.cuenta, e.monto]), [["2026-12-13", "Renta", "n", -150_000], ["2026-12-14", "Seguro", null, -30_000], ["2026-12-14", "Streaming", "n", -20_000]]);
  assert.deepEqual(p.flujo.MXN![0], { mes: "2026-12", entradas: 0, salidas: 200_000, neto: -200_000, para_metas: 0 });
  assert.deepEqual(p.alertas, [{ cuenta: "n", nombre: "Nómina", mes: "2026-12", minimo: -70_000 }]);
});

// Tarjeta Azul: corte el 5 y pago el 25. Hoy es el 14 de diciembre, así que el próximo pago es el del 25 y su corte fue el 5.
const azul = (saldo: number) => cuenta("a", "Azul", "credito", saldo, { dia_corte: 5, dia_pago: 25, paga_con: "n" });
const soloAzul = (saldo: number, extra: Partial<EntradaProyeccion>) => entrada({ hoy: "2026-12-14", meses: 4, cuentas: [cuenta("n", "Nómina", "corriente", 9_000_000), azul(saldo)], recurrentes: [], ingresos: [], metas: [], ...extra });
const cuotasAzul = (...montos: [string, number][]) => montos.map(([fecha, monto]) => ({ cuenta: "a", fecha, monto, concepto: "Cuota" }));
const pagosPorFecha = (p: ReturnType<typeof proyectar>) => p.eventos.map((v) => [v.fecha, -v.monto]);
const deudaAzul = (p: ReturnType<typeof proyectar>) => p.cuentas.find((c) => c.cuenta === "a")!.meses.map((m) => m.saldo);

test("proyección de tarjetas: una compra a meses asentada como cargo por el total no se paga entera el primer mes", () => {
  // como llega de «yo»: un cargo de 1,000.00 el 20 de noviembre y tres pagos pendientes de 333.34, 333.33 y 333.33
  const p = proyectar(soloAzul(-100_000, {
    movimientos: [{ cuenta: "a", fecha: "2026-11-20", importe: -100_000, clase: "gasto" }],
    cuotas: cuotasAzul(["2027-01-25", 33_334], ["2027-02-25", 33_333], ["2027-03-25", 33_333]),
  }));
  // diciembre no paga nada: todo lo que se debe está en las tres cuotas
  assert.deepEqual(pagosPorFecha(p), [["2027-01-25", 33_334], ["2027-02-25", 33_333], ["2027-03-25", 33_333]]);
  assert.deepEqual(deudaAzul(p), [-100_000, -66_666, -33_333, 0]);
});

test("proyección de tarjetas: el pago del mes es el saldo sin meses más la cuota de ese mes, y lo cargado tras el corte va al estado siguiente", () => {
  // debe 200.00 de saldo inicial + 450.00 (gasto del 20 nov) + 120.00 (gasto del 10 dic, después del corte del 5) + compra a meses de 1,000.00 del 12 dic
  const movimientos = [
    { cuenta: "a", fecha: "2026-11-01", importe: -20_000, clase: "saldo_inicial" as const },
    { cuenta: "a", fecha: "2026-11-20", importe: -45_000, clase: "gasto" as const },
    { cuenta: "a", fecha: "2026-12-10", importe: -12_000, clase: "gasto" as const },
    { cuenta: "a", fecha: "2026-12-12", importe: -100_000, clase: "compra_meses" as const },
  ];
  const cuotas = cuotasAzul(["2027-01-25", 33_334], ["2027-02-25", 33_333], ["2027-03-25", 33_333]);
  const p = proyectar(soloAzul(-177_000, { movimientos, cuotas }));
  // 25 dic: 177,000 − 100,000 de cuotas − 12,000 posteriores al corte = 650.00; 25 ene: 333.34 + 120.00; después, cada cuota
  assert.deepEqual(pagosPorFecha(p), [["2026-12-25", 65_000], ["2027-01-25", 45_334], ["2027-02-25", 33_333], ["2027-03-25", 33_333]]);
  assert.deepEqual(deudaAzul(p), [-112_000, -66_666, -33_333, 0]);
  assert.deepEqual(p.flujo.MXN!.map((f) => f.salidas), [65_000, 45_334, 33_333, 33_333]);

  // pago adelantado de 300.00 el 13 de dic: el saldo baja a 1,470.00 y baja lo exigible del 25 a 350.00; las cuotas no cambian
  const adelantado = proyectar(soloAzul(-147_000, { movimientos: [...movimientos, { cuenta: "a", fecha: "2026-12-13", importe: 30_000, clase: "pago_tarjeta" as const }], cuotas }));
  assert.deepEqual(pagosPorFecha(adelantado), [["2026-12-25", 35_000], ["2027-01-25", 45_334], ["2027-02-25", 33_333], ["2027-03-25", 33_333]]);
  assert.equal(deudaAzul(adelantado).at(-1), 0);

  // un pago adelantado de 1,200.00 deja 570.00 de deuda contra 1,000.00 de cuotas: nada el 25 de dic ni el posterior al corte; lo que se debe se reparte sin pasarse
  const demasiado = proyectar(soloAzul(-57_000, { movimientos: [...movimientos, { cuenta: "a", fecha: "2026-12-13", importe: 120_000, clase: "pago_tarjeta" as const }], cuotas }));
  assert.deepEqual(pagosPorFecha(demasiado), [["2027-01-25", 33_334], ["2027-02-25", 23_666]]);
  assert.equal(deudaAzul(demasiado).at(-1), 0);
});

test("proyección de tarjetas: un mes sin cuota no paga nada, y una cuota del día de pago se suma a lo exigible de ese día", () => {
  // saldo de 1,000.00 de cargos de noviembre; cuotas de 300.00 el 25 de dic, y de 250.00 el 25 de enero y el 25 de marzo (febrero sin cuota)
  const p = proyectar(soloAzul(-100_000, {
    movimientos: [{ cuenta: "a", fecha: "2026-11-20", importe: -100_000, clase: "gasto" }],
    cuotas: cuotasAzul(["2026-12-25", 30_000], ["2027-01-25", 25_000], ["2027-03-25", 25_000]),
  }));
  // 25 dic: 1,000.00 − 500.00 de las cuotas que vienen = 500.00 (ya incluye la cuota de 300.00 de ese día); febrero: nada
  assert.deepEqual(pagosPorFecha(p), [["2026-12-25", 50_000], ["2027-01-25", 25_000], ["2027-03-25", 25_000]]);
  assert.deepEqual(deudaAzul(p), [-50_000, -25_000, -25_000, 0]);
  // lo que cae después del horizonte también se reserva: a 2 meses, solo se ve el pago del 25 de diciembre
  const corto = proyectar(soloAzul(-100_000, { meses: 1, movimientos: [{ cuenta: "a", fecha: "2026-11-20", importe: -100_000, clase: "gasto" }], cuotas: cuotasAzul(["2027-01-25", 33_334], ["2027-02-25", 33_333], ["2027-03-25", 33_333]) }));
  assert.deepEqual(pagosPorFecha(corto), []);
});

test("estado de cuenta estimado y pago proyectado del mismo corte dicen lo mismo, con deuda previa, compra a meses y pago parcial", () => {
  // corte el 5 y pago el 25; hoy 14 de diciembre. Saldo inicial 500.00, gasto del periodo 200.00, compra a meses de 900.00
  // (cuotas de 300.00 en diciembre, enero y febrero), pago parcial de 100.00 y un gasto de 50.00 después del corte
  const movimientos = [
    { cuenta: "a", fecha: "2026-10-01", importe: -50_000, clase: "saldo_inicial" as const },
    { cuenta: "a", fecha: "2026-11-20", importe: -90_000, clase: "compra_meses" as const },
    { cuenta: "a", fecha: "2026-12-02", importe: -20_000, clase: "gasto" as const },
    { cuenta: "a", fecha: "2026-12-08", importe: -5_000, clase: "gasto" as const },
    { cuenta: "a", fecha: "2026-12-10", importe: 10_000, clase: "pago_tarjeta" as const },
  ];
  const cuotas = cuotasAzul(["2026-12-25", 30_000], ["2027-01-25", 30_000], ["2027-02-25", 30_000]);
  const saldo = -155_000;
  const e = estadoDeCuenta({ dia_corte: 5, dia_pago: 25 }, "2026-12-25", movimientos, cuotas, saldo, "2026-12-14");
  // a pagar: 500.00 previos + 200.00 del periodo + 300.00 de la cuota − 100.00 pagados; los 50.00 de después del corte van al estado siguiente
  assert.deepEqual([e.anterior, e.cargos, e.cuotas, e.pagos, e.despues_del_corte, e.a_pagar], [50_000, 20_000, 30_000, 10_000, 5_000, 90_000]);
  const p = proyectar(soloAzul(saldo, { movimientos, cuotas }));
  assert.deepEqual(pagosPorFecha(p).slice(0, 3), [["2026-12-25", e.a_pagar], ["2027-01-25", 35_000], ["2027-02-25", 30_000]]);
});
