import assert from "node:assert/strict";
import { test } from "node:test";
import { type Entrada, type LineaDeIngreso, estimar } from "../src/calculos.ts";
import { type Presentada, armarDeclaracion, cifrasDe } from "../src/declaracion.ts";
import type { Datos, Pago, Parametro, Perfil, Reg } from "../src/leer.ts";

// La declaración en seis pasos con reglas INVENTADAS y cuentas a mano, en centavos.

const EJ = 2098;
const peso = (p: number) => p * 100;
const r = <T>(id: string, d: Partial<T> & Record<string, unknown>): Reg<T> => ({ id, version: 1, d: d as T });
const UNO = "r-uno";
const TARIFA = "p-tarifa";
const param = (id: string, d: Partial<Parametro> & Pick<Parametro, "clase">) => r<Parametro>(id, { ejercicio: EJ, regimen: null, tipo: null, metodo: null, porcentaje: null, monto: null, umas: null, sobre: null, regla: null, fecha: null, fundamento: "inventado", fuente: null, comprobado_el: null, nota: null, ...d });
const perfil = (extra: Partial<Perfil> = {}) => r<Perfil>("perfil", { desde_ejercicio: 2090, regimenes: ["Sueldos"], rfc: null, presenta_anual: "sí", area_finanzas: null, area_trabajo: null, nota: null, ...extra });
const linea = (gravado: number, exento: number, retenido: number, extra: Partial<LineaDeIngreso> = {}): LineaDeIngreso => ({ fuente: "f", etiqueta: "Nómina", de: "trabajo", regimen: UNO, bruto: gravado + exento, gravado, exento, retenido, n: 2, sin_desglose: 0 , ...extra });
const pago = (monto: number) => r<Pago>("g", { tipo: "pago_provisional", ejercicio: EJ, fecha: `${EJ}-03-01`, monto, regimen: null, concepto: null, nota: null });
const datos = (extra: Partial<Datos> = {}): Entrada["datos"] => ({
  regimenes: [r(UNO, { nombre: "Sueldos", nota: null })],
  perfiles: [perfil()],
  tipos: [],
  parametros: [param("p-uma", { clase: "uma", monto: peso(1000) }), param(TARIFA, { clase: "tarifa" }), param("p-uno", { clase: "regimen", regimen: UNO, metodo: "tarifa_anual" }), param("p-lim", { clase: "regla_anual", regla: "limite_para_declarar", monto: peso(100_000) })],
  tramos: [r("t1", { parametro: TARIFA, orden: 1, limite_inferior: 1, cuota_fija: 0, porcentaje: 10 })],
  deducciones: [],
  pagos: [],
  ...extra,
});
const armar = (opts: { lineas?: LineaDeIngreso[]; datos?: Entrada["datos"]; marcas?: ("liquidacion" | "otro_patron" | "intereses")[]; presentada?: Presentada | null; hoy?: string } = {}) => {
  const d = opts.datos ?? datos();
  const lineas = opts.lineas ?? [linea(peso(200_000), peso(10_000), peso(15_000))];
  const estimado = estimar({ ejercicio: EJ, datos: d, lineas, retiro: null, umaDeFinanzas: null, faltanDelOrigen: [], avisosDelOrigen: [] });
  return { estimado, v: armarDeclaracion({ estimado, lineas, perfil: d.perfiles[0] ?? null, parametros: d.parametros, ejercicio: EJ, hoy: opts.hoy ?? `${EJ + 1}-04-01`, marcas: opts.marcas ?? [], presentada: opts.presentada ?? null }) };
};

