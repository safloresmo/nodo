import { normalizeConcept } from "@nodo/core";
import { type Mov, esApoyo, gastoPorCategoria, ingresoDelMes, mesDe } from "./calculos.ts";
import type { Datos, Movimiento, PlanGuardado } from "./leer.ts";
import { ocurrencias } from "./planeacion.ts";
import { type Estrategia, type EstrategiaDeDeudas, estrategiaDeDeudas } from "./plan-deudas.ts";
import { diasEntre, mesesDespues, sumarDias } from "./calculos.ts";

// El plan de gasto del mes en curso, solo en pesos: de lo que ganas, una parte para cada cosa (50/30/20, 70/20/10, 80/20 o a tu medida) o
// «págate primero». Puro, en centavos enteros. Lo que no se puede saber con los datos se dice (`sin_pareja`, `por_clasificar`), no se supone.

const BASE = "MXN";
const LIQUIDAS = ["efectivo", "corriente"];
const DE_AHORRO = ["ahorro", "inversion", "retiro"];
const DE_DEUDA = ["credito", "prestamo"];

export type TipoDePlan = "50_30_20" | "70_20_10" | "80_20" | "a_tu_medida" | "paga_primero" | "base_cero" | "sobres";
export const TIPOS_POR_PORCENTAJES = ["50_30_20", "70_20_10", "80_20", "a_tu_medida"] as const;
type De = "necesidades" | "gustos" | "gasto" | "ahorro" | "deuda" | "ahorro_y_deuda";
interface Parte {
  clave: string;
  nombre: string;
  de: De;
  porcentaje: number;
}
/** Las partes de cada plan por porcentajes, en el orden en que se muestran. `clasifica`: pide saber qué es necesidad y qué gusto. */
export function partesDe(tipo: (typeof TIPOS_POR_PORCENTAJES)[number], medida?: readonly number[] | null): { partes: Parte[]; clasifica: boolean } {
  if (tipo === "70_20_10") return { clasifica: false, partes: [{ clave: "vivir", nombre: "Vivir", de: "gasto", porcentaje: 70 }, { clave: "ahorro", nombre: "Ahorro", de: "ahorro", porcentaje: 20 }, { clave: "deudas", nombre: "Deudas", de: "deuda", porcentaje: 10 }] };
  if (tipo === "80_20") return { clasifica: false, partes: [{ clave: "gastar", nombre: "Gastar", de: "gasto", porcentaje: 80 }, { clave: "ahorro", nombre: "Ahorro y deudas", de: "ahorro_y_deuda", porcentaje: 20 }] };
  const [n, g, a] = tipo === "a_tu_medida" && medida ? medida : [50, 30, 20];
  return { clasifica: true, partes: [{ clave: "necesidades", nombre: "Necesidades", de: "necesidades", porcentaje: n! }, { clave: "gustos", nombre: "Gustos", de: "gustos", porcentaje: g! }, { clave: "ahorro", nombre: "Ahorro y deudas", de: "ahorro_y_deuda", porcentaje: a! }] };
}
const finDeMes = (f: string) => sumarDias(mesesDespues(`${f.slice(0, 7)}-01`, 1), -1);

/** Lo que queda entre los días que faltan del mes, hoy incluido, redondeado hacia abajo al centavo. */
export function ritmoDeGasto(restante: number | null, hoy: string): Ritmo | null {
  if (restante === null || restante <= 0) return null;
  const fin = finDeMes(hoy);
  const por_dia = Math.floor(restante / (diasEntre(hoy, fin) + 1));
  return por_dia > 0 ? { por_dia, dia_final: Number(fin.slice(8)) } : null;
}

/** Tres enteros de 0 a 100 que suman 100; si no, el motivo en llano. */
export function comprobarMedida(p: readonly number[]): string | null {
  if (p.length !== 3 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 100)) return "los porcentajes son tres números enteros de 0 a 100";
  const suma = p[0]! + p[1]! + p[2]!;
  return suma === 100 ? null : `los porcentajes suman ${suma}: tienen que sumar 100`;
}

