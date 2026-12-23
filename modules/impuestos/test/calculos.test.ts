import assert from "node:assert/strict";
import { test } from "node:test";
import { type Entrada, type LineaDeIngreso, basesDeTopes, estimar, reglasVigentes, impuestoDeTabla, porCiento, porVeces, topeDe } from "../src/calculos.ts";
import type { Datos, Deduccion, Parametro, Pago, Reg } from "../src/leer.ts";

// El estimado con parámetros INVENTADOS (ninguna cifra de aquí es la ley) y cuentas hechas a mano, en centavos. El ejercicio es fijo:
// nada depende de la fecha de hoy.

const EJ = 2098;
const peso = (p: number) => p * 100;
const r = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });

const UNO = "r-uno";
const DOS = "r-dos";
const TIPO_A = "t-a";
const TIPO_B = "t-b";
const TARIFA = "p-tarifa";

const param = (id: string, d: Partial<Parametro> & Pick<Parametro, "clase">): Reg<Parametro> => r(id, { ejercicio: EJ, regimen: null, tipo: null, metodo: null, porcentaje: null, monto: null, umas: null, sobre: null, regla: null, fecha: null, fundamento: "inventado", fuente: null, comprobado_el: null, nota: null, ...d });
const ded = (id: string, concepto: string, monto: number, d: Partial<Deduccion> = {}): Reg<Deduccion> => r(id, { concepto, monto, fecha: `${EJ}-02-01`, tipo: null, ejercicio: EJ, comprobante: null, entra_al_tope: null, regimen: null, nota: null, ...d });
const pago = (id: string, tipo: Pago["tipo"], monto: number): Reg<Pago> => r(id, { tipo, ejercicio: EJ, fecha: `${EJ}-03-01`, monto, regimen: null, concepto: null, nota: null });
const linea = (regimen: string, gravado: number, extra: Partial<LineaDeIngreso> = {}): LineaDeIngreso => ({ fuente: `f-${regimen}`, etiqueta: `Fuente de ${regimen}`, de: "finanzas", regimen, bruto: gravado, gravado, exento: 0, retenido: 0, n: 1, sin_desglose: 0, ...extra });

function datos(extra: Partial<Datos> = {}): Entrada["datos"] {
  return {
    regimenes: [r(UNO, { nombre: "Régimen Uno", nota: null }), r(DOS, { nombre: "Régimen Dos", nota: null })],
    perfiles: [r("perfil", { desde_ejercicio: 2090, regimenes: ["Régimen Uno", "Régimen Dos"], rfc: null, presenta_anual: "sí", area_finanzas: null, area_trabajo: null, nota: null })],
    tipos: [r(TIPO_A, { nombre: "Tipo A", entra_al_tope: true, desde_finanzas: null, nota: null }), r(TIPO_B, { nombre: "Tipo B", entra_al_tope: false, desde_finanzas: null, nota: null })],
    parametros: [
      param("p-uma", { clase: "uma", monto: peso(1000) }),
      param(TARIFA, { clase: "tarifa" }),
      param("p-global", { clase: "tope_global", porcentaje: 15, umas: 5 }),
      param("p-uno", { clase: "regimen", regimen: UNO, metodo: "tarifa_anual" }),
      param("p-dos", { clase: "regimen", regimen: DOS, metodo: "tasa_fija", porcentaje: 2 }),
    ],
    tramos: [
      r("t1", { parametro: TARIFA, orden: 1, limite_inferior: 1, cuota_fija: 0, porcentaje: 10 }),
      r("t2", { parametro: TARIFA, orden: 2, limite_inferior: peso(100_000), cuota_fija: peso(10_000), porcentaje: 20 }),
      r("t3", { parametro: TARIFA, orden: 3, limite_inferior: peso(250_000), cuota_fija: peso(40_000), porcentaje: 30 }),
    ],
    deducciones: [ded("d1", "Uno", peso(3000), { tipo: TIPO_A }), ded("d2", "Dos", peso(4000), { tipo: TIPO_A }), ded("d3", "Tres", peso(1000), { tipo: TIPO_B })],
    pagos: [pago("g1", "pago_provisional", peso(2000)), pago("g2", "retencion", peso(500))],
    ...extra,
  };
}
const entrada = (extra: Partial<Entrada> = {}): Entrada => ({
  ejercicio: EJ,
  datos: datos(),
  lineas: [linea(UNO, peso(200_000), { exento: peso(10_000), retenido: peso(15_000), de: "trabajo" }), linea(DOS, peso(50_000))],
  retiro: null,
  umaDeFinanzas: null,
  faltanDelOrigen: [],
  avisosDelOrigen: [],
  ...extra,
});
const paso = (e: ReturnType<typeof estimar>, clave: string) => e.pasos.find((p) => p.clave === clave)?.monto;