test("a cargo: impuesto 10 % de 200,000.00 menos 15,000.00 retenidos; los números salen del estimado", () => {
  const { estimado, v } = armar();
  assert.equal(v.estado, "con_resultado");
  assert.deepEqual(v.ganaste?.total, { recibiste: peso(210_000), no_paga: peso(10_000), si_paga: peso(200_000) });
  assert.deepEqual(v.sales, { sentido: "a_cargo", saldo: peso(5_000), impuesto: peso(20_000), exento: peso(10_000), deducciones: 0, base_gravable: peso(200_000), retenido: peso(15_000) });
  assert.equal(v.sales?.saldo, Math.abs(estimado.saldo!.neto));
  assert.deepEqual(v.portal?.map((p) => [p.clave, p.monto]), [["ingreso_anual", peso(210_000)], ["exentos", peso(10_000)], ["acumulables", peso(200_000)], ["deducciones", 0], ["retenido", peso(15_000)], ["saldo", peso(5_000)]]);
  assert.equal(v.portal?.at(-1)?.nombre, "Impuesto a cargo");
  assert.deepEqual(v.pagaste, { retenido: peso(15_000), pagos: 0 });
  assert.equal(v.toca.veredicto, "si");
});

test("a favor y en cero", () => {
  const favor = armar({ lineas: [linea(peso(200_000), 0, peso(25_000))] });
  assert.equal(favor.v.sales?.sentido, "a_favor");
  assert.equal(favor.v.sales?.saldo, peso(5_000));
  assert.equal(favor.v.portal?.at(-1)?.nombre, "Impuesto a favor");
  assert.equal(favor.v.revisar.some((x) => x.clave === "cuenta"), true);
  const cero = armar({ datos: datos({ pagos: [pago(peso(5_000))] }) });
  assert.equal(cero.v.sales?.sentido, "sin_saldo");
  assert.equal(cero.v.portal?.at(-1)?.nombre, "Sin saldo");
  assert.equal(cero.v.pagaste?.pagos, peso(5_000));
});

test("sin perfil o sin reglas no hay ningún número, solo lo que falta", () => {
  for (const d of [datos({ perfiles: [] }), datos({ parametros: [] })]) {
    const { v } = armar({ datos: d });
    assert.equal(v.estado, "sin_resultado");
    assert.ok(v.faltan.length > 0);
    assert.deepEqual([v.ganaste, v.restas, v.pagaste, v.sales, v.portal], [null, null, null, null, null]);
    assert.deepEqual(v.completos.slice(1, 5), [false, false, false, false]);
  }
});

test("ingreso cero: se calcula en cero sin error", () => {
  const { v } = armar({ lineas: [linea(0, 0, 0)] });
  assert.equal(v.estado, "con_resultado");
  assert.equal(v.sales?.saldo, 0);
  assert.equal(v.sales?.sentido, "sin_saldo");
});

test("liquidación o pensión: lleva un cálculo aparte y no se estima", () => {
  const { v } = armar({ marcas: ["liquidacion"] });
  assert.equal(v.estado, "aparte");
  assert.deepEqual([v.sales, v.portal, v.ganaste], [null, null, null]);
});

test("sin el límite del ejercicio, no se sabe si te toca por ingresos; con otro patrón, sí", () => {
  const sinLimite = armar({ datos: datos({ perfiles: [perfil({ presenta_anual: null })], parametros: datos().parametros.filter((p) => p.d.clase !== "regla_anual") }) });
  assert.equal(sinLimite.v.toca.razones.find((x) => x.clave === "limite")?.cumple, null);
  assert.equal(sinLimite.v.toca.veredicto, "quiza");
  const bajo = armar({ lineas: [linea(peso(50_000), 0, 0)], datos: datos({ perfiles: [perfil({ presenta_anual: "no" })] }) });
  assert.equal(bajo.v.toca.veredicto, "no");
  assert.equal(armar({ lineas: [linea(peso(50_000), 0, 0)], datos: datos({ perfiles: [perfil({ presenta_anual: "no" })] }), marcas: ["otro_patron"] }).v.toca.veredicto, "si");
});

test("presentada: congela lo que calculó Nodo y compara con el SAT", () => {
  const nodo = cifrasDe(armar().estimado)!;
  const base: Presentada = { id: "x", version: 1, presentada: `${EJ + 1}-04-12`, estado: "presentada", deposito: null, sat_saldo: peso(5_000), nodo, sat: { acumulable: peso(200_000) } };
  const igual = armar({ presentada: base }).v;
  assert.equal(igual.estado, "presentada");
  assert.equal(igual.presentada?.coincide, true);
  const otro = armar({ presentada: { ...base, sat_saldo: peso(4_000) } }).v;
  assert.equal(otro.presentada?.coincide, false);
  // sin cifras de Nodo guardadas no hay con qué comparar
  assert.equal(armar({ presentada: { ...base, nodo: null } }).v.presentada?.coincide, null);
});