export type Clase503020 = "necesidad" | "gusto";

/** Una regla, un lugar: «necesidad» (true o false) manda; si está vacía vale el grupo («Necesidades» o «Gustos»); lo demás no está clasificado. */
export function claseDeCategoria(c: { necesidad?: boolean | null; grupo?: string | null }): Clase503020 | null {
  if (c.necesidad === true) return "necesidad";
  if (c.necesidad === false) return "gusto";
  const g = normalizeConcept(c.grupo ?? "");
  if (g === "necesidad" || g === "necesidades") return "necesidad";
  if (g === "gusto" || g === "gustos") return "gusto";
  return null;
}

/** El grupo que se escribe al clasificar: solo si estaba vacío o era uno de los dos; otro grupo de la persona no se pisa (null). */
export function grupoAlClasificar(c: { grupo?: string | null }, clase: Clase503020): string | null {
  const g = normalizeConcept(c.grupo ?? "");
  const mio = g === "" || ["necesidad", "necesidades", "gusto", "gustos"].includes(g);
  return mio ? (clase === "necesidad" ? "Necesidades" : "Gustos") : null;
}

const NECESIDAD = /renta|alquiler|hipoteca|luz|electric|agua|gas\b|internet|tel[eé]fono|celular|s[uú]per|despensa|mercado|comida|salud|m[eé]dic|farmacia|doctor|transporte|gasolina|colegiatura|escuela|seguro|impuesto|servicios|mantenimiento|predial/i;
const GUSTO = /restaurante|salida|entretenimiento|ocio|cine|viaje|ropa|suscrip|streaming|antojo|regalo|caf[eé]|bar\b|juego|hobby|compras|diversi|vacacion|spotify|netflix/i;
/** Una sugerencia por el nombre; nunca se guarda sin que la persona toque «Guardar». */
export const sugerirClase = (nombre: string): Clase503020 | null => (NECESIDAD.test(nombre) ? "necesidad" : GUSTO.test(nombre) ? "gusto" : null);