test("porcentajes en enteros: mitad hacia arriba, sin ruido de decimales", () => {
  assert.equal(porCiento(100_000, 16), 16_000);
  assert.equal(porCiento(1, 50), 1);
  assert.equal(porCiento(1, 49.9999), 0);
  assert.equal(porCiento(333, 1.5), 5);
  assert.equal(porCiento(0, 30), 0);
  assert.equal(porCiento(10_000_000_000_000, 100), 10_000_000_000_000);
  assert.equal(porVeces(peso(1000), 5), peso(5000));
  assert.equal(porVeces(peso(1000), 2.5), peso(2500));
  assert.equal(porVeces(1, 0.5), 1);
});

test("tabla marginal y tabla sobre el total, con la fila que toca", () => {
  const filas = [{ limite_inferior: 1, cuota_fija: 0, porcentaje: 10 }, { limite_inferior: peso(1000), cuota_fija: peso(100), porcentaje: 20 }];
  assert.deepEqual(impuestoDeTabla(0, filas, "marginal"), { impuesto: 0, fila: null, sobre: 0 });
  assert.equal(impuestoDeTabla(peso(500), filas, "marginal")!.impuesto, peso(50));
  // 100 + 20 % de (1500 - 1000) = 200
  assert.equal(impuestoDeTabla(peso(1500), filas, "marginal")!.impuesto, peso(200));
  // sobre el total: 20 % de 1500 más la cuota
  assert.equal(impuestoDeTabla(peso(1500), filas, "sobre_total")!.impuesto, peso(400));
  // una tabla que empieza arriba de la base no la cubre
  assert.equal(impuestoDeTabla(peso(5), [{ limite_inferior: peso(10), cuota_fija: 0, porcentaje: 1 }], "marginal"), null);
});

test("el tope es el menor de los límites; sin base o sin UMA no se inventa", () => {
  assert.equal(topeDe({ porcentaje: 15, monto: null, umas: 5 }, peso(200_000), peso(1000)).valor, peso(5000));
  assert.equal(topeDe({ porcentaje: 15, monto: peso(20_000), umas: null }, peso(200_000), null).valor, peso(20_000));
  const sinUma = topeDe({ porcentaje: null, monto: null, umas: 5 }, 0, null);
  assert.equal(sinUma.valor, null);
  assert.equal(sinUma.faltan.length, 1);
  assert.equal(topeDe({ porcentaje: 10, monto: null, umas: null }, null, null).valor, null);
});

test("el estimado completo, hecho a mano: cada paso y el saldo a cargo", () => {
  const e = estimar(entrada());
  assert.equal(e.calculable, true, JSON.stringify(e.faltan));
  assert.equal(e.estimado, true);
  // ingresos 200,000.00 del régimen por tarifa; 50,000.00 del de tasa fija
  assert.equal(paso(e, `ingresos:${UNO}`), peso(200_000));
  assert.equal(paso(e, "acumulable"), peso(200_000));
  // deducciones: 7,000.00 entran al tope global, que es el menor de 15 % (30,000.00) y 5 UMA (5,000.00); 1,000.00 no entran
  assert.equal(e.deducciones.tope_global, peso(5000));
  assert.equal(e.deducciones.capturado, peso(8000));
  assert.equal(e.deducciones.aplicado, peso(6000));
  assert.equal(e.deducciones.sobre_el_tope, peso(2000));
  assert.equal(paso(e, "deducciones_personales"), -peso(6000));
  assert.equal(paso(e, "base"), peso(194_000));
  // 10,000.00 + 20 % de 94,000.00
  assert.equal(paso(e, "impuesto_tarifa"), peso(28_800));
  // 2 % de 50,000.00
  assert.equal(paso(e, `impuesto:${DOS}`), peso(1000));
  assert.equal(paso(e, "impuesto"), peso(29_800));
  assert.equal(paso(e, "retenido"), -peso(15_000));
  assert.equal(paso(e, "retenciones_capturadas"), -peso(500));
  assert.equal(paso(e, "pagos"), -peso(2000));
  assert.deepEqual(e.saldo, { impuesto: peso(29_800), retenido: peso(15_500), pagos: peso(2000), neto: peso(12_300), sentido: "a_cargo" });
  assert.ok(e.pasos.every((p) => p.de.length > 0));
});

