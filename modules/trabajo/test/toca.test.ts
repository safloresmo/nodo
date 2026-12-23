import assert from "node:assert/strict";
import { test } from "node:test";
import { compararOferta, fechaLimitePtu, liquidacion, utilidades, type EntradaPtu, type EntradaSalida } from "../src/toca.ts";

const P = (x: number) => Math.round(x * 100);
const salida = (extra: Partial<EntradaSalida> = {}): EntradaSalida => ({ motivo: "despido", moneda: "MXN", ingreso: "2022-01-01", ultimo_dia: "2026-12-31", periodo: "Quincenal", ancla: null, sueldo_periodo: P(22_500), aguinaldo_dias: null, prima_vacacional: null, vacaciones_dias: null, ausencias: [], aguinaldo_pagado: { monto: P(22_500), fecha: "2026-12-18" }, salario_minimo: P(315.04), uma: P(117.31), hoy: "2026-12-22", ...extra });
const monto = (s: ReturnType<typeof liquidacion>, c: string) => s.renglones.find((x) => x.clave === c)!;

test("el caso de la maqueta: despido sin causa", () => {
  const s = liquidacion(salida());
  assert.equal(s.anios, 5);
  assert.equal(monto(s, "ultimo_periodo").monto, P(22_500));
  assert.equal(monto(s, "vacaciones").monto, P(30_000));
  assert.equal(monto(s, "prima_vacacional").monto, P(7_500));
  assert.equal(monto(s, "aguinaldo").monto, 0);
  assert.equal(monto(s, "aguinaldo").razon, "pagado");
  assert.equal(monto(s, "tres_meses").monto, 14_239_726);
  assert.equal(monto(s, "prima_antiguedad").monto, 3_780_480);
  assert.equal(s.salario_integrado, 158_219);
  assert.equal(s.total_siempre, P(60_000));
  assert.equal(s.total_despido, 18_020_206);
  assert.equal(s.total, 24_020_206);
  assert.equal(Math.round(s.total! / 100), 240_202);
  // los 20 días y los sueldos caídos quedan fuera del total
  assert.equal(Math.round(monto(s, "veinte_dias").monto! / 100), 158_219);
  assert.equal(monto(s, "veinte_dias").grupo, "aparte");
  assert.equal(monto(s, "sueldos_caidos").monto, null);
  assert.equal(s.exento!.monto, 5_278_950);
  assert.equal(s.reclamar.plazo, "2 meses");
});

test("el caso de la maqueta: renuncia, y la oferta", () => {
  const s = liquidacion(salida({ motivo: "renuncia" }));
  assert.equal(s.total, P(60_000));
  assert.equal(monto(s, "tres_meses").estado, "no_toca");
  assert.equal(monto(s, "prima_antiguedad").razon, "menos_de_15_anios");
  assert.equal(s.reclamar.plazo, "1 año");
  const d = liquidacion(salida());
  const c = compararOferta(d, { finiquito: P(60_000), tres_meses: P(135_000), prima_antiguedad: null });
  assert.equal(c.ofrecen, P(195_000));
  assert.equal(c.estimado, 24_020_206);
  assert.equal(c.falta, 4_520_206);
  assert.equal(c.renglones[1]!.falta, 739_726);
  assert.equal(c.renglones[1]!.sin_prestaciones, true);
  assert.equal(c.mensaje, "Hola. En el cálculo no viene la prima de antigüedad (artículo 162) y los tres meses van sin prestaciones (artículos 84 y 89). ¿Lo pueden revisar? Gracias.");
});

test("una oferta igual o mejor se dice así y no arma mensaje", () => {
  const d = liquidacion(salida());
  const c = compararOferta(d, { finiquito: P(60_000), tres_meses: 14_239_726, prima_antiguedad: 3_780_480 });
  assert.equal(c.resultado, "igual_o_mejor");
  assert.equal(c.mensaje, null);
  assert.equal(c.falta, 0);
  assert.equal(compararOferta(d, { finiquito: P(70_000), tres_meses: 14_239_726, prima_antiguedad: 3_780_480 }).renglones[0]!.sobra, P(10_000));
});

test("menos de un año: solo lo proporcional, sin prima de antigüedad de renuncia", () => {
  const s = liquidacion(salida({ motivo: "renuncia", ingreso: "2026-07-01", periodo: "Mensual", sueldo_periodo: P(30_000), aguinaldo_pagado: null }));
  assert.equal(s.anios, 0);
  const v = monto(s, "vacaciones");
  assert.equal(v.base.devengados, 0);
  assert.equal(v.base.criterio, false);
  // 184 días de servicio de 365 por 12 días de vacaciones, a $1,000 diarios
  assert.equal(v.monto, Math.round((184 / 365) * 12 * 100_000));
  // aguinaldo: 15 días por 184 de 365 días del año a $1,000
  assert.equal(monto(s, "aguinaldo").monto, Math.round((15 * 184 * 100_000) / 365));
});