export interface RenglonDelPlan {
  clave: string;
  nombre: string;
  porcentaje: number;
  /** Lo que te toca; null sin ingreso. */
  meta: number | null;
  llevas: number;
  /** Meta menos lo que llevas: positivo es lo que queda (o falta, en ahorro); negativo, lo que te pasaste (o de más, en ahorro). Null sin ingreso. */
  diferencia: number | null;
  /** Solo en lo que es gasto: lo que puedes gastar al día lo que resta del mes, ya descontado lo que falta clasificar. Null sin meta, si ya te pasaste o si no alcanza ni un centavo al día. */
  ritmo: Ritmo | null;
  /** Gasto: no pasarte de la meta; ahorro y deudas: llegar a ella. Null sin ingreso, o si lo que falta clasificar podría cambiar la respuesta. */
  cumple: boolean | null;
}
export interface Ritmo {
  por_dia: number;
  /** El último día del mes, para decir «hasta el 31». */
  dia_final: number;
}
export interface CategoriaClasificable {
  categoria: string;
  version: number;
  nombre: string;
  grupo: string | null;
  clase: Clase503020 | null;
  /** El grupo está vacío o es «Necesidades»/«Gustos»: al clasificar se puede poner el grupo acorde sin pisar otro de la persona. */
  grupo_libre: boolean;
  gasto_mes: number;
  /** Solo si no tiene clase: lo que sugiere su nombre. */
  sugerencia: Clase503020 | null;
}
export interface AhorroDelMes {
  traspasos: number;
  /** Lo que se pagó a tarjetas y préstamos desde ahorro, inversión o retiro: ya está restado de `traspasos`. */
  pagos_desde_ahorro: number;
  deuda: { pagos: number; compras_con_credito: number; bajo: number };
  sin_pareja: number;
}
interface Base {
  mes: string;
  ingreso: { recibido: number; esperado: number; base: number; sin_ligar: boolean };
  ahorro: AhorroDelMes;
  gasto_mes: number;
  sin_contar_otras_monedas: boolean;
}
export interface PlanPorPorcentajes extends Base {
  tipo: (typeof TIPOS_POR_PORCENTAJES)[number];
  sin_ingreso: boolean;
  renglones: RenglonDelPlan[];
  /** Solo si el plan separa necesidades y gustos. Gasto sin clase: las categorías sin clasificar y lo que no tiene categoría (puede ser negativo por reembolsos). Nunca se reparte. */
  por_clasificar: { llevas: number; sin_categoria: number; categorias: { categoria: string; nombre: string; gasto_mes: number }[] } | null;
  /** Las categorías de gasto, para clasificarlas. Vacío si el plan no lo pide. */
  categorias: CategoriaClasificable[];
}
export interface PlanPagaPrimero extends Base {
  tipo: "paga_primero";
  /** Cómo se aparta: un porcentaje de cada ingreso o un monto fijo por cada uno. */
  regla: { porcentaje: number | null; monto: number | null };
  cobros: { fecha: string; importe: number; apartar: number }[];
  /** Lo que tocaba apartar de lo cobrado este mes, lo que de verdad se apartó (ahorro y deudas) y lo que falta. */
  apartar: number;
  apartado: number;
  falta: number;
  /** El último cobro del mes, para el recordatorio «Cobraste $X: aparta $Y» mientras falte algo; Y es lo menor entre lo que tocaba de ese cobro y lo que falta. */
  recordar: { fecha: string; importe: number; apartar: number } | null;
}
export interface CategoriaConTope {
  categoria: string;
  version: number;
  nombre: string;
  /** Null: sin tope. */
  tope: number | null;
  gasto_mes: number;
  /** Lo gastado el mes pasado: la sugerencia para poner un tope; no se guarda sola. */
  mes_pasado: number;
}
interface ConTopes extends Base {
  sin_ingreso: boolean;
  categorias: CategoriaConTope[];
  /** La suma de los topes. */
  topes: number;
  sin_topes: boolean;
}
export interface PlanBaseCero extends ConTopes {
  tipo: "base_cero";
  ahorro_previsto: number;
  /** Ingreso del mes menos topes menos ahorro previsto: negativo si se asignó de más. No toca el gasto real. */
  por_asignar: number;
}
export interface Sobre {
  categoria: string;
  nombre: string;
  tope: number;
  gasto: number;
  /** Tope menos gasto: negativo es lo que te pasaste. */
  restante: number;
  ritmo: Ritmo | null;
}
export interface PlanSobres extends ConTopes {
  tipo: "sobres";
  /** Del que está por acabarse (o ya se acabó) al más holgado. */
  sobres: Sobre[];
  /** Lo gastado en categorías sin sobre y sin categoría; puede ser negativo por reembolsos. */
  sin_sobre: number;
}
export interface LecturaDePlan {
  /** El área tiene la colección «plan»; si no, hay que actualizarla para guardar uno. */
  disponible: boolean;
  /** La versión del registro del plan (aunque se haya dejado): hace falta para cambiarlo. Null si aún no hay registro. */
  version: number | null;
  elegido: { gasto: TipoDePlan; porcentajes: number[] | null; ahorro_previsto: number | null } | null;
  lectura: PlanPorPorcentajes | PlanPagaPrimero | PlanBaseCero | PlanSobres | null;
  /** La estrategia de deudas, aparte del plan de gasto: se elige en la pestaña Deudas. */
  estrategia: { elegida: Estrategia | null; pago_extra: number | null; lectura: EstrategiaDeDeudas | null };
}