test("más retenido que impuesto da saldo a favor", () => {
  const e = estimar(entrada({ lineas: [linea(UNO, peso(200_000), { retenido: peso(40_000) })], datos: datos({ pagos: [] }) }));
  assert.equal(e.calculable, true);
  // las mismas deducciones (6,000.00 aplicadas): 10,000.00 + 20 % de 94,000.00 = 28,800.00; menos 40,000.00 retenidos
  assert.equal(e.saldo!.impuesto, peso(28_800));
  assert.equal(e.saldo!.neto, -peso(11_200));
  assert.equal(e.saldo!.sentido, "a_favor");
});

test("sin perfil no hay número y se dice qué falta", () => {
  const e = estimar(entrada({ datos: datos({ perfiles: [] }) }));
  assert.equal(e.calculable, false);
  assert.equal(e.saldo, null);
  assert.deepEqual(e.pasos, []);
  assert.ok(e.faltan.some((f) => /perfil fiscal/.test(f.que) && /definir_perfil/.test(f.como)));
  // un perfil que empieza después no rige
  assert.equal(estimar(entrada({ datos: datos({ perfiles: [r("p", { desde_ejercicio: EJ + 1, regimenes: ["Régimen Uno"], rfc: null, presenta_anual: null, area_finanzas: null, area_trabajo: null, nota: null })] }) })).perfil, null);
});

test("sin tarifa, sin regla de un régimen o sin tope no se calcula a medias", () => {
  const sinTarifa = estimar(entrada({ datos: datos({ parametros: datos().parametros.filter((p) => p.d.clase !== "tarifa"), tramos: [] }) }));
  assert.equal(sinTarifa.calculable, false);
  assert.ok(sinTarifa.faltan.some((f) => /tarifa anual/.test(f.que)));
  const sinRegla = estimar(entrada({ datos: datos({ parametros: datos().parametros.filter((p) => p.id !== "p-dos") }) }));
  assert.equal(sinRegla.calculable, false);
  assert.ok(sinRegla.faltan.some((f) => /«Régimen Dos»/.test(f.que)));
  const sinTope = estimar(entrada({ datos: datos({ parametros: datos().parametros.filter((p) => p.d.clase !== "tope_global") }) }));
  assert.equal(sinTope.calculable, false);
  assert.ok(sinTope.faltan.some((f) => /tope global/.test(f.que)));
  // los parámetros de un ejercicio posterior no valen
  assert.equal(estimar(entrada({ ejercicio: EJ - 1 })).calculable, false);
});

test("las reglas siguen al año siguiente con aviso, y las propias del año ganan", () => {
  const sig = estimar(entrada({ ejercicio: EJ + 1 }));
  assert.equal(sig.calculable, true);
  for (const x of [/tarifa de 2098/, /UMA de 2098/, /3 reglas .* de 2098/]) assert.ok(sig.avisos.some((a) => x.test(a)), String(x));
  // la UMA de Finanzas es del año: gana a una heredada, no a la propia
  const conFinanzas = estimar(entrada({ ejercicio: EJ + 1, umaDeFinanzas: peso(2000) }));
  assert.ok(!conFinanzas.avisos.some((a) => /UMA de 2098/.test(a)));
  const vigentes = reglasVigentes([...datos().parametros, param("uma-99", { clase: "uma", ejercicio: EJ + 1, monto: peso(1100) })], EJ + 1);
  assert.equal(vigentes.filter((p) => p.d.clase === "uma").length, 1);
  assert.equal(vigentes.find((p) => p.d.clase === "uma")?.id, "uma-99");
  // en su propio año no hay avisos de reglas heredadas
  assert.ok(!estimar(entrada()).avisos.some((a) => /^usa /.test(a)));
});

