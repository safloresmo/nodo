import assert from "node:assert/strict";
import { test } from "node:test";
import { type Entrada, type LineaDeIngreso, estimar } from "../src/calculos.ts";
import { calendario, loQueToca } from "../src/fechas.ts";
import type { Datos, Parametro, Perfil, Reg } from "../src/leer.ts";
import { calcularTopes } from "../src/topes.ts";

// Fechas y topes con reglas INVENTADAS (ninguna cifra de aquí es la ley) y cuentas hechas a mano, en centavos.

const EJ = 2098;
const peso = (p: number) => p * 100;
const r = <T>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const UNO = "r-uno";
const TIPO_A = "t-a";
const TARIFA = "p-tarifa";
const param = (id: string, d: Partial<Parametro> & Pick<Parametro, "clase">): Reg<Parametro> => r(id, { ejercicio: EJ, regimen: null, tipo: null, metodo: null, porcentaje: null, monto: null, umas: null, sobre: null, regla: null, fecha: null, fundamento: "inventado", fuente: null, comprobado_el: null, nota: null, ...d });
const perfil = (regimenes: string[], extra: Partial<Perfil> = {}): Reg<Perfil> => r("perfil", { desde_ejercicio: 2090, regimenes, rfc: null, presenta_anual: "sí", area_finanzas: null, area_trabajo: null, nota: null, ...extra });
const linea = (gravado: number, exento = 0): LineaDeIngreso => ({ fuente: "f", etiqueta: "Fuente", de: "trabajo", regimen: UNO, bruto: gravado + exento, gravado, exento, retenido: 0, n: 1, sin_desglose: 0 });

const reglas = (extra: Reg<Parametro>[] = [], uma = peso(100_000)): Reg<Parametro>[] => [
  param("p-uma", { clase: "uma", monto: uma }),
  param(TARIFA, { clase: "tarifa" }),
  param("p-global", { clase: "tope_global", porcentaje: 15, umas: 5 }),
  param("p-tipo", { clase: "tope_de_tipo", tipo: TIPO_A, porcentaje: 10 }),
  param("p-uno", { clase: "regimen", regimen: UNO, metodo: "tarifa_anual" }),
  ...extra,
];
function datos(extra: Partial<Datos> = {}): Entrada["datos"] {
  return {
    regimenes: [r(UNO, { nombre: "Sueldos y salarios", nota: null })],
    perfiles: [perfil(["Sueldos y salarios"])],
    tipos: [r(TIPO_A, { nombre: "Tipo A", entra_al_tope: true, desde_finanzas: null, nota: null })],
    parametros: reglas(),
    tramos: [r("t1", { parametro: TARIFA, orden: 1, limite_inferior: 1, cuota_fija: 0, porcentaje: 10 }), r("t2", { parametro: TARIFA, orden: 2, limite_inferior: peso(100_000), cuota_fija: peso(10_000), porcentaje: 20 })],
    deducciones: [],
    pagos: [],
    ...extra,
  };
}
const ded = (id: string, monto: number) => r(id, { concepto: id, monto, fecha: `${EJ}-02-01`, tipo: TIPO_A, ejercicio: EJ, comprobante: null, entra_al_tope: null, regimen: null, nota: null });
const topes = (d = datos(), lineas = [linea(peso(200_000), peso(10_000))], umaDeFinanzas: number | null = null, ejercicio = EJ, acumulableAnterior: number | null = null) => {
  const estimado = estimar({ ejercicio, datos: d, lineas, retiro: null, umaDeFinanzas, acumulableAnterior, faltanDelOrigen: [], avisosDelOrigen: [] });
  return { estimado, v: calcularTopes({ datos: d, estimado, ejercicio, umaDeFinanzas, acumulableAnterior }) };
};
const global = (v: ReturnType<typeof topes>["v"]) => v.vasos.find((x) => x.clave === "global")!;

test("calendario: sin reglas del SAT, sus fechas salen por publicarse y las de la ley, firmes con sus días", () => {
  const c = calendario({ perfil: perfil(["Sueldos y salarios"]), parametros: [], ejercicio: 2026, hoy: "2026-12-22" });
  const h = (k: string) => c.find((x) => x.clave === k)!;
  assert.equal(h("cierre").en_dias, 9);
  assert.equal(h("constancia_de_intereses").en_dias, 55);
  assert.equal(h("declaracion_anual").fase, "abre");
  assert.equal(h("declaracion_anual").en_dias, 100);
  assert.equal(h("correccion_de_recibos").estado, "por_publicarse");
  assert.equal(h("correccion_de_recibos").fecha, null);
  assert.equal(h("devolucion_automatica").en_dias, null);
  assert.equal(c[0]!.clave, "cierre");
});