/** Traspasos netos del mes hacia ahorro, inversión o retiro desde efectivo o cuenta corriente (lo que se saca resta). */
export function ahorroPorTraspasos(datos: Datos, mes: string, hoy: string): { neto: number; sin_pareja: number; pagos_desde_ahorro: number } {
  const clase = new Map(datos.cuentas.map((c) => [c.id, c.d.clase]));
  const lados = datos.movimientos.map((m) => m.d).filter((m): m is Movimiento => m.clase === "traspaso" && m.moneda === BASE && mesDe(m.fecha) === mes && m.fecha <= hoy);
  const porOperacion = new Map<string, Movimiento[]>();
  let sinPareja = 0;
  for (const m of lados) {
    if (!m.operacion) {
      sinPareja++;
      continue;
    }
    porOperacion.set(m.operacion, [...(porOperacion.get(m.operacion) ?? []), m]);
  }
  let neto = 0;
  for (const par of porOperacion.values()) {
    if (par.length !== 2) {
      sinPareja += par.length;
      continue;
    }
    const [a, b] = par as [Movimiento, Movimiento];
    const [ca, cb] = [clase.get(a.cuenta) ?? "", clase.get(b.cuenta) ?? ""];
    const ahorro = DE_AHORRO.includes(ca) && LIQUIDAS.includes(cb) ? a : DE_AHORRO.includes(cb) && LIQUIDAS.includes(ca) ? b : null;
    if (ahorro) neto += ahorro.importe;
  }
  // pagar una tarjeta o un préstamo desde el ahorro baja la deuda y también el ahorro: no es ahorro nuevo. El lado de la cuenta de ahorro es un
  // movimiento «pago_tarjeta» negativo; el de la tarjeta, positivo (ese lo cuenta `deudaBajada`)
  const pagosDesdeAhorro = datos.movimientos
    .map((m) => m.d)
    .filter((m) => m.clase === "pago_tarjeta" && m.importe < 0 && m.moneda === BASE && mesDe(m.fecha) === mes && m.fecha <= hoy && DE_AHORRO.includes(clase.get(m.cuenta) ?? ""))
    .reduce((a, m) => a - m.importe, 0);
  return { neto: neto - pagosDesdeAhorro, sin_pareja: sinPareja, pagos_desde_ahorro: pagosDesdeAhorro };
}

/**
 * Lo que de verdad bajó la deuda: pagos a tarjetas y préstamos menos lo comprado con crédito en el mes (los reembolsos a una tarjeta restan de eso),
 * solo si queda positivo. Una compra a meses es un solo cargo por el total en el mes de la compra: ya contó como gasto y aquí resta completa; sus cuotas
 * se ven después como pagos de tarjeta. Los intereses y comisiones de la tarjeta no se pueden separar de lo comprado.
 */
export function deudaBajada(datos: Datos, mes: string, hoy: string): { pagos: number; compras_con_credito: number; bajo: number } {
  const deuda = new Set(datos.cuentas.filter((c) => DE_DEUDA.includes(c.d.clase) && c.d.moneda === BASE).map((c) => c.id));
  const delMes = datos.movimientos.map((m) => m.d).filter((m) => deuda.has(m.cuenta) && m.moneda === BASE && mesDe(m.fecha) === mes && m.fecha <= hoy);
  const pagos = delMes.filter((m) => m.clase === "pago_tarjeta" && m.importe > 0).reduce((a, m) => a + m.importe, 0);
  // un reembolso a la tarjeta no es un pago tuyo y ya restó del gasto: las compras no bajan de cero
  const compras = Math.max(0, -delMes.filter((m) => ["gasto", "compra_meses", "reembolso"].includes(m.clase)).reduce((a, m) => a + m.importe, 0));
  return { pagos, compras_con_credito: compras, bajo: Math.max(0, pagos - compras) };
}

/**
 * Lo recibido más lo que falta por llegar este mes. Un ingreso recurrente cuya siguiente fecha quedó atrás de un depósito ligado a él (misma fuente) ya
 * llegó: no se cuenta otra vez. Un ingreso registrado sin ligar a ningún recurrente no se puede reconocer con certeza: se avisa (`sin_ligar`), no se adivina.
 */
