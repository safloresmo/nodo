import { DomainError } from "@nodo/core";
import { cargoVigente, cobraEn, diasEntre, mesesDespues, saldos, sumarDias } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import { lecturaDePlan, type TipoDePlan } from "./plan-de-gasto.ts";
import { ocurrencias, proyectar } from "./planeacion.ts";
import { entradaDeProyeccion } from "./series.ts";
import { dineroAjeno } from "./tandas-datos.ts";

// «Puedes gastar»: el efectivo y las cuentas de diario en pesos (el ahorro se dice aparte, no se invita a gastarlo) menos lo que ya está comprometido hasta el próximo ingreso
// y menos el siguiente pago de cada tarjeta: eso ya se gastó, aunque se pague unos días después. Además dice cuánto conviene gastar para cumplir el plan y ahorrar.
// Solo lectura y puro: los vencimientos salen de la misma proyección que alimenta «Vence» y los saldos previstos,
// así que una compra a meses ya dentro del pago de su tarjeta no se cuenta otra vez.

export const DISPONIBLES = ["efectivo", "corriente"];
export const BASE = "MXN";

/** Hay cuentas en otra moneda que no se cuentan. */
export const hayOtrasMonedas = (datos: Datos) => datos.cuentas.some((c) => c.d.moneda !== BASE && ([...DISPONIBLES, "ahorro"].includes(c.d.clase) || ["credito", "prestamo"].includes(c.d.clase)));

export interface RenglonRestado {
  /** `tarjeta`: el siguiente pago de una tarjeta, que cae después del próximo ingreso. */
  tipo: "cargo_fijo" | "pago" | "tarjeta" | "meta" | "tanda";
  concepto: string;
  /** Null en lo apartado para una meta: no tiene fecha. */
  fecha: string | null;
  /** En positivo: lo que se resta. */
  monto: number;
}

export interface PuedesGastar {
  /** Hasta cuándo se mira: el día del próximo ingreso conocido o, sin él, el último día del mes. */
  hasta: string;
  /** El ingreso que marca el límite; null si no se conoce ninguno y se calculó hasta fin de mes. */
  proximo_ingreso: { concepto: string; fecha: string } | null;
  /** Los días para repartir: hasta la víspera del ingreso, o hasta el fin de mes contando hoy. */
  dias: number;
  disponible: number;
  /** Lo que hay en cuentas de ahorro en pesos: no entra en «puedes». */
  ahorro: number;
  restas: RenglonRestado[];
  /** Disponible menos las restas; negativo solo si no alcanza para lo que vence antes del límite. */
  puedes: number;
  /** Lo que falta para cubrir lo comprometido (cero si alcanza). */
  faltarian: number;
  /** Lo que falta juntar para los pagos de tarjeta que caen después del próximo ingreso (cero si ya está). */
  por_juntar: number;
  /** Lo que puedes gastar al día; null si no queda nada. */
  por_dia: number | null;
  /** Hay cuentas en otra moneda y no se cuentan. */
  sin_contar_otras_monedas: boolean;
  /** El pago de tarjeta o deuda más cercano después de `hasta`, si cae en los próximos 30 días. */
  proximo_pago: { fecha: string; monto: number; conceptos: string[] } | null;
  /** Cuánto conviene gastar para cumplir el plan; null sin plan o si al plan le falta ingreso o topes. */
  conviene: Conviene | null;
}

export interface Conviene {
  plan: TipoDePlan;
  /** El menor entre el próximo ingreso y el fin de mes. */
  hasta: string;
  /** Días que cubre `monto`: hasta la víspera del ingreso, o hasta fin de mes contando hoy. */
  dias: number;
  /** De hoy a fin de mes, contando hoy. */
  dias_mes: number;
  /** Ingreso del mes del plan. En «págate primero», solo lo ya recibido. */
  base: number;
  /** Lo que el plan reserva para ahorro y deudas. */
  apartar: number;
  /** Lo ya gastado este mes. */
  gasto: number;
  /** Cargos fijos que faltan este mes, atrasados incluidos. Los pagos de tarjeta no entran. */
  cargos: number;
  /** Base menos apartar, gasto y cargos. En base cero y sobres manda el tope. Puede ser negativo. */
  queda: number;
  /** Lo que conviene gastar hasta `hasta`. Nunca negativo, y no pasa de lo que hay libre. */
  monto: number;
  /** `monto` repartido en `dias`, hacia abajo. */
  por_dia: number;
  /** El efectivo libre alcanzó para menos de lo que el plan permite. */
  limitado: boolean;
  ahorro: { meta: number; llevas: number; falta: number };
}

