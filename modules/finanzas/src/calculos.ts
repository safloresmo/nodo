// Cálculos puros de Finanzas: sin base, sin red y sin reloj. La fecha de hoy llega como argumento.
// Todo el dinero va en centavos enteros; las fechas, como AAAA-MM-DD. El dinero se redondea con `redondeoMitad` (mitades
// hacia afuera del cero) de @nodo/core, el mismo que usa el motor de fórmulas.
import { redondeoMitad } from "@nodo/core";

export type Clase = "efectivo" | "corriente" | "ahorro" | "inversion" | "retiro" | "credito" | "prestamo";
export type ClaseMovimiento = "gasto" | "ingreso" | "reembolso" | "traspaso" | "pago_tarjeta" | "compra_meses" | "saldo_inicial" | "ajuste";

/** Un renglón de movimiento con lo que los cálculos necesitan. */
export interface Mov {
  cuenta: string;
  fecha: string;
  importe: number;
  moneda: string;
  clase: ClaseMovimiento;
  categoria?: string | null;
  procedencia?: string | null;
}

/** Apoyo familiar o regalo: entra a la cuenta pero no es ingreso propio. Se marca con la procedencia («apoyo familiar», «regalo»…). */
export const esApoyo = (m: { procedencia?: string | null }): boolean => /^(apoyo|regalo|familia)/i.test((m.procedencia ?? "").trim());