test("calendario: la regla propia del ejercicio da fecha firme; la del año anterior solo es referencia", () => {
  const p = [param("a", { clase: "regla_anual", regla: "devolucion_automatica", fecha: "2098-07-31", ejercicio: 2097 }), param("b", { clase: "regla_anual", regla: "correccion_de_recibos", fecha: "2099-02-28" })];
  const c = calendario({ perfil: perfil(["Sueldos y salarios"]), parametros: p, ejercicio: EJ, hoy: `${EJ}-12-22` });
  const dev = c.find((x) => x.clave === "devolucion_automatica")!;
  assert.equal(dev.estado, "por_publicarse");
  assert.deepEqual(dev.referencia, { ejercicio: 2097, fecha: "2098-07-31" });
  const cor = c.find((x) => x.clave === "correccion_de_recibos")!;
  assert.equal(cor.estado, "firme");
  assert.equal(cor.fecha, "2099-02-28");
  assert.equal(cor.fundamento, "inventado");
});

test("calendario: el 31 de diciembre es hoy y el 1 de enero ya pasó", () => {
  const dic = calendario({ perfil: perfil(["Sueldos y salarios"]), parametros: [], ejercicio: 2026, hoy: "2026-12-31" }).find((x) => x.clave === "cierre")!;
  assert.deepEqual([dic.fase, dic.en_dias, dic.estado], ["hoy", 0, "firme"]);
  const ene = calendario({ perfil: perfil(["Sueldos y salarios"]), parametros: [], ejercicio: 2026, hoy: "2027-01-01" });
  const c = ene.find((x) => x.clave === "cierre")!;
  assert.deepEqual([c.estado, c.en_dias, c.fase], ["pasada", null, null]);
  assert.equal(ene.at(-1)!.clave, "cierre");
  // el ejercicio nuevo, ese mismo día: faltan 364 días
  assert.equal(calendario({ perfil: null, parametros: [], ejercicio: 2027, hoy: "2027-01-01" }).find((x) => x.clave === "cierre")!.en_dias, 364);
});

test("calendario: abril abierto cuenta los días que quedan y presenta_anual «no» lo quita; sin perfil se calcula con lo general", () => {
  const abril = calendario({ perfil: perfil(["Sueldos y salarios"]), parametros: [], ejercicio: 2026, hoy: "2027-04-10" }).find((x) => x.clave === "declaracion_anual")!;
  assert.deepEqual([abril.fase, abril.en_dias], ["abierto", 20]);
  assert.ok(!calendario({ perfil: perfil(["Sueldos y salarios"], { presenta_anual: "no" }), parametros: [], ejercicio: 2026, hoy: "2026-12-22" }).some((x) => x.clave === "declaracion_anual"));
  assert.ok(calendario({ perfil: null, parametros: [], ejercicio: 2026, hoy: "2026-12-22" }).length >= 4);
});

test("lo que te toca sale del perfil, y sin perfil no se afirma nada", () => {
  assert.equal(loQueToca(null), null);
  const s = loQueToca(perfil(["Sueldos y salarios"]))!;
  assert.deepEqual(s.te_toca.map((x) => x.clave), ["declaracion", "aviso_al_patron"]);
  assert.deepEqual(s.no_te_toca.map((x) => x.clave), ["pagos_cada_mes", "iva"]);
  const o = loQueToca(perfil(["Sueldos y salarios", "Arrendamiento"]))!;
  assert.ok(o.te_toca.some((x) => x.clave === "pagos_cada_mes"));
  assert.equal(o.no_te_toca.length, 0);
});

test("topes: parcial, con lo que cabe, y el global sobre el TOTAL con lo exento", () => {
  const { estimado, v } = topes(datos({ deducciones: [ded("d1", peso(10_000))] }));
  const g = global(v);
  // 15 % de 210,000.00 = 31,500.00 (5 UMA serían 500,000.00)
  assert.deepEqual([g.estado, g.tope, g.llevas, g.caben, g.de_mas], ["parcial", peso(31_500), peso(10_000), peso(21_500), 0]);
  assert.equal(g.limites.find((x) => x.manda)?.limite, "porcentaje");
  assert.equal(g.limites.find((x) => x.limite === "porcentaje")?.base, peso(210_000));
  assert.equal(estimado.deducciones.tope_global, g.tope);
  const t = v.vasos.find((x) => x.clave === `tipo:${TIPO_A}`)!;
  // el del tipo, sobre lo acumulable: 10 % de 200,000.00
  assert.deepEqual([t.tope, t.llevas, t.caben], [peso(20_000), peso(10_000), peso(10_000)]);
  assert.equal(estimado.deducciones.por_tipo[0]!.tope, t.tope);
  assert.equal(g.renglones.length, 1);
});

test("topes: justo lleno, sobre el tope y vacío", () => {
  const sinTipo = reglas().filter((p) => p.id !== "p-tipo");
  const justo = global(topes(datos({ parametros: sinTipo, deducciones: [ded("d1", peso(31_500))] })).v);
  assert.deepEqual([justo.estado, justo.caben, justo.de_mas, justo.nivel], ["lleno", 0, 0, 1]);
  const sobre = global(topes(datos({ parametros: sinTipo, deducciones: [ded("d1", peso(40_000))] })).v);
  assert.deepEqual([sobre.estado, sobre.de_mas, sobre.caben], ["lleno", peso(8_500), 0]);
  const vacio = global(topes().v);
  assert.deepEqual([vacio.estado, vacio.llevas, vacio.nivel], ["vacio", 0, 0]);
});