function ingresoDelPlan(datos: Datos, mes: string, hoy: string) {
  const movs: Mov[] = datos.movimientos.map((m) => m.d);
  const recibido = ingresoDelMes(movs, mes, BASE, hoy);
  const hasta = sumarDias(mesesDespues(`${mes}-01`, 1), -1);
  let esperado = 0;
  for (const i of datos.ingresos_recurrentes) {
    if ((i.d.estado ?? "activo") !== "activo" || !i.d.monto || !i.d.frecuencia || (i.d.moneda ?? BASE) !== BASE) continue;
    const ultimoLigado = datos.movimientos.map((m) => m.d).filter((m) => m.fuente === i.id).map((m) => m.fecha).sort().at(-1);
    for (const f of ocurrencias(i.d.siguiente_fecha, i.d.frecuencia, i.d.dia, hasta)) if (mesDe(f) === mes && !(ultimoLigado && f <= ultimoLigado)) esperado += i.d.monto;
  }
  const sinLigar = esperado > 0 && datos.movimientos.some((m) => m.d.clase === "ingreso" && !esApoyo(m.d) && !m.d.fuente && m.d.moneda === BASE && mesDe(m.d.fecha) === mes && m.d.fecha <= hoy);
  return { recibido, esperado, base: recibido + esperado, sin_ligar: sinLigar };
}

function baseDelMes(datos: Datos, hoy: string): Base {
  const mes = mesDe(hoy);
  const gasto = gastoPorCategoria(datos.movimientos.map((m) => m.d), mes, BASE, hoy);
  return {
    mes,
    ingreso: ingresoDelPlan(datos, mes, hoy),
    ahorro: (() => {
      const { neto, sin_pareja, pagos_desde_ahorro } = ahorroPorTraspasos(datos, mes, hoy);
      return { traspasos: neto, pagos_desde_ahorro, deuda: deudaBajada(datos, mes, hoy), sin_pareja };
    })(),
    gasto_mes: [...gasto.values()].reduce((a, b) => a + b, 0),
    sin_contar_otras_monedas: datos.cuentas.some((c) => c.d.moneda !== BASE) || datos.movimientos.some((m) => m.d.moneda !== BASE),
  };
}