test("un tope en UMA sin la UMA falta; la UMA de Finanzas la reemplaza", () => {
  const sinUma = datos({ parametros: datos().parametros.filter((p) => p.d.clase !== "uma") });
  const falta = estimar(entrada({ datos: sinUma }));
  assert.equal(falta.calculable, false);
  assert.ok(falta.faltan.some((f) => /UMA/.test(f.que)));
  const conFinanzas = estimar(entrada({ datos: sinUma, umaDeFinanzas: peso(1000) }));
  assert.equal(conFinanzas.calculable, true);
  assert.equal(conFinanzas.deducciones.tope_global, peso(5000));
});

test("una deducción sin tipo ni «entra al tope» falta; el tope de un tipo se aplica antes del global", () => {
  const sinDecir = estimar(entrada({ datos: datos({ deducciones: [ded("x", "Suelta", peso(100))] }) }));
  assert.equal(sinDecir.calculable, false);
  assert.ok(sinDecir.faltan.some((f) => /«Suelta»/.test(f.que)));
  // el Tipo A tiene su propio tope de 2,500.00: pasa 2,500.00 de los 7,000.00 al global
  const conTope = datos({ parametros: [...datos().parametros, param("p-ta", { clase: "tope_de_tipo", tipo: TIPO_A, monto: peso(2500) })] });
  const e = estimar(entrada({ datos: conTope }));
  assert.equal(e.calculable, true);
  assert.equal(e.deducciones.aplicado, peso(2500) + peso(1000));
  assert.equal(paso(e, "base"), peso(200_000) - peso(3500));
});

test("las aportaciones de retiro de Finanzas necesitan un tipo que las reciba", () => {
  const sinTipo = estimar(entrada({ retiro: { monto: peso(4000), n: 2 } }));
  assert.equal(sinTipo.calculable, false);
  assert.ok(sinTipo.faltan.some((f) => /aportaciones de retiro/.test(f.que)));
  const conTipo = datos({ tipos: [...datos().tipos, r("t-ret", { nombre: "Retiro", entra_al_tope: false, desde_finanzas: "aportaciones_retiro", nota: null })] });
  const e = estimar(entrada({ datos: conTipo, retiro: { monto: peso(4000), n: 2 } }));
  assert.equal(e.calculable, true);
  // 5,000.00 del global + 1,000.00 libres + 4,000.00 de retiro (no entra al tope)
  assert.equal(e.deducciones.aplicado, peso(10_000));
});

test("los recibos sin desglose, o una fuente a un régimen fuera del perfil, no se estiman", () => {
  const sinDesglose = estimar(entrada({ lineas: [linea(UNO, 0, { bruto: peso(1000), sin_desglose: 3, de: "trabajo" })] }));
  assert.equal(sinDesglose.calculable, false);
  assert.ok(sinDesglose.faltan.some((f) => /desglose/.test(f.que)));
  const fuera = estimar(entrada({ lineas: [linea("r-otro", peso(10))] }));
  assert.equal(fuera.calculable, false);
  assert.ok(fuera.faltan.some((f) => /perfil/.test(f.que)));
  assert.equal(estimar(entrada({ lineas: [] })).calculable, false);
});

test("un régimen con tabla propia y una deducción de régimen bajan su base y no cuentan como personales", () => {
  const d = datos({
    parametros: [...datos().parametros.filter((p) => p.id !== "p-dos"), param("p-dos", { clase: "regimen", regimen: DOS, metodo: "tabla_sobre_total" })],
    tramos: [...datos().tramos, r("tt", { parametro: "p-dos", orden: 1, limite_inferior: 1, cuota_fija: 0, porcentaje: 5 })],
    deducciones: [ded("g", "Gasto del régimen", peso(10_000), { regimen: DOS })],
  });
  const e = estimar(entrada({ datos: d }));
  assert.equal(e.calculable, true, JSON.stringify(e.faltan));
  // 5 % de (50,000.00 - 10,000.00)
  assert.equal(paso(e, `impuesto:${DOS}`), peso(2000));
  assert.equal(e.deducciones.capturado, 0);
  // sin deducciones personales: base = 200,000.00 → 10,000.00 + 20 % de 100,000.00
  assert.equal(paso(e, "impuesto_tarifa"), peso(30_000));
});