test("topes: ingreso cero da un tope de cero, lleno y sin dividir entre cero", () => {
  const g = global(topes(datos({ parametros: reglas().filter((p) => p.id !== "p-tipo"), deducciones: [ded("d1", peso(100))] }), [linea(0)]).v);
  assert.deepEqual([g.tope, g.estado, g.nivel, g.caben], [0, "lleno", 1, 0]);
  const v0 = global(topes(datos(), [linea(0)]).v);
  assert.deepEqual([v0.tope, v0.estado], [0, "lleno"]);
});

test("topes: sin la UMA propia del ejercicio sale «sin tope todavía», aunque el estimado herede la anterior", () => {
  const d = datos({ parametros: reglas([], peso(100_000)).map((p) => (p.d.clase === "uma" ? { ...p, d: { ...p.d, ejercicio: EJ - 1 } } : p)) });
  const { estimado, v } = topes(d);
  assert.equal(estimado.deducciones.tope_global, peso(31_500));
  const g = global(v);
  assert.deepEqual([g.estado, g.tope, g.caben], ["sin_tope", null, null]);
  assert.match(g.falta ?? "", /UMA/);
  // la UMA de Finanzas del mismo año sí cuenta
  assert.equal(global(topes(d, undefined, peso(100_000)).v).estado, "vacio");
});

test("topes: un ejercicio sin sus reglas lo dice todo y lista lo que falta", () => {
  const d = datos({ parametros: reglas().map((p) => ({ ...p, d: { ...p.d, ejercicio: EJ - 1 } })) });
  const v = topes(d).v;
  assert.equal(v.sin_reglas, true);
  assert.ok(v.vasos.every((x) => x.estado === "sin_tope" && x.tope === null));
  assert.deepEqual(v.faltan.map((x) => x.clave), ["uma", "topes", "reglas_del_sat", "tarifa"]);
  assert.equal(v.faltan.find((x) => x.clave === "tarifa")!.estado, "por_confirmar");
});

test("topes: sin perfil el porcentaje no se sabe y no se inventa un número", () => {
  const { estimado, v } = topes(datos({ perfiles: [] }));
  assert.equal(estimado.calculable, false);
  const g = global(v);
  assert.deepEqual([g.estado, g.tope], ["no_se_sabe", null]);
  assert.equal(v.regreso_por_100, null);
});

test("topes: de cada $100 que deduces, la tasa de la fila de esta persona; sin estimado calculable, nada", () => {
  // base 200,000.00 - 10,000.00 = 190,000.00: fila del 20 %
  assert.equal(topes(datos({ deducciones: [ded("d1", peso(10_000))] })).v.regreso_por_100, 20);
  // base 50,000.00: fila del 10 %
  assert.equal(topes(datos(), [linea(peso(50_000))]).v.regreso_por_100, 10);
  assert.equal(topes(datos(), [linea(0)]).v.regreso_por_100, null);
  assert.equal(topes(datos({ perfiles: [] })).v.regreso_por_100, null);
});

test("topes: los donativos se miden sobre lo del año anterior; sin ello, no se sabe", () => {
  const donativos = param("p-don", { clase: "tope_de_tipo", tipo: "t-don", porcentaje: 7, sobre: "acumulable_anterior" });
  const d = datos({ tipos: [...datos().tipos, r("t-don", { nombre: "Donativos", entra_al_tope: false, desde_finanzas: null, nota: null })], parametros: [...reglas(), donativos] });
  const sabe = topes(d, undefined, null, EJ, peso(100_000)).v.vasos.find((x) => x.clave === "tipo:t-don")!;
  // 7 % de 100,000.00 del año anterior
  assert.deepEqual([sabe.estado, sabe.tope, sabe.caben], ["vacio", peso(7_000), peso(7_000)]);
  assert.equal(sabe.limites[0]?.sobre, "acumulable_anterior");
  const no = topes(d).v.vasos.find((x) => x.clave === "tipo:t-don")!;
  assert.deepEqual([no.estado, no.tope], ["no_se_sabe", null]);
  assert.equal(no.falta, `Falta lo que ganaste en ${EJ - 1}`);
});

test("topes: el subtítulo del global solo lista los tipos si dicen algo más que su nombre", () => {
  const unico = datos({ tipos: [r("t-g", { nombre: "Gastos personales", entra_al_tope: true, desde_finanzas: null, nota: null })] });
  assert.equal(global(topes(unico).v).nota, null);
  const varios = datos({ tipos: [r("t-1", { nombre: "Médicos", entra_al_tope: true, desde_finanzas: null, nota: null }), r("t-2", { nombre: "Seguros", entra_al_tope: true, desde_finanzas: null, nota: null })] });
  assert.equal(global(topes(varios).v).nota, "Médicos, Seguros");
  assert.equal(global(topes(datos({ tipos: [r("t-1", { nombre: "Médicos", entra_al_tope: true, desde_finanzas: null, nota: null })] })).v).nota, "Médicos");
});