test("justo en el aniversario cuenta el año y no deja días proporcionales", () => {
  const antes = liquidacion(salida({ ingreso: "2020-03-15", ultimo_dia: "2025-03-13" }));
  const justo = liquidacion(salida({ ingreso: "2020-03-15", ultimo_dia: "2025-03-14" }));
  const despues = liquidacion(salida({ ingreso: "2020-03-15", ultimo_dia: "2025-03-15" }));
  assert.equal(antes.anios, 4);
  assert.equal(justo.anios, 5);
  assert.equal(monto(justo, "vacaciones").base.proporcionales, 0);
  assert.equal(monto(justo, "vacaciones").base.criterio, false);
  assert.equal(despues.anios, 5);
  assert.equal(monto(despues, "vacaciones").base.criterio, true);
  assert.ok(monto(despues, "vacaciones").monto! > monto(justo, "vacaciones").monto!);
});

test("quien entró un 29 de febrero cumple el año el 1 de marzo", () => {
  assert.equal(liquidacion(salida({ ingreso: "2020-02-29", ultimo_dia: "2025-02-27" })).anios, 4);
  assert.equal(liquidacion(salida({ ingreso: "2020-02-29", ultimo_dia: "2025-02-28" })).anios, 5);
  assert.equal(liquidacion(salida({ ingreso: "2020-02-29", ultimo_dia: "2028-02-28" })).anios, 8);
});

test("renunciar con 14 años y 364 días no da prima de antigüedad; con 15 sí", () => {
  const casi = liquidacion(salida({ motivo: "renuncia", ingreso: "2011-01-01", ultimo_dia: "2025-12-30" }));
  const justo = liquidacion(salida({ motivo: "renuncia", ingreso: "2011-01-01", ultimo_dia: "2025-12-31" }));
  assert.equal(casi.anios, 14);
  assert.equal(monto(casi, "prima_antiguedad").estado, "no_toca");
  assert.equal(justo.anios, 15);
  assert.equal(monto(justo, "prima_antiguedad").estado, "ok");
  assert.equal(monto(justo, "prima_antiguedad").articulo, "162 y 486");
  // el sueldo de $1,500 pasa del tope de 2 mínimos de ese año
  const tope = liquidacion(salida({ motivo: "renuncia", ingreso: "2011-01-01", ultimo_dia: "2025-12-31", salario_minimo: P(315.04) }));
  assert.equal(monto(tope, "prima_antiguedad").monto, 12 * 15 * 63_008);
});

test("la última quincena: febrero completo vale entero y quien entró a la mitad cuenta desde su ingreso", () => {
  assert.equal(monto(liquidacion(salida({ ultimo_dia: "2026-02-28" })), "ultimo_periodo").monto, P(22_500));
  assert.equal(monto(liquidacion(salida({ ultimo_dia: "2026-02-20" })), "ultimo_periodo").monto, P(7_500));
  const corto = monto(liquidacion(salida({ ingreso: "2026-12-20", ultimo_dia: "2026-12-24", aguinaldo_pagado: null })), "ultimo_periodo");
  assert.equal(corto.monto, P(7_500));
  assert.equal(corto.base.desde, "2026-12-20");
});

test("aguinaldo pagado en parte: se resta lo que ya llegó", () => {
  const s = liquidacion(salida({ aguinaldo_pagado: { monto: P(10_000), fecha: "2026-12-10" } }));
  assert.equal(monto(s, "aguinaldo").monto, P(12_500));
  assert.equal(monto(s, "aguinaldo").razon, null);
  const nada = liquidacion(salida({ aguinaldo_pagado: null }));
  assert.equal(monto(nada, "aguinaldo").monto, P(22_500));
});

test("el sueldo bajo el tope usa su propio sueldo; sobre el tope, 2 mínimos", () => {
  const bajo = liquidacion(salida({ sueldo_periodo: P(6_000) }));
  assert.equal(monto(bajo, "prima_antiguedad").base.por_dia, P(400));
  assert.equal(monto(bajo, "prima_antiguedad").monto, 12 * 5 * P(400));
  const alto = liquidacion(salida());
  assert.equal(monto(alto, "prima_antiguedad").base.por_dia, 63_008);
});

test("sin salario mínimo del año la prima dice «Falta un dato» y el total no la incluye", () => {
  const s = liquidacion(salida({ salario_minimo: null }));
  const prima = monto(s, "prima_antiguedad");
  assert.equal(prima.estado, "falta_dato");
  assert.equal(prima.razon, "salario_minimo");
  assert.equal(prima.monto, null);
  assert.deepEqual(s.no_incluye, ["prima_antiguedad"]);
  assert.equal(s.total, P(60_000) + 14_239_726);
  assert.equal(liquidacion(salida({ salario_minimo: 0 })).renglones.find((x) => x.clave === "prima_antiguedad")!.estado, "falta_dato");
});