test("lo que ganaste va por concepto de los recibos y cuadra con el estimado", () => {
  const conceptos = [{ concepto: "Sueldo", n: 4, gravado: peso(120_000), exento: 0 }, { concepto: "Aguinaldo", n: 1, gravado: peso(5_000), exento: peso(3_519) }];
  const { estimado, v } = armar({ lineas: [linea(peso(125_000), peso(3_519), peso(12_000), { conceptos }), { ...linea(peso(10_000), 0, 0), fuente: "g", etiqueta: "Intereses de tus cuentas", regimen: UNO, de: "finanzas" }] });
  assert.deepEqual(v.ganaste?.filas.map((f) => [f.etiqueta, f.recibiste, f.no_paga, f.si_paga]), [["Sueldo", peso(120_000), 0, peso(120_000)], ["Aguinaldo", peso(8_519), peso(3_519), peso(5_000)], ["Intereses de tus cuentas", peso(10_000), 0, peso(10_000)]]);
  const suma = (k: "recibiste" | "no_paga" | "si_paga") => v.ganaste!.filas.reduce((n, f) => n + f[k], 0);
  assert.deepEqual([suma("recibiste"), suma("no_paga"), suma("si_paga")], [v.ganaste!.total.recibiste, v.ganaste!.total.no_paga, v.ganaste!.total.si_paga]);
  // y el total es lo que usó el estimado: acumulable más exento
  const r0 = estimado.regimenes[0]!;
  assert.equal(v.ganaste!.total.recibiste, r0.ingresos + r0.exento);
  assert.equal(v.ganaste!.total.si_paga, estimado.pasos.find((p) => p.clave === "acumulable")!.monto);
});

test("qué tan firme es: lo que de verdad falta por saber, y solo si no hay nada, nada", () => {
  const claves = (o: Parameters<typeof armar>[0]) => armar(o).v.firmeza.map((x) => x.clave);
  const ultima = { ultima_fecha: `${EJ}-11-30` };
  // año abierto: se dice hasta cuándo hay recibos y que no se proyecta
  const abierto = armar({ lineas: [linea(peso(200_000), 0, peso(15_000), ultima)], hoy: `${EJ}-12-01` }).v.firmeza.find((x) => x.clave === "abierto")!;
  assert.match(abierto.detalle, /hasta el 30 de noviembre de 2098/);
  assert.match(abierto.detalle, /no se proyecta/);
  // año cerrado y con todas las reglas del SAT cargadas: no queda nada, salvo lo que el usuario marque
  const reglasSat = ["devolucion_automatica", "correccion_de_recibos", "limite_para_declarar", "limite_para_efirma"].map((k, i) => param(`a${i}`, k.startsWith("limite") ? { clase: "regla_anual", regla: k, monto: peso(1000) } : { clase: "regla_anual", regla: k, fecha: `${EJ + 1}-07-31` }));
  const completo = datos({ parametros: [...datos().parametros.filter((p) => p.d.clase !== "regla_anual"), ...reglasSat] });
  const fin = { lineas: [linea(peso(200_000), 0, peso(15_000), { ultima_fecha: `${EJ}-12-28` })], datos: completo, hoy: `${EJ + 1}-02-01` };
  assert.deepEqual(claves(fin), []);
  assert.deepEqual(claves({ ...fin, marcas: ["intereses"] }), ["intereses"]);
  assert.deepEqual(claves({ ...fin, lineas: [linea(peso(200_000), 0, peso(15_000), ultima)] }), ["recibos"]);
  // reglas sin publicar
  assert.deepEqual(claves({ ...fin, datos: datos() }), ["reglas"]);
  assert.match(armar({ ...fin, datos: datos() }).v.firmeza[0]!.detalle, /la devolución automática/);
});
