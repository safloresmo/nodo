// Cálculos puros de lo que mira hacia adelante: amortización de deudas, ingresos esperados, valor de inversiones
// y proyección de saldos. Sin base ni reloj: `hoy` llega como argumento. Todo en centavos enteros.
import { DomainError, redondeoMitad } from "@nodo/core";
import { type Frecuencia, type Mov, cargoVigente, cobraEn, mesDe, mesesDespues, pagoProximo, proximoPago, siguienteFecha, sumarDias } from "./calculos.ts";

const LIQUIDAS = ["efectivo", "corriente", "ahorro"];
const DEUDAS = ["credito", "prestamo"];

const primerDia = (mes: string) => `${mes}-01`;
const ultimoDia = (mes: string) => sumarDias(mesesDespues(primerDia(mes), 1), -1);
/** Los meses AAAA-MM desde `desde`, `n` de ellos. */
export const mesesDesde = (desde: string, n: number): string[] => Array.from({ length: n }, (_, k) => mesDe(mesesDespues(primerDia(desde), k)));

// ---------------------------------------------------------------- deudas

export interface FilaAmortizacion {
  numero: number;
  fecha: string;
  pago: number;
  interes: number;
  capital: number;
  saldo: number;
}
export interface Amortizacion {
  filas: FilaAmortizacion[];
  /** Fecha del último pago; null si con ese pago nunca se liquida. */
  liquidacion: string | null;
  intereses: number;
  total: number;
  /** El pago no cubre ni el interés del mes, o pasaría de 50 años. */
  sin_fin: boolean;
}

const TOPE_DE_PAGOS = 600;

/**
 * La tabla de pagos mensuales iguales hasta liquidar `deuda`. El interés de cada mes es el saldo por la tasa anual
 * entre 12, redondeado al centavo; el último pago es lo que falta. Estimado: el banco puede contar los días de otro modo.
 */
export function amortizar(deuda: number, tasaAnual: number | null, pago: number, primera: string, dia?: number | null): Amortizacion {
  const filas: FilaAmortizacion[] = [];
  let saldo = deuda;
  let intereses = 0;
  let total = 0;
  while (saldo > 0) {
    const interes = tasaAnual ? redondeoMitad((saldo * tasaAnual) / 1200) : 0;
    if (pago <= interes || filas.length >= TOPE_DE_PAGOS) return { filas: pago <= interes ? [] : filas, liquidacion: null, intereses, total, sin_fin: true };
    const debe = saldo + interes;
    const paga = Math.min(pago, debe);
    saldo = debe - paga;
    intereses += interes;
    total += paga;
    filas.push({ numero: filas.length + 1, fecha: mesesDespues(primera, filas.length, dia ?? undefined), pago: paga, interes, capital: paga - interes, saldo });
  }
  return { filas, liquidacion: filas.at(-1)?.fecha ?? null, intereses, total, sin_fin: false };
}

/** El día del mes en que cae cada pago: el de pago de la deuda o, sin él, el de hoy (así un mes corto no corre los siguientes). */
export const diaDePago = (diaPago: number | null | undefined, hoy: string): number => diaPago ?? Number(hoy.slice(8));

/** Lo que genera interés: en una tarjeta, lo debido sin las cuotas de compras a meses por venir, que no lo generan. */
export const saldoConInteres = (clase: string, debe: number, cuotasPorVenir: number): number => (clase === "credito" ? Math.max(0, debe - cuotasPorVenir) : debe);

/** La fecha del primer pago de una deuda: su día de pago que sigue a hoy, o dentro de un mes si no lo tiene. */
export const primerPago = (diaPago: number | null | undefined, hoy: string): string => (diaPago ? proximoPago(diaPago, hoy) : mesesDespues(hoy, 1));

// ---------------------------------------------------------------- ocurrencias e ingresos

/** Las fechas de un cargo o ingreso que se repite, desde su siguiente fecha hasta `hasta` (incluida). */
export function ocurrencias(siguiente: string, frecuencia: Frecuencia, dia: number | null | undefined, hasta: string, max = 500): string[] {
  const fijo = dia ?? Number(siguiente.slice(8));
  const fechas: string[] = [];
  for (let f = siguiente; f <= hasta && fechas.length < max; f = siguienteFecha(f, frecuencia, fijo)) fechas.push(f);
  return fechas;
}