/** Un plan por porcentajes: lo que te toca de tu ingreso del mes (recibido más esperado) y lo que llevas en cada parte. Los montos suman la base exacta; el centavo sobrante va al ahorro. */
export function planPorPorcentajes(datos: Datos, hoy: string, tipo: PlanPorPorcentajes["tipo"], medida?: readonly number[] | null): PlanPorPorcentajes {
  const base = baseDelMes(datos, hoy);
  const { partes, clasifica } = partesDe(tipo, medida);
  const total = base.ingreso.base;
  const sinIngreso = total <= 0;

  // el gasto, con la misma función que `gasto_mes`, repartido por la clase de su categoría
  const movs: Mov[] = datos.movimientos.map((m) => m.d);
  const gasto = gastoPorCategoria(movs, base.mes, BASE, hoy);
  const porId = new Map(datos.categorias.map((c) => [c.id, c]));
  const llevas = { necesidad: 0, gusto: 0 };
  const sinClase: { categoria: string; nombre: string; gasto_mes: number }[] = [];
  let sinCategoria = 0;
  for (const [id, monto] of gasto) {
    const c = id === null ? undefined : porId.get(id);
    const clase = c ? claseDeCategoria(c.d) : null;
    if (clase) llevas[clase] += monto;
    else if (c) sinClase.push({ categoria: c.id, nombre: c.d.nombre, gasto_mes: monto });
    else sinCategoria += monto;
  }
  const porClasificar = sinCategoria + sinClase.reduce((a, c) => a + c.gasto_mes, 0);
  const ahorroYDeuda = base.ahorro.traspasos + base.ahorro.deuda.bajo;
  const lleva = (de: De) => ({ necesidades: llevas.necesidad, gustos: llevas.gusto, gasto: base.gasto_mes, ahorro: base.ahorro.traspasos, deuda: base.ahorro.deuda.bajo, ahorro_y_deuda: ahorroYDeuda })[de];

  const metas = partes.map((p) => (sinIngreso ? null : Math.floor((total * p.porcentaje) / 100)));
  if (!sinIngreso) {
    // el resto de dividir va a la primera parte de ahorro (o la última si el plan no tiene)
    const k = partes.findIndex((p) => p.de === "ahorro" || p.de === "ahorro_y_deuda");
    metas[k < 0 ? partes.length - 1 : k] = metas[k < 0 ? partes.length - 1 : k]! + (total - metas.reduce<number>((a, m) => a + (m ?? 0), 0));
  }
  // lo gastado sin clasificar puede caer en cualquier parte: hasta saberlo, ninguna presume ese dinero
  const pendiente = clasifica ? Math.max(0, porClasificar) : 0;
  const renglones = partes.map((p, i): RenglonDelPlan => {
    const meta = metas[i]!;
    const ahorra = p.de === "ahorro" || p.de === "deuda" || p.de === "ahorro_y_deuda";
    const diferencia = meta === null ? null : meta - lleva(p.de);
    return { clave: p.clave, nombre: p.nombre, porcentaje: p.porcentaje, meta, llevas: lleva(p.de), diferencia, ritmo: ahorra || diferencia === null ? null : ritmoDeGasto(diferencia - pendiente, hoy), cumple: diferencia === null ? null : ahorra ? diferencia <= 0 : diferencia < 0 ? false : diferencia >= pendiente ? true : null };
  });

  const categorias = !clasifica
    ? []
    : datos.categorias
        .filter((c) => c.d.tipo !== "ingreso" && (!c.d.oculta || gasto.has(c.id)))
        .map((c): CategoriaClasificable => {
          const clase = claseDeCategoria(c.d);
          return { categoria: c.id, version: c.version, nombre: c.d.nombre, grupo: c.d.grupo ?? null, clase, grupo_libre: grupoAlClasificar(c.d, "gusto") !== null, gasto_mes: gasto.get(c.id) ?? 0, sugerencia: clase ? null : sugerirClase(c.d.nombre) };
        })
        .sort((a, b) => b.gasto_mes - a.gasto_mes || (a.nombre < b.nombre ? -1 : 1));

  return { ...base, tipo, sin_ingreso: sinIngreso, renglones, por_clasificar: clasifica ? { llevas: porClasificar, sin_categoria: sinCategoria, categorias: sinClase } : null, categorias };
}

/** «Págate primero»: de cada ingreso del mes se aparta un porcentaje o un monto fijo. Compara lo que tocaba con lo que de verdad se apartó (ahorro y deudas); nunca mueve dinero. */
export function planPagaPrimero(datos: Datos, hoy: string, regla: { porcentaje: number | null; monto: number | null }): PlanPagaPrimero {
  const base = baseDelMes(datos, hoy);
  const apartarDe = (importe: number) => (regla.monto !== null ? Math.min(regla.monto, importe) : Math.floor((importe * (regla.porcentaje ?? 0)) / 100));
  const cobros = datos.movimientos
    .map((m) => m.d)
    .filter((m) => m.clase === "ingreso" && !esApoyo(m) && m.moneda === BASE && mesDe(m.fecha) === base.mes && m.fecha <= hoy && m.importe > 0)
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
    .map((m) => ({ fecha: m.fecha, importe: m.importe, apartar: apartarDe(m.importe) }));
  const apartar = cobros.reduce((a, c) => a + c.apartar, 0);
  const apartado = base.ahorro.traspasos + base.ahorro.deuda.bajo;
  const falta = Math.max(0, apartar - apartado);
  return { ...base, tipo: "paga_primero", regla, cobros, apartar, apartado, falta, recordar: falta > 0 && cobros.length > 0 ? { ...cobros.at(-1)!, apartar: Math.min(cobros.at(-1)!.apartar, falta) } : null };
}