const partes = (fecha: string): [number, number, number] => {
  const [y = 0, m = 0, d = 0] = fecha.split("-").map(Number);
  return [y, m, d];
};
const pad = (n: number, largo = 2) => String(n).padStart(largo, "0");
const diasDelMes = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const fecha = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(Math.min(d, diasDelMes(y, m)))}`;

/** El día del mes, recortado al último si el mes es corto. */
export function mesesDespues(base: string, meses: number, dia?: number): string {
  const [y, m, d] = partes(base);
  const total = y * 12 + (m - 1) + meses;
  return fecha(Math.floor(total / 12), (total % 12 + 12) % 12 + 1, dia ?? d);
}

/** Los días de `a` a `b` (negativo si `b` es antes). */
export const diasEntre = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function sumarDias(base: string, dias: number): string {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * La fecha de pago del primer estado de cuenta en que cae una compra: el corte es el primer día de corte
 * desde la compra (una compra el mismo día del corte entra a ese corte) y el pago, el primer día de pago
 * después de él.
 */
export function fechaDePago(compra: string, diaCorte: number, diaPago: number): string {
  const [y, m, d] = partes(compra);
  const corteEsteMes = Math.min(diaCorte, diasDelMes(y, m));
  const corte = d <= corteEsteMes ? fecha(y, m, diaCorte) : mesesDespues(compra, 1, diaCorte);
  const [cy, cm, cd] = partes(corte);
  const pagoEseMes = fecha(cy, cm, diaPago);
  return partes(pagoEseMes)[2] > cd ? pagoEseMes : mesesDespues(corte, 1, diaPago);
}

/**
 * Las fechas de las cuotas: la primera y una cada mes, siempre contadas desde la primera. Con `dia` (el día de pago de la
 * tarjeta) cada cuota cae en ese día, recortado al último del mes: si la primera cayó el 28 de febrero, la siguiente es el 31 de marzo.
 */
export const fechasDeCuotas = (primera: string, cuotas: number, dia?: number | null): string[] => Array.from({ length: cuotas }, (_, k) => mesesDespues(primera, k, dia ?? undefined));

/**
 * El día que hay que guardar en un recurrente mensual o anual cuyo día se perdería al recortarse (el 29, 30 o 31 en un mes corto):
 * sin él, el 31 de enero pasaría al 28 de febrero y se quedaría en el 28 para siempre. null si no hace falta.
 */
export const diaPorFijar = (actual: string, dia: number | null | undefined, frecuencia: string): number | null => {
  const d = Number(actual.slice(8));
  return dia == null && d > 28 && (frecuencia === "mensual" || frecuencia === "anual") ? d : null;
};

/**
 * El total en partes iguales con el resto de centavos en la primera. Con `mensualidades` (lo que dice el banco)
 * se usan tal cual, y deben sumar el total.
 */
export function repartirCuotas(total: number, cuotas: number, mensualidades?: number[]): number[] {
  if (!Number.isSafeInteger(total) || total <= 0) throw new RangeError("el total debe ser un entero de centavos mayor que cero");
  if (!Number.isInteger(cuotas) || cuotas < 2) throw new RangeError("una compra a meses lleva al menos 2 cuotas");
  if (mensualidades) {
    if (mensualidades.length !== cuotas || mensualidades.some((c) => !Number.isSafeInteger(c) || c <= 0)) throw new RangeError(`las mensualidades deben ser ${cuotas} montos mayores que cero`);
    if (mensualidades.reduce((a, b) => a + b, 0) !== total) throw new RangeError("las mensualidades deben sumar el total de la compra");
    return mensualidades;
  }
  const base = Math.floor(total / cuotas);
  return Array.from({ length: cuotas }, (_, k) => (k === 0 ? total - base * (cuotas - 1) : base));
}

/** Saldo por cuenta: la suma de sus movimientos vivos. */
export function saldos(movs: Pick<Mov, "cuenta" | "importe">[]): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const m of movs) mapa.set(m.cuenta, (mapa.get(m.cuenta) ?? 0) + m.importe);
  return mapa;
}

export const mesDe = (f: string): string => f.slice(0, 7);

/** Las clases que cuentan como gasto (los reembolsos restan); traspasos, pagos de tarjeta y ajustes no. */
export const CLASES_DE_GASTO: readonly ClaseMovimiento[] = ["gasto", "compra_meses", "reembolso"];

/** Lo gastado en el mes hasta `hasta` (hoy) por categoría (null: sin categoría), en positivo. Cuenta gastos y compras a meses; los reembolsos restan. Lo de fecha futura aún no cuenta. */
export function gastoPorCategoria(movs: Mov[], mes: string, moneda: string, hasta: string): Map<string | null, number> {
  const mapa = new Map<string | null, number>();
  for (const m of movs) {
    if (m.moneda !== moneda || mesDe(m.fecha) !== mes || m.fecha > hasta || !CLASES_DE_GASTO.includes(m.clase)) continue;
    mapa.set(m.categoria ?? null, (mapa.get(m.categoria ?? null) ?? 0) - m.importe);
  }
  return mapa;
}

/** Lo que entró en el mes hasta `hasta` (hoy): lo de fecha futura aún no cuenta, como en el gasto. El apoyo familiar y los regalos van aparte (`apoyoDelMes`). */
export const ingresoDelMes = (movs: Mov[], mes: string, moneda: string, hasta: string): number =>
  movs.filter((m) => m.clase === "ingreso" && !esApoyo(m) && m.moneda === moneda && mesDe(m.fecha) === mes && m.fecha <= hasta).reduce((a, m) => a + m.importe, 0);

/** El apoyo familiar y los regalos del mes hasta `hasta`: dinero que entró pero no es ingreso propio. */
export const apoyoDelMes = (movs: Mov[], mes: string, moneda: string, hasta: string): number =>
  movs.filter((m) => m.clase === "ingreso" && esApoyo(m) && m.moneda === moneda && mesDe(m.fecha) === mes && m.fecha <= hasta).reduce((a, m) => a + m.importe, 0);

export interface EstadoDeCuenta {
  fecha_pago: string;
  corte: string;
  desde: string;
  cuotas: number;
  cargos: number;
  pagos: number;
  /** Lo que arrastra de antes del periodo (saldo inicial, estados anteriores sin pagar), neto de pagos previos al corte. */
  anterior: number;
  /** Lo cargado después del corte: no se paga ahora, cae en el estado que sigue. */
  despues_del_corte: number;
  a_pagar: number;
}

/** El corte del estado de cuenta que se paga en `pago`: el último día de corte anterior a esa fecha. */
export function corteDe(diaCorte: number, pago: string): string {
  const [y, m] = partes(pago);
  const delMes = fecha(y, m, diaCorte);
  return delMes < pago ? delMes : mesesDespues(pago, -1, diaCorte);
}

/**
 * Lo exigible en una fecha de pago, la misma cifra que usa la proyección: la deuda de la tarjeta sin las cuotas que vencen
 * después (cada una cae en su fecha) y sin lo cargado tras el corte (va al estado que sigue). Incluye la cuota de ese día, los
 * cargos del periodo, lo que se arrastra de antes (saldo inicial) y descuenta los pagos. Es una estimación: el banco corre la
 * fecha si cae en fin de semana. `saldo` es el de la tarjeta (negativo si se debe) y `hoy` separa las cuotas por venir.
 */
export function estadoDeCuenta(tarjeta: { dia_corte: number; dia_pago: number }, pago: string, movs: Pick<Mov, "fecha" | "importe" | "clase">[], cuotas: { fecha: string; monto: number }[], saldo: number, hoy: string): EstadoDeCuenta {
  const corte = corteDe(tarjeta.dia_corte, pago);
  const anterior = mesesDespues(corte, -1, tarjeta.dia_corte);
  const deCuotas = cuotas.filter((c) => c.fecha === pago).reduce((a, c) => a + c.monto, 0);
  const apartadas = cuotas.filter((c) => c.fecha >= hoy && c.fecha !== pago).reduce((a, c) => a + c.monto, 0);
  const cargos = movs.filter((x) => (x.clase === "gasto" || x.clase === "reembolso") && x.fecha > anterior && x.fecha <= corte).reduce((a, x) => a - x.importe, 0);
  const pagos = movs.filter((x) => x.clase === "pago_tarjeta" && x.importe > 0 && x.fecha > corte && x.fecha <= pago).reduce((a, x) => a + x.importe, 0);
  const libre = Math.max(0, -saldo - apartadas);
  const despues = Math.min(libre, Math.max(0, -movs.filter((x) => (x.clase === "gasto" || x.clase === "reembolso") && x.fecha > corte).reduce((a, x) => a + x.importe, 0)));
  const aPagar = libre - despues;
  return { fecha_pago: pago, corte, desde: sumarDias(anterior, 1), cuotas: deCuotas, cargos, pagos, anterior: aPagar - deCuotas - cargos + pagos, despues_del_corte: despues, a_pagar: aPagar };
}

/** La próxima fecha de pago de la tarjeta desde hoy (hoy cuenta). */
export function proximoPago(dia_pago: number, hoy: string): string {
  const [y, m] = partes(hoy);
  const esteMes = fecha(y, m, dia_pago);
  return esteMes >= hoy ? esteMes : mesesDespues(hoy, 1, dia_pago);
}

/** Lo que se paga en el próximo pago de una tarjeta: la única cifra que usan «deudas» y «proyecciones». */
export function pagoProximo(tarjeta: { dia_corte: number; dia_pago: number }, movs: Pick<Mov, "fecha" | "importe" | "clase">[], cuotas: { fecha: string; monto: number }[], saldo: number, hoy: string): { fecha: string; monto: number; despues_del_corte: number } {
  const fecha = proximoPago(tarjeta.dia_pago, hoy);
  const e = estadoDeCuenta(tarjeta, fecha, movs, cuotas, saldo, hoy);
  return { fecha, monto: e.a_pagar, despues_del_corte: e.despues_del_corte };
}

export type Frecuencia = "semanal" | "quincenal" | "mensual" | "anual";

/** La siguiente fecha de un recurrente. Quincenal es el 15 y el último día del mes; mensual conserva su día. */
export function siguienteFecha(actual: string, frecuencia: Frecuencia, dia?: number | null): string {
  if (frecuencia === "semanal") return sumarDias(actual, 7);
  if (frecuencia === "anual") return mesesDespues(actual, 12, dia ?? undefined);
  if (frecuencia === "mensual") return mesesDespues(actual, 1, dia ?? undefined);
  const [y, m, d] = partes(actual);
  if (d < 15) return fecha(y, m, 15);
  if (d === 15) return fecha(y, m, diasDelMes(y, m));
  return mesesDespues(actual, 1, 15);
}

/** La regla única de «Termina el»: un cobro posterior a `termina` no existe; el del mismo día sí. Sin `termina`, siempre cobra. */
export const cobraEn = (termina: string | null | undefined, fecha: string): boolean => !termina || fecha <= termina;

/** Un cargo fijo que cuenta: activo y con un cobro por delante. Si su siguiente fecha pasó de `termina`, ya terminó (sigue guardado, sin contar ni avisar). */
export const cargoVigente = (r: { estado?: string | null; siguiente_fecha: string; termina?: string | null }): boolean => (r.estado ?? "activo") === "activo" && cobraEn(r.termina, r.siguiente_fecha);

export interface Vence {
  tipo: "cuota" | "recurrente" | "tanda";
  fecha: string;
  concepto: string;
  monto: number | null;
  moneda: string | null;
  registro: string;
  vencido: boolean;
}

/** Lo que vence hasta `hoy + dias`: cuotas desde hoy y recurrentes activos (los atrasados también, marcados). */
export function loQueVence(cuotas: { registro: string; fecha: string; monto: number; moneda: string; concepto: string }[], recurrentes: { registro: string; nombre: string; siguiente_fecha: string; monto: number | null; moneda: string | null; estado: string | null; termina?: string | null }[], hoy: string, dias: number): Vence[] {
  const hasta = sumarDias(hoy, dias);
  const lista: Vence[] = [
    ...cuotas.filter((c) => c.fecha >= hoy && c.fecha <= hasta).map((c): Vence => ({ tipo: "cuota", fecha: c.fecha, concepto: c.concepto, monto: c.monto, moneda: c.moneda, registro: c.registro, vencido: false })),
    ...recurrentes.filter((r) => cargoVigente(r) && r.siguiente_fecha <= hasta).map((r): Vence => ({ tipo: "recurrente", fecha: r.siguiente_fecha, concepto: r.nombre, monto: r.monto, moneda: r.moneda, registro: r.registro, vencido: r.siguiente_fecha < hoy })),
  ];
  return lista.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.concepto < b.concepto ? -1 : 1));
}

/** Pesos por dólar de un tipo de cambio de hace `maxDias` días o menos; undefined si no hay uno tan reciente. */
export function tipoDeCambioVigente(tipos: { fecha: string; pesos: number }[], hoy: string, maxDias = 3): number | undefined {
  const minimo = sumarDias(hoy, -maxDias);
  return tipos.filter((t) => t.fecha >= minimo && t.fecha <= hoy).sort((a, b) => (a.fecha < b.fecha ? 1 : -1))[0]?.pesos;
}

/** Los centavos de dólar a centavos de peso con el tipo de cambio, redondeado al centavo (la única conversión que se hace). */
export const aPesos = (centavosUsd: number, pesosPorDolar: number): number => redondeoMitad(centavosUsd * pesosPorDolar);

export const DE_INVERSION = ["inversion", "retiro"];

/**
 * Lo que vale una cuenta en el patrimonio: una inversión, por su último valor capturado hasta `hasta` (sin valor, por lo aportado,
 * que es su saldo); lo demás, por su saldo, que en tarjetas y préstamos ya viene en contra.
 */
export function valorDeCuenta(clase: string, saldo: number, valores: { fecha: string; valor: number }[], hasta: string): number {
  if (!DE_INVERSION.includes(clase)) return saldo;
  const ultimo = valores.filter((v) => v.fecha <= hasta).reduce<{ fecha: string; valor: number } | null>((a, v) => (a === null || v.fecha >= a.fecha ? v : a), null);
  return ultimo ? ultimo.valor : saldo;
}