export interface IngresoPlan {
  nombre: string;
  monto: number | null;
  moneda: string | null;
  frecuencia: Frecuencia | null;
  dia: number | null;
  siguiente_fecha: string;
  estado: string | null;
}
export interface PeriodoDeIngreso {
  mes: string;
  moneda: string;
  /** Lo que se esperaba de los depósitos ya registrados. */
  esperado: number;
  real: number;
  /** real − esperado de lo registrado. */
  diferencia: number;
  /** Lo que falta por registrar del mes, según las fechas que tocan. */
  pendiente: number;
}

/** Por mes y moneda: lo registrado contra lo que se esperaba, y lo que aún falta por llegar. */
export function ingresosPorMes(ingresos: IngresoPlan[], depositos: { fuente: string | null; fecha: string; importe: number; esperado: number | null; moneda: string }[], meses: string[]): PeriodoDeIngreso[] {
  const filas = new Map<string, PeriodoDeIngreso>();
  const fila = (mes: string, moneda: string) => {
    const k = `${mes}|${moneda}`;
    if (!filas.has(k)) filas.set(k, { mes, moneda, esperado: 0, real: 0, diferencia: 0, pendiente: 0 });
    return filas.get(k)!;
  };
  for (const d of depositos) {
    if (!d.fuente || !meses.includes(mesDe(d.fecha))) continue;
    const f = fila(mesDe(d.fecha), d.moneda);
    f.real += d.importe;
    f.esperado += d.esperado ?? d.importe;
  }
  const hasta = ultimoDia(meses.at(-1)!);
  for (const i of ingresos) {
    if ((i.estado ?? "activo") !== "activo" || !i.monto || !i.frecuencia) continue;
    for (const fecha of ocurrencias(i.siguiente_fecha, i.frecuencia, i.dia, hasta)) if (meses.includes(mesDe(fecha))) fila(mesDe(fecha), i.moneda ?? "MXN").pendiente += i.monto;
  }
  for (const f of filas.values()) f.diferencia = f.real - f.esperado;
  return [...filas.values()].sort((a, b) => (a.mes < b.mes ? -1 : a.mes > b.mes ? 1 : a.moneda < b.moneda ? -1 : 1));
}

// ---------------------------------------------------------------- inversiones

export interface Posicion {
  /** Lo que se ha puesto, neto de retiros: el saldo de la cuenta. */
  aportado: number;
  aportes: number;
  retiros: number;
  n_aportes: number;
  valor: number | null;
  valor_al: string | null;
  rendimiento: number | null;
  /** En por ciento con dos decimales (10.91 es 10.91 %). */
  rendimiento_pct: number | null;
  /** Sin valor, o con uno de hace más de 60 días. */
  desactualizado: boolean;
}

/** El valor capturado más reciente contra lo aportado (con lo que terceros aportaron a una cuenta de retiro). Sin servicios externos: el valor lo escribe la persona. */
export function posicion(movs: { importe: number }[], valores: { fecha: string; valor: number }[], hoy: string, deTerceros = 0): Posicion {
  const aportes = movs.filter((m) => m.importe > 0).reduce((a, m) => a + m.importe, 0) + deTerceros;
  const retiros = movs.filter((m) => m.importe < 0).reduce((a, m) => a - m.importe, 0);
  const aportado = aportes - retiros;
  const ultimo = valores.reduce<{ fecha: string; valor: number } | null>((a, v) => (a === null || v.fecha >= a.fecha ? v : a), null);
  const rendimiento = ultimo ? ultimo.valor - aportado : null;
  return {
    aportado,
    aportes,
    retiros,
    n_aportes: movs.filter((m) => m.importe > 0).length,
    valor: ultimo?.valor ?? null,
    valor_al: ultimo?.fecha ?? null,
    rendimiento,
    rendimiento_pct: rendimiento !== null && aportado > 0 ? redondeoMitad((rendimiento * 10000) / aportado) / 100 : null,
    desactualizado: !ultimo || sumarDias(ultimo.fecha, 60) < hoy,
  };
}