function conTopes(datos: Datos, hoy: string): ConTopes & { gasto: Map<string | null, number> } {
  const base = baseDelMes(datos, hoy);
  const movs: Mov[] = datos.movimientos.map((m) => m.d);
  const gasto = gastoPorCategoria(movs, base.mes, BASE, hoy);
  const anterior = mesDe(mesesDespues(`${base.mes}-01`, -1));
  const pasado = gastoPorCategoria(movs, anterior, BASE, sumarDias(`${base.mes}-01`, -1));
  const categorias = datos.categorias
    .filter((c) => c.d.tipo !== "ingreso" && (!c.d.oculta || gasto.has(c.id) || (c.d.tope_mensual ?? 0) > 0))
    .map((c): CategoriaConTope => ({ categoria: c.id, version: c.version, nombre: c.d.nombre, tope: c.d.tope_mensual && c.d.tope_mensual > 0 ? c.d.tope_mensual : null, gasto_mes: gasto.get(c.id) ?? 0, mes_pasado: Math.max(0, pasado.get(c.id) ?? 0) }))
    .sort((a, b) => (a.tope === null ? 1 : 0) - (b.tope === null ? 1 : 0) || b.gasto_mes - a.gasto_mes || (a.nombre < b.nombre ? -1 : 1));
  const topes = categorias.reduce((a, c) => a + (c.tope ?? 0), 0);
  return { ...base, sin_ingreso: base.ingreso.base <= 0, categorias, topes, sin_topes: topes === 0, gasto };
}

/** Base cero: el ingreso del mes menos los topes de las categorías y el ahorro previsto; lo que sobre (o falte) es «por asignar». Solo usa los topes: no mira el gasto real. */
export function planBaseCero(datos: Datos, hoy: string, ahorroPrevisto: number): PlanBaseCero {
  const { gasto: _g, ...t } = conTopes(datos, hoy);
  return { ...t, tipo: "base_cero", ahorro_previsto: ahorroPrevisto, por_asignar: t.ingreso.base - t.topes - ahorroPrevisto };
}

/** Sobres: cada categoría con tope es un sobre; se ordenan por lo que está por acabarse (más usado primero). */
export function planSobres(datos: Datos, hoy: string): PlanSobres {
  const { gasto, ...t } = conTopes(datos, hoy);
  const sobres = t.categorias
    .filter((c) => c.tope !== null)
    .map((c): Sobre => ({ categoria: c.categoria, nombre: c.nombre, tope: c.tope!, gasto: c.gasto_mes, restante: c.tope! - c.gasto_mes, ritmo: ritmoDeGasto(c.tope! - c.gasto_mes, hoy) }))
    .sort((a, b) => b.gasto / b.tope - a.gasto / a.tope || a.restante - b.restante || (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : a.categoria < b.categoria ? -1 : 1));
  const total = [...gasto.values()].reduce((a, b) => a + b, 0);
  return { ...t, tipo: "sobres", sobres, sin_sobre: total - sobres.reduce((a, x) => a + x.gasto, 0) };
}

/** El registro del plan: si por una carrera hubiera dos, siempre el de id menor, para que todos lean el mismo. */
export const planVivo = (datos: Datos) => (datos.plan?.length ? [...datos.plan].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] : undefined);

const medidaDe = (p: PlanGuardado) => (p.pct_1 !== null && p.pct_2 !== null && p.pct_3 !== null ? [p.pct_1, p.pct_2, p.pct_3] : null);

export interface MesDelPlan {
  mes: string;
  sin_ingreso: boolean;
  /** Lo que ingresó ese mes; sin ingreso anotado no hay metas ni porcentajes. */
  base: number;
  renglones: { clave: string; nombre: string; porcentaje: number; meta: number | null; llevas: number; cumple: boolean | null }[];
  por_clasificar: { llevas: number } | null;
  /** Todas las partes cumplidas; null sin ingreso, o si falta clasificar para saberlo. */
  cumple: boolean | null;
}