test("si ningún régimen entra a la tarifa, las deducciones personales no se restan y se avisa", () => {
  const d = datos({ parametros: datos().parametros.map((p) => (p.id === "p-uno" ? { ...p, d: { ...p.d, metodo: "tasa_fija" as const, porcentaje: 1 } } : p)).filter((p) => p.d.clase !== "tarifa" && p.d.clase !== "tope_global"), tramos: [] });
  const e = estimar(entrada({ datos: d }));
  assert.equal(e.calculable, true, JSON.stringify(e.faltan));
  assert.equal(paso(e, "impuesto"), peso(2000) + peso(1000));
  assert.ok(e.avisos.some((a) => /no entran a la tarifa anual/.test(a)));
});

test("el tope global usa el total de ingresos con los exentos; el de un tipo, lo acumulable", () => {
  const d = datos({
    parametros: [
      param("p-uma", { clase: "uma", monto: peso(100_000) }),
      param(TARIFA, { clase: "tarifa" }),
      param("p-global", { clase: "tope_global", porcentaje: 15, umas: 5 }),
      param("p-tipo", { clase: "tope_de_tipo", tipo: TIPO_A, porcentaje: 10 }),
      param("p-uno", { clase: "regimen", regimen: UNO, metodo: "tarifa_anual" }),
      param("p-dos", { clase: "regimen", regimen: DOS, metodo: "tasa_fija", porcentaje: 2 }),
    ],
    deducciones: [ded("d1", "Uno", peso(50_000), { tipo: TIPO_A })],
    pagos: [],
  });
  const e = estimar(entrada({ datos: d }));
  // 15 % de 210,000.00 (200,000.00 gravados y 10,000.00 exentos) y no de 200,000.00; 5 UMA serían 500,000.00
  assert.equal(e.deducciones.tope_global, peso(31_500));
  // el tipo con porcentaje sigue sobre lo acumulable: 10 % de 200,000.00
  assert.equal(e.deducciones.por_tipo.find((x) => x.tipo === TIPO_A)?.tope, peso(20_000));
  assert.deepEqual(basesDeTopes([{ metodo: "tarifa_anual", ingresos: 10, exento: 5 }, { metodo: "tasa_fija", ingresos: 99, exento: 99 }]), { acumulable: 10, total: 15 });
});

test("un tope en porcentaje puede medirse sobre el total, lo acumulable o lo acumulable del año anterior", () => {
  const con = (sobre: Parametro["sobre"], extra: Partial<Entrada> = {}) => {
    const d = datos({ parametros: [param("p-uma", { clase: "uma", monto: peso(100_000) }), param(TARIFA, { clase: "tarifa" }), param("p-global", { clase: "tope_global", porcentaje: 10, sobre }), param("p-uno", { clase: "regimen", regimen: UNO, metodo: "tarifa_anual" })] });
    return estimar(entrada({ datos: d, ...extra }));
  };
  // 200,000.00 gravados y 10,000.00 exentos: el global mide por omisión sobre el total
  assert.equal(con(null).deducciones.tope_global, peso(21_000));
  assert.equal(con("total").deducciones.tope_global, peso(21_000));
  assert.equal(con("acumulable").deducciones.tope_global, peso(20_000));
  assert.equal(con("acumulable_anterior", { acumulableAnterior: peso(150_000) }).deducciones.tope_global, peso(15_000));
  // sin lo del año anterior no se sabe: no se inventa ni se usa lo de este año
  const sin = con("acumulable_anterior");
  assert.equal(sin.deducciones.tope_global, null);
  assert.ok(sin.faltan.length === 0 || sin.faltan.some((f) => /lo que ganaste en 2097/.test(f.que)));
});