// ---------------------------------------------------------------- proyección

export interface EntradaProyeccion {
  hoy: string;
  meses: number;
  cuentas: { id: string; nombre: string; clase: string; moneda: string; saldo: number; dia_corte: number | null; dia_pago: number | null; tasa: number | null; pago_minimo: number | null; paga_con: string | null }[];
  movimientos: Pick<Mov, "cuenta" | "fecha" | "importe" | "clase">[];
  cuotas: { cuenta: string; fecha: string; monto: number; concepto: string }[];
  recurrentes: { nombre: string; monto: number | null; moneda: string | null; frecuencia: Frecuencia | null; dia: number | null; siguiente_fecha: string; cuenta: string | null; estado: string | null; termina?: string | null }[];
  ingresos: (IngresoPlan & { cuenta: string | null })[];
  metas: { nombre: string; objetivo: number | null; moneda: string; limite: string | null; guardado: number }[];
  /** Lo que falta por poner de las tandas en que participas, en pesos: cada pago, con su día y la cuenta de la que sueles ponerlo. */
  tandas?: { nombre: string; fecha: string; monto: number; cuenta: string | null; cuenta_tanda?: string }[];
}
export interface EventoProyectado {
  fecha: string;
  tipo: "ingreso" | "cargo_fijo" | "pago" | "tanda";
  concepto: string;
  /** La cuenta que se mueve (la que paga o la que recibe); null si no se sabe de dónde sale. */
  cuenta: string | null;
  /** Con signo, en la moneda de la cuenta. */
  monto: number;
  moneda: string;
  /** Lo que baja la deuda que se paga (en una tarjeta, todo el pago; en un préstamo, el capital). */
  contra: { cuenta: string; abono: number } | null;
}
export interface Proyeccion {
  desde: string;
  hasta: string;
  meses: string[];
  flujo: Record<string, { mes: string; entradas: number; salidas: number; neto: number; para_metas: number }[]>;
  cuentas: { cuenta: string; nombre: string; clase: string; moneda: string; saldo: number; meses: { mes: string; saldo: number; minimo: number }[] }[];
  eventos: EventoProyectado[];
  alertas: { cuenta: string; nombre: string; mes: string; minimo: number }[];
}

/** Lo que hay que apartar cada mes para llegar a una meta en su fecha límite: el resto de centavos, en el primer mes. */
export function apartadoDeMeta(falta: number, desdeMes: string, limite: string): number[] {
  const n = (Number(limite.slice(0, 4)) - Number(desdeMes.slice(0, 4))) * 12 + Number(limite.slice(5, 7)) - Number(desdeMes.slice(5, 7)) + 1;
  if (n < 1 || falta <= 0) return [];
  const base = Math.floor(falta / n);
  return Array.from({ length: n }, (_, k) => (k === 0 ? falta - base * (n - 1) : base));
}