test("sin UMA no hay parte exenta; el impuesto nunca se calcula", () => {
  const s = liquidacion(salida({ uma: null }));
  assert.equal(s.exento, null);
  assert.equal(Object.keys(s).some((k) => /impuesto|isr/i.test(k)), false);
});

test("sin ingreso, sin sueldo (pago por hora o por turno) o con fechas al revés no se inventa nada", () => {
  assert.equal(liquidacion(salida({ ingreso: null })).estado, "falta_ingreso");
  const hora = liquidacion(salida({ sueldo_periodo: null }));
  assert.equal(hora.estado, "falta_sueldo");
  assert.equal(hora.total, null);
  assert.equal(hora.renglones.length, 0);
  assert.equal(liquidacion(salida({ ultimo_dia: "2021-12-31" })).estado, "fechas_mal");
});

test("en otra moneda la prima de antigüedad no se compara con el salario mínimo en pesos", () => {
  const s = liquidacion(salida({ moneda: "USD" }));
  assert.equal(monto(s, "prima_antiguedad").razon, "otra_moneda");
  assert.equal(s.exento, null);
  assert.equal(s.total, P(60_000) + 14_239_726);
});

test("vacaciones ya tomadas se restan; las de un empleo con más días, se respetan", () => {
  const tomadas = liquidacion(salida({ ultimo_dia: "2027-01-10", ausencias: [{ empleo: null, tipo: "Vacaciones", desde: "2027-01-03", hasta: "2027-01-07", dias: null, estado: "Tomada" }] }));
  // el aniversario 5 fue el 1 de enero de 2027: tenía 20 días y ya tomó 5
  assert.equal(monto(tomadas, "vacaciones").base.devengados, 15);
  const mas = liquidacion(salida({ vacaciones_dias: 25, prima_vacacional: 50 }));
  assert.equal(monto(mas, "vacaciones").monto, P(37_500));
  assert.equal(monto(mas, "prima_vacacional").monto, P(18_750));
});

const ptu = (extra: Partial<EntradaPtu> = {}): EntradaPtu => ({ ejercicio: 2026, moneda: "MXN", a_repartir: P(1_600_000), dias_todos: 16_000, sueldos_todos: P(20_000_000), mis_dias: 365, mi_sueldo: P(540_000), sueldo_diario: P(1_500), confianza: false, sindicalizado_max_diario: null, promedio_3_anios: null, patron: "empresa", uma: P(117.31), ...extra });

test("utilidades: el caso de la maqueta", () => {
  const u = utilidades(ptu());
  assert.equal(u.estado, "ok");
  assert.equal(u.por_dias, P(18_250));
  assert.equal(u.por_sueldo, P(21_600));
  assert.equal(u.total, P(39_850));
  assert.equal(u.valor_del_dia, P(50));
  assert.equal(u.maximo, P(135_000));
  assert.equal(u.topado, false);
  assert.equal(u.fecha_limite, "2027-05-30");
  assert.equal(u.fecha_limite_persona, "2027-06-29");
  assert.equal(u.exento, 15 * P(117.31));
});

test("utilidades: sobre el máximo se topa; el promedio de 3 años cuenta si conviene más", () => {
  const u = utilidades(ptu({ a_repartir: P(16_000_000) }));
  assert.equal(u.topado, true);
  assert.equal(u.total, P(135_000));
  assert.equal(u.maximo_origen, "tres_meses");
  const p = utilidades(ptu({ a_repartir: P(16_000_000), promedio_3_anios: P(200_000) }));
  assert.equal(p.maximo_origen, "promedio");
  assert.equal(p.total, P(200_000));
  assert.equal(utilidades(ptu({ a_repartir: P(16_000_000), promedio_3_anios: P(100_000) })).total, P(135_000));
});

test("utilidades: sin datos de la empresa no hay número", () => {
  const u = utilidades(ptu({ a_repartir: null }));
  assert.equal(u.estado, "falta_empresa");
  assert.equal(u.total, null);
  assert.deepEqual(u.faltan, ["a_repartir"]);
  assert.equal(u.fecha_limite, "2027-05-30");
  assert.equal(utilidades(ptu({ mis_dias: null })).estado, "faltan_tus_datos");
  assert.equal(utilidades(ptu({ moneda: "USD" })).total, null);
});

test("utilidades: personal de confianza con tope de sueldo (127-II)", () => {
  assert.equal(utilidades(ptu({ confianza: true })).estado, "falta_tope_confianza");
  const u = utilidades(ptu({ confianza: true, sindicalizado_max_diario: P(500) }));
  // tope diario de 500 × 1.2 = 600 por 365 días = $219,000 de sueldo que cuenta
  assert.equal(u.sueldo_que_cuenta, P(219_000));
  assert.equal(u.por_sueldo, P(8_760));
  assert.ok(u.avisos.length > 0);
  assert.equal(fechaLimitePtu(2025, "empresa"), "2026-05-30");
});