/** Un pago de tarjeta a más de un mes sale de los ingresos que faltan por llegar: no se aparta todavía. */
const DIAS_DE_TARJETA = 31;

const finDeMes = (f: string) => sumarDias(mesesDespues(`${f.slice(0, 7)}-01`, 1), -1);

/** null si la proyección no se puede calcular (demasiados cargos fijos): el resumen sigue sin esta cifra. */
export function puedesGastar(datos: Datos, hoy: string): PuedesGastar | null {
  let p;
  try {
    p = proyectar(entradaDeProyeccion(datos, hoy, 3));
  } catch (e) {
    if (e instanceof DomainError) return null;
    throw e;
  }
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const enPesos = datos.cuentas.filter((c) => c.d.moneda === BASE && DISPONIBLES.includes(c.d.clase));
  const suma = (cuentas: typeof enPesos) => cuentas.reduce((a, c) => a + (saldo.get(c.id) ?? 0), 0);
  const disponible = suma(enPesos);
  const ahorro = suma(datos.cuentas.filter((c) => c.d.moneda === BASE && c.d.clase === "ahorro"));

  // un ingreso de hoy o atrasado ya se cuenta como llegado: el límite es el siguiente
  const ingreso = p.eventos.find((e) => e.tipo === "ingreso" && e.moneda === BASE && e.monto > 0 && e.fecha > hoy);
  const hasta = ingreso?.fecha ?? finDeMes(hoy);
  // lo que vence el mismo día del ingreso se resta: sale antes de poder usar ese ingreso
  const restas: RenglonRestado[] = p.eventos
    .filter((e) => e.tipo !== "ingreso" && e.moneda === BASE && e.monto < 0 && e.fecha <= hasta)
    .map((e) => ({ tipo: e.tipo === "pago" ? "pago" : "cargo_fijo", concepto: e.concepto, fecha: e.fecha, monto: -e.monto }));

  // lo apartado para una meta ya está dentro de una cuenta; solo se resta si esa cuenta es de las disponibles.
  // Una meta cumplida también: el dinero sigue apartado hasta que se gasta y la meta se archiva
  const guardado = new Map<string, number>();
  for (const a of datos.aportes) guardado.set(a.d.meta, (guardado.get(a.d.meta) ?? 0) + a.d.monto);
  const delDisponible = new Set(enPesos.map((c) => c.id));
  for (const m of datos.metas) {
    const g = guardado.get(m.id) ?? 0;
    if (m.d.moneda === BASE && m.d.cuenta && delDisponible.has(m.d.cuenta) && g > 0) restas.push({ tipo: "meta", concepto: m.d.nombre, fecha: null, monto: g });
  }

  // lo que guardas de otros en una tanda que organizas está en tu cuenta pero no es tuyo
  const deOtros = dineroAjeno(datos);
  if (deOtros > 0) restas.push({ tipo: "tanda", concepto: "Dinero de una tanda que guardas", fecha: null, monto: deOtros });

  const antesDeTarjetas = disponible - restas.reduce((a, r) => a + r.monto, 0);
  // el siguiente pago de cada tarjeta, si no estaba ya arriba
  const tarjetas = new Set(datos.cuentas.filter((c) => c.d.clase === "credito").map((c) => c.id));
  let porPagar = 0;
  for (const e of p.eventos) {
    if (e.tipo !== "pago" || e.moneda !== BASE || !e.contra || !tarjetas.delete(e.contra.cuenta)) continue;
    if (e.fecha <= hasta || e.fecha > sumarDias(hoy, DIAS_DE_TARJETA)) continue;
    restas.push({ tipo: "tarjeta", concepto: e.concepto, fecha: e.fecha, monto: -e.monto });
    porPagar -= e.monto;
  }
  // para esos pagos todavía llegan ingresos: si hoy no alcanza, no queda nada para gastar, pero aún no es un faltante
  const puedes = antesDeTarjetas < 0 ? antesDeTarjetas : Math.max(0, antesDeTarjetas - porPagar);
  const dias = Math.max(1, ingreso ? diasEntre(hoy, hasta) : diasEntre(hoy, hasta) + 1);
  return {
    hasta,
    proximo_ingreso: ingreso ? { concepto: ingreso.concepto, fecha: ingreso.fecha } : null,
    dias,
    disponible,
    ahorro,
    restas,
    puedes,
    faltarian: Math.max(0, -puedes),
    por_juntar: Math.max(0, porPagar - Math.max(0, antesDeTarjetas)),
    por_dia: puedes > 0 ? Math.floor(puedes / dias) : null,
    sin_contar_otras_monedas: hayOtrasMonedas(datos),
    proximo_pago: pagoQueSigue(p.eventos, hasta, hoy),
    conviene: armarConviene(datos, hoy, ingreso?.fecha ?? null, puedes),
  };
}