/** Un mes visto con las reglas del plan de hoy: el mes en curso, con la misma cuenta que la tarjeta; uno pasado, hasta su último día. */
export function mesDelPlan(datos: Datos, mes: string, hoy: string, tipo: PlanPorPorcentajes["tipo"], medida?: readonly number[] | null): MesDelPlan {
  const enCurso = mes === mesDe(hoy);
  // en un mes pasado ya nada está por llegar: un ingreso recurrente que se quedó atrás no cuenta como si hubiera caído
  const l = planPorPorcentajes(enCurso ? datos : { ...datos, ingresos_recurrentes: [] }, enCurso ? hoy : finDeMes(`${mes}-01`), tipo, medida);
  const renglones = l.renglones.map(({ clave, nombre, porcentaje, meta, llevas, cumple }) => ({ clave, nombre, porcentaje, meta, llevas, cumple }));
  return { mes, sin_ingreso: l.sin_ingreso, base: l.ingreso.base, renglones, por_clasificar: l.por_clasificar ? { llevas: l.por_clasificar.llevas } : null, cumple: l.sin_ingreso ? null : renglones.some((r) => r.cumple === false) ? false : renglones.some((r) => r.cumple === null) ? null : true };
}

/** Hasta 6 meses antes del actual, del más reciente al más antiguo, sin pasar del primer movimiento. Solo planes por porcentajes. */
export function mesesAnterioresDelPlan(datos: Datos, hoy: string): { aplica: boolean; tipo: TipoDePlan | null; meses: MesDelPlan[] } {
  const p = planVivo(datos)?.d;
  const tipo = p?.gasto as TipoDePlan | null | undefined;
  if (!p || !tipo || !(TIPOS_POR_PORCENTAJES as readonly string[]).includes(tipo)) return { aplica: false, tipo: tipo ?? null, meses: [] };
  const primero = datos.movimientos.map((m) => mesDe(m.d.fecha)).sort()[0];
  const meses: MesDelPlan[] = [];
  for (let k = 1; k <= 6; k++) {
    const mes = mesDe(mesesDespues(`${mesDe(hoy)}-01`, -k));
    if (!primero || mes < primero) break;
    meses.push(mesDelPlan(datos, mes, hoy, tipo as PlanPorPorcentajes["tipo"], medidaDe(p)));
  }
  return { aplica: true, tipo, meses };
}

/** Lo que la tarjeta de plan necesita: el plan elegido, o nada. */
export function lecturaDePlan(datos: Datos, hoy: string): LecturaDePlan {
  const disponible = Boolean(datos.colecciones?.plan);
  const vivo = planVivo(datos);
  const version = vivo?.version ?? null;
  const p: PlanGuardado | undefined = vivo?.d;
  const e = p?.estrategia_deudas;
  const elegidaE: Estrategia | null = e === "bola_de_nieve" || e === "avalancha" ? e : null;
  const estrategia = { elegida: elegidaE, pago_extra: p?.pago_extra ?? null, lectura: elegidaE ? estrategiaDeDeudas(datos, hoy, elegidaE, p?.pago_extra ?? 0) : null };
  const gasto = p?.gasto as TipoDePlan | null | undefined;
  if (!p || !gasto || !["50_30_20", "70_20_10", "80_20", "a_tu_medida", "paga_primero", "base_cero", "sobres"].includes(gasto)) return { disponible, version, elegido: null, lectura: null, estrategia };
  const medida = medidaDe(p);
  // el ahorro previsto de base cero vive en el monto fijo del plan (es el mismo dato: lo que se aparta cada mes)
  const elegido = { gasto, porcentajes: gasto === "a_tu_medida" ? medida : null, ahorro_previsto: gasto === "base_cero" ? (p.apartar_monto ?? 0) : null };
  if (gasto === "paga_primero") return { disponible, version, elegido, estrategia, lectura: planPagaPrimero(datos, hoy, { porcentaje: p.apartar_pct, monto: p.apartar_monto }) };
  if (gasto === "base_cero") return { disponible, version, elegido, estrategia, lectura: planBaseCero(datos, hoy, p.apartar_monto ?? 0) };
  if (gasto === "sobres") return { disponible, version, elegido, estrategia, lectura: planSobres(datos, hoy) };
  return { disponible, version, elegido, estrategia, lectura: planPorPorcentajes(datos, hoy, gasto, medida) };
}