const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fechaLarga = (iso: string, hoy: string) => `${Number(iso.slice(8))} de ${MESES_LARGOS[Number(iso.slice(5, 7)) - 1]}${iso.slice(0, 4) === hoy.slice(0, 4) ? "" : ` de ${iso.slice(0, 4)}`}`;
const pesosCorto = (centavos: number, moneda: string) => `$${(centavos / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;

/**
 * Lo que habría que apartar al mes para llegar a la meta en su fecha, contando el mes actual: lo que falta entre los meses que quedan, redondeado
 * hacia arriba para no quedarse corto. Es informativo: no mueve dinero ni se resta de nada. Sin objetivo, o sin fecha y sin cumplir, no dice nada.
 */
export function apartadoMensual(m: { objetivo: number | null; limite: string | null; guardado: number; moneda: string }, hoy: string): { aparta_al_mes: number | null; nota: string } | null {
  if (m.objetivo === null) return null;
  const falta = m.objetivo - m.guardado;
  if (falta <= 0) return { aparta_al_mes: null, nota: "Lista" };
  if (!m.limite) return null;
  const meses = apartadoDeMeta(falta, mesDe(hoy), m.limite).length;
  if (meses === 0) return { aparta_al_mes: null, nota: `Venció el ${fechaLarga(m.limite, hoy)} y aún faltan ${pesosCorto(falta, m.moneda)}` };
  const mensual = Math.ceil(falta / meses);
  return { aparta_al_mes: mensual, nota: `Aparta ${pesosCorto(mensual, m.moneda)} al mes para llegar el ${fechaLarga(m.limite, hoy)}` };
}

const HASTA_ATRASADOS = 12;
/** Un ingreso cuenta mientras sea activo o estimado (monto aproximado, pero se va a cobrar); pausado y cancelado no. */
const ingresoVigente = (estado: string | null) => ["activo", "estimado"].includes(estado ?? "activo");
/** Cargos fijos e ingresos recurrentes activos que una proyección calcula. */
export const TOPE_DE_CARGOS = 300;
/** Eventos que una proyección junta (cada cargo da hasta ~105 fechas en 24 meses): más es un error, no un cálculo largo. */
export const TOPE_DE_EVENTOS = 30_000;

/**
 * El flujo de los próximos meses con lo que ya se sabe: pagos de tarjetas (lo exigible en el próximo pago y sus cuotas por venir) y préstamos, cargos
 * fijos, ingresos recurrentes confirmados y lo que piden las metas, y el saldo de cada cuenta al final de cada mes.
 * No predice compras nuevas. Un cargo fijo en una tarjeta se resta de la cuenta que la paga el día del cargo.
 */
export function proyectar(e: EntradaProyeccion): Proyeccion {
  const activos = e.recurrentes.filter(cargoVigente).length + e.ingresos.filter((i) => ingresoVigente(i.estado)).length;
  if (activos > TOPE_DE_CARGOS) throw new DomainError("invalido", `la proyección admite ${TOPE_DE_CARGOS} cargos fijos e ingresos recurrentes activos y hay ${activos}: pausa o cancela los que ya no uses`);
  const meses = mesesDesde(mesDe(e.hoy), e.meses);
  const hasta = ultimoDia(meses.at(-1)!);
  const porId = new Map(e.cuentas.map((c) => [c.id, c]));
  const eventos: EventoProyectado[] = [];

  // la cuenta que paga solo cuenta si es de la misma moneda: restar dólares de una cuenta en pesos no tiene sentido
  const quienPaga = (idPagadora: string | null | undefined, moneda: string) => {
    const paga = idPagadora ? porId.get(idPagadora) : undefined;
    return paga && paga.moneda === moneda ? paga : undefined;
  };
  type PagoPendiente = { fecha: string; monto: number; concepto: string; abono: number };
  // lo que se pague no pasa de lo que se debe: un pago adelantado o una deuda ya saldada no deja la tarjeta a favor ni vacía la cuenta
  const registrarPagos = (deuda: (typeof e.cuentas)[number], lista: PagoPendiente[]) => {
    let resto = Math.max(0, -deuda.saldo);
    const paga = quienPaga(deuda.paga_con, deuda.moneda);
    for (const p of lista.sort((x, y) => (x.fecha < y.fecha ? -1 : x.fecha > y.fecha ? 1 : 0))) {
      const abono = Math.min(p.abono, resto);
      if (abono <= 0) continue;
      resto -= abono;
      const monto = p.monto - (p.abono - abono);
      eventos.push({ fecha: p.fecha, tipo: "pago", concepto: p.concepto, cuenta: paga?.id ?? null, monto: -monto, moneda: deuda.moneda, contra: { cuenta: deuda.id, abono } });
    }
  };
  // las cuotas por vencer de una cuenta, por fecha (sin el tope del horizonte: lo que cae después también se reserva)
  const cuotasPorFecha = (cuenta: string, salvo?: string) => {
    const por = new Map<string, number>();
    for (const q of e.cuotas) if (q.cuenta === cuenta && q.fecha >= e.hoy && q.fecha !== salvo) por.set(q.fecha, (por.get(q.fecha) ?? 0) + q.monto);
    return por;
  };

  for (const c of e.cuentas.filter((x) => DEUDAS.includes(x.clase))) {
    const pagos: PagoPendiente[] = [];
    const pagoDe = (fecha: string, monto: number, concepto: string, abono = monto) => void pagos.push({ fecha, monto, concepto, abono });
    let salvo: string | undefined;
    let aplazado: { fecha: string; monto: number } | undefined;
    if (c.clase === "credito" && c.dia_corte && c.dia_pago) {
      // la misma cifra que «deudas»: lo cargado tras el corte va al estado que sigue
      const { fecha: proximo, monto, despues_del_corte } = pagoProximo({ dia_corte: c.dia_corte, dia_pago: c.dia_pago }, e.movimientos.filter((m) => m.cuenta === c.id), e.cuotas.filter((q) => q.cuenta === c.id), c.saldo, e.hoy);
      salvo = proximo;
      if (proximo <= hasta && monto > 0) pagoDe(proximo, monto, `Pago de ${c.nombre}`);
      if (despues_del_corte > 0) aplazado = { fecha: mesesDespues(proximo, 1, c.dia_pago), monto: despues_del_corte };
    }
    const porVencer = cuotasPorFecha(c.id, salvo);
    if (aplazado) porVencer.set(aplazado.fecha, (porVencer.get(aplazado.fecha) ?? 0) + aplazado.monto);
    for (const [fecha, monto] of porVencer) if (fecha <= hasta) pagoDe(fecha, monto, `Pago de ${c.nombre}`);
    // un préstamo sin cuotas apartadas se proyecta con su pago mensual; con cuotas, mandan las cuotas
    const tieneCuotas = e.cuotas.some((q) => q.cuenta === c.id && q.fecha >= e.hoy);
    if (c.clase === "prestamo" && !tieneCuotas && c.pago_minimo && c.saldo < 0) {
      const tabla = amortizar(-c.saldo, c.tasa, c.pago_minimo, primerPago(c.dia_pago, e.hoy), diaDePago(c.dia_pago, e.hoy));
      for (const f of tabla.filas) if (f.fecha <= hasta) pagoDe(f.fecha, f.pago, `Pago de ${c.nombre}`, f.capital);
    }
    registrarPagos(c, pagos);
  }

  const repetidos = (plan: { siguiente_fecha: string; frecuencia: Frecuencia | null; dia: number | null; termina?: string | null }) => {
    let atrasados = 0;
    return plan.frecuencia
      ? ocurrencias(plan.siguiente_fecha, plan.frecuencia, plan.dia, hasta).filter((f) => cobraEn(plan.termina, f)).flatMap((f) => (f >= e.hoy ? [f] : ++atrasados <= HASTA_ATRASADOS ? [e.hoy] : []))
      : [];
  };
  for (const r of e.recurrentes) {
    const cuenta = r.cuenta ? porId.get(r.cuenta) : undefined;
    if (!cargoVigente(r) || !r.monto || !cuenta || (r.moneda && r.moneda !== cuenta.moneda)) continue;
    const paga = cuenta.clase === "credito" ? quienPaga(cuenta.paga_con, cuenta.moneda) : cuenta;
    for (const fecha of repetidos(r)) eventos.push({ fecha, tipo: "cargo_fijo", concepto: r.nombre, cuenta: paga?.id ?? null, monto: -r.monto, moneda: cuenta.moneda, contra: null });
  }
  // un ingreso sin cuenta suma en el flujo de su mes, pero no sube el saldo de ninguna
  for (const i of e.ingresos) {
    const cuenta = i.cuenta ? porId.get(i.cuenta) : undefined;
    if (!ingresoVigente(i.estado) || !i.monto || (i.cuenta && !cuenta) || (cuenta && i.moneda && i.moneda !== cuenta.moneda)) continue;
    const moneda = cuenta?.moneda ?? i.moneda ?? "MXN";
    for (const fecha of repetidos(i)) eventos.push({ fecha, tipo: "ingreso", concepto: i.nombre, cuenta: cuenta?.id ?? null, monto: i.monto, moneda, contra: null });
  }
  // lo que falta por poner de una tanda sale de la cuenta que se eligió, como un cargo fijo; lo que se cobra al final no se proyecta (ver «proximosMovimientos»)
  for (const t of e.tandas ?? []) {
    const cuenta = t.cuenta ? porId.get(t.cuenta) : undefined;
    if (t.fecha <= hasta) eventos.push({ fecha: t.fecha, tipo: "tanda", concepto: `Tanda ${t.nombre}`, cuenta: cuenta && cuenta.moneda === "MXN" ? cuenta.id : null, monto: -t.monto, moneda: "MXN", contra: t.cuenta_tanda && porId.has(t.cuenta_tanda) ? { cuenta: t.cuenta_tanda, abono: t.monto } : null });
  }
  if (eventos.length > TOPE_DE_EVENTOS) throw new DomainError("invalido", `la proyección junta ${eventos.length} eventos y el tope es ${TOPE_DE_EVENTOS}: pausa cargos fijos o pide menos meses`);
  eventos.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : Math.sign(b.monto) - Math.sign(a.monto) || (a.concepto < b.concepto ? -1 : a.concepto > b.concepto ? 1 : 0)));

  // saldo al final de cada mes y el más bajo que tocó dentro de él; una sola pasada por los eventos, ya en orden de fecha
  const corriente = new Map(e.cuentas.map((c) => [c.id, c.saldo]));
  const porMes = new Map(e.cuentas.map((c) => [c.id, [] as { mes: string; saldo: number; minimo: number }[]]));
  let siguiente = 0;
  for (const mes of meses) {
    const minimo = new Map(corriente);
    const mover = (cuenta: string, delta: number) => {
      const nuevo = (corriente.get(cuenta) ?? 0) + delta;
      corriente.set(cuenta, nuevo);
      minimo.set(cuenta, Math.min(minimo.get(cuenta) ?? nuevo, nuevo));
    };
    for (; siguiente < eventos.length && mesDe(eventos[siguiente]!.fecha) <= mes; siguiente++) {
      const ev = eventos[siguiente]!;
      if (ev.cuenta && corriente.has(ev.cuenta)) mover(ev.cuenta, ev.monto);
      if (ev.contra && corriente.has(ev.contra.cuenta)) mover(ev.contra.cuenta, ev.contra.abono);
    }
    for (const [id, lista] of porMes) lista.push({ mes, saldo: corriente.get(id)!, minimo: minimo.get(id)! });
  }
  const cuentas = e.cuentas.map((c) => ({ cuenta: c.id, nombre: c.nombre, clase: c.clase, moneda: c.moneda, saldo: c.saldo, meses: porMes.get(c.id)! }));

  const flujo: Proyeccion["flujo"] = {};
  const monedasSinCuenta = e.ingresos.filter((i) => !i.cuenta).map((i) => i.moneda ?? "MXN");
  for (const moneda of new Set([...e.cuentas.map((c) => c.moneda), ...e.metas.map((m) => m.moneda), ...monedasSinCuenta])) flujo[moneda] = meses.map((mes) => ({ mes, entradas: 0, salidas: 0, neto: 0, para_metas: 0 }));
  for (const ev of eventos) {
    const f = flujo[ev.moneda]?.find((x) => x.mes === mesDe(ev.fecha));
    if (!f) continue;
    if (ev.monto > 0) f.entradas += ev.monto;
    else f.salidas -= ev.monto;
    f.neto += ev.monto;
  }
  for (const m of e.metas) {
    if (!m.objetivo || !m.limite) continue;
    apartadoDeMeta(m.objetivo - m.guardado, meses[0]!, m.limite).forEach((monto, k) => {
      const f = flujo[m.moneda]?.[k];
      if (f) f.para_metas += monto;
    });
  }

  const alertas = cuentas
    .filter((c) => LIQUIDAS.includes(c.clase))
    .flatMap((c) => {
      const mal = c.meses.find((m) => m.minimo < 0);
      return mal ? [{ cuenta: c.cuenta, nombre: c.nombre, mes: mal.mes, minimo: mal.minimo }] : [];
    });

  return { desde: e.hoy, hasta, meses, flujo, cuentas, eventos, alertas };
}