/** Cargos fijos en pesos con fecha hasta fin de mes. Uno atrasado cuenta; el pago de la tarjeta no, porque esa compra ya fue gasto. */
function cargosDelMes(datos: Datos, hoy: string): number {
  const fin = finDeMes(hoy);
  let total = 0;
  for (const r of datos.recurrentes) {
    const d = r.d;
    if (!cargoVigente(d) || !d.monto || !d.frecuencia || (d.moneda ?? BASE) !== BASE) continue;
    total += ocurrencias(d.siguiente_fecha, d.frecuencia, d.dia, fin).filter((f) => cobraEn(d.termina, f)).length * d.monto;
  }
  return total;
}

function pagoQueSigue(eventos: { tipo: string; moneda: string; monto: number; fecha: string; concepto: string }[], hasta: string, hoy: string): PuedesGastar["proximo_pago"] {
  const limite = sumarDias(hoy, 30);
  const pagos = eventos.filter((e) => e.tipo === "pago" && e.moneda === BASE && e.monto < 0 && e.fecha > hasta && e.fecha <= limite);
  const fecha = pagos.reduce<string | null>((min, e) => (min === null || e.fecha < min ? e.fecha : min), null);
  if (!fecha) return null;
  const delDia = pagos.filter((e) => e.fecha === fecha);
  return { fecha, monto: delDia.reduce((a, e) => a - e.monto, 0), conceptos: delDia.map((e) => e.concepto) };
}

function armarConviene(datos: Datos, hoy: string, ingreso: string | null, puedes: number): Conviene | null {
  const lectura = lecturaDePlan(datos, hoy).lectura;
  if (!lectura) return null;
  const cargos = cargosDelMes(datos, hoy);
  const gasto = lectura.gasto_mes;
  let base: number;
  let apartar: number;
  let queda: number;
  if (lectura.tipo === "paga_primero") {
    if (lectura.ingreso.recibido <= 0) return null;
    base = lectura.ingreso.recibido;
    apartar = lectura.apartar;
    queda = base - apartar - gasto - cargos;
  } else if (lectura.tipo === "base_cero") {
    if (lectura.sin_ingreso || lectura.sin_topes) return null;
    base = lectura.ingreso.base;
    apartar = lectura.ahorro_previsto;
    queda = Math.min(base - apartar, lectura.topes) - gasto - cargos;
  } else if (lectura.tipo === "sobres") {
    if (lectura.sin_ingreso || lectura.sin_topes) return null;
    base = lectura.ingreso.base;
    apartar = Math.max(0, base - lectura.topes);
    queda = lectura.topes - gasto - cargos;
  } else if (lectura.sin_ingreso) return null;
  else {
    base = lectura.ingreso.base;
    apartar = lectura.renglones.filter((r) => r.clave === "ahorro" || r.clave === "deudas").reduce((a, r) => a + (r.meta ?? 0), 0);
    queda = base - apartar - gasto - cargos;
  }
  const fin = finDeMes(hoy);
  const esteMes = ingreso !== null && ingreso.slice(0, 7) === hoy.slice(0, 7);
  const hasta = ingreso !== null && ingreso < fin ? ingreso : fin;
  const diasMes = diasEntre(hoy, fin) + 1;
  const dias = esteMes ? Math.max(1, diasEntre(hoy, ingreso!)) : diasMes;
  const libre = Math.max(0, queda);
  const porPlan = dias === diasMes ? libre : Math.floor(libre / diasMes) * dias;
  const monto = Math.min(porPlan, Math.max(0, puedes));
  const llevas = lectura.ahorro.traspasos + lectura.ahorro.deuda.bajo;
  return {
    plan: lectura.tipo,
    hasta,
    dias,
    dias_mes: diasMes,
    base,
    apartar,
    gasto,
    cargos,
    queda,
    monto,
    por_dia: Math.floor(monto / dias),
    limitado: monto < porPlan,
    ahorro: { meta: apartar, llevas, falta: Math.max(0, apartar - llevas) },
  };
}
