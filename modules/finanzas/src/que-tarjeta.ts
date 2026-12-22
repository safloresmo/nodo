import { redondeoMitad } from "@nodo/core";
import { type Mov, corteDe, diasEntre, estadoDeCuenta, fechaDePago, mesesDespues, proximoPago, saldos } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import { BASE, DISPONIBLES, hayOtrasMonedas, puedesGastar } from "./puedes-gastar.ts";

// «Qué tarjeta usar hoy»: para una compra de hoy, la tarjeta que da más días para pagar sin pasarse del límite ni pisar un pago vencido.
// Solo lectura y puro. Antes de mirar días se mira si conviene usar crédito: con mucha deuda o sin dinero libre para cubrir la compra, no.
// Nunca dice que pagar después sea más barato: solo que da más tiempo. Una tarjeta sin corte, pago o límite no se recomienda a ciegas.

/** La deuda de tarjetas que, junto con lo que entra al mes, hace que no convenga más crédito: este porcentaje del ingreso mensual o más. */
export const DEUDA_MAXIMA_PCT_DEL_INGRESO = 50;
/** Una tarjeta cuyo uso con la compra pasaría de este porcentaje del límite se descarta (el 80 exacto aún se permite). */
export const USO_MAXIMO_PCT_DEL_LIMITE = 80;

export type Veredicto = "credito" | "debito" | "no_alcanza" | "sin_credito";
export type Motivo = "deuda_alta" | "sin_libre" | "descartadas" | "sin_debito" | null;
export type EstadoDeTarjeta = "mejor" | "sirve" | "evitar" | "descartada" | "faltan_datos" | "otra_moneda" | "debito";

export interface TarjetaDeHoy {
  cuenta: string;
  nombre: string;
  clase: string;
  moneda: string;
  terminacion: string | null;
  estado: EstadoDeTarjeta;
  /** Solo en descartadas: por qué. */
  descarte: ("limite" | "vencido")[];
  /** Los datos que faltan para poder compararla («dia_corte», «dia_pago», «limite»). */
  faltan: ("dia_corte" | "dia_pago" | "limite")[];
  /** El corte al que entra la compra, el anterior a él y los días de hoy al primero. */
  corte: string | null;
  corte_anterior: string | null;
  dias_al_corte: number | null;
  fecha_pago: string | null;
  dias: number | null;
  /** Lo que se debe (tarjeta) y su límite, en centavos. */
  debe: number | null;
  limite: number | null;
  /** Porcentaje del límite usado hoy y con la compra, redondeado. */
  uso_pct: number | null;
  uso_con_compra_pct: number | null;
  /** Débito: lo que de verdad puedes usar de esa cuenta. */
  libres: number | null;
}

export interface QueTarjeta {
  hoy: string;
  monto: number;
  veredicto: Veredicto;
  motivo: Motivo;
  recomendada: string | null;
  deuda_tarjetas: number;
  /** Lo que entra en un mes según los ingresos recurrentes en pesos; 0 si no hay ninguno conocido. */
  ingreso_mensual: number;
  sin_ingresos: boolean;
  /** Lo que se puede gastar hoy sin tocar lo comprometido (la misma cifra de «Puedes gastar»). */
  libre: number;
  proximo_ingreso: { concepto: string; fecha: string } | null;
  hasta: string;
  sin_contar_otras_monedas: boolean;
  tarjetas: TarjetaDeHoy[];
}

const VIGENTE = ["activo", "estimado"];
const VECES_AL_MES = { semanal: 52 / 12, quincenal: 2, mensual: 1, anual: 1 / 12 } as const;

/** Lo que entra en un mes: cada ingreso recurrente vigente en pesos, llevado a su equivalente mensual. */
export function ingresoMensual(datos: Datos): number {
  let total = 0;
  for (const i of datos.ingresos_recurrentes) {
    const d = i.d;
    if (!VIGENTE.includes(d.estado ?? "activo") || !d.monto || !d.frecuencia || (d.moneda ?? BASE) !== BASE) continue;
    total += redondeoMitad(d.monto * VECES_AL_MES[d.frecuencia]);
  }
  return total;
}

const pct = (parte: number, todo: number) => Math.round((parte * 100) / todo);

/** Hay un pago de tarjeta sin cubrir del estado cuyo pago ya pasó: el de la fecha anterior a hoy, menos lo pagado después. */
function pagoVencido(datos: Datos, id: string, c: { dia_corte: number; dia_pago: number }, hoy: string): boolean {
  const pago = mesesDespues(proximoPago(c.dia_pago, hoy), -1, c.dia_pago);
  const movs: Pick<Mov, "fecha" | "importe" | "clase">[] = datos.movimientos.filter((m) => m.d.cuenta === id && m.d.fecha <= hoy).map((m) => m.d);
  const alPago = movs.filter((m) => m.fecha <= pago);
  const cuotas = datos.cuotas.filter((q) => q.d.cuenta === id).map((q) => ({ fecha: q.d.fecha, monto: q.d.monto }));
  const e = estadoDeCuenta(c, pago, alPago, cuotas, alPago.reduce((a, m) => a + m.importe, 0), pago);
  const despues = movs.filter((m) => m.clase === "pago_tarjeta" && m.importe > 0 && m.fecha > pago).reduce((a, m) => a + m.importe, 0);
  return e.a_pagar - despues > 0;
}

export function queTarjeta(datos: Datos, hoy: string, monto = 0): QueTarjeta {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const pg = puedesGastar(datos, hoy);
  const libre = pg ? Math.max(0, pg.puedes) : datos.cuentas.filter((c) => c.d.moneda === BASE && DISPONIBLES.includes(c.d.clase)).reduce((a, c) => a + Math.max(0, saldo.get(c.id) ?? 0), 0);
  const ingreso = ingresoMensual(datos);
  const creditos = datos.cuentas.filter((c) => c.d.clase === "credito");
  const deuda = creditos.filter((c) => c.d.moneda === BASE).reduce((a, c) => a + Math.max(0, -(saldo.get(c.id) ?? 0)), 0);

  const vacia = (c: (typeof datos.cuentas)[number]): TarjetaDeHoy => ({ cuenta: c.id, nombre: c.d.nombre, clase: c.d.clase, moneda: c.d.moneda, terminacion: c.d.terminaciones?.[0] ?? null, estado: "sirve", descarte: [], faltan: [], corte: null, corte_anterior: null, dias_al_corte: null, fecha_pago: null, dias: null, debe: null, limite: null, uso_pct: null, uso_con_compra_pct: null, libres: null });

  const tarjetas: TarjetaDeHoy[] = creditos.map((c) => {
    const t = vacia(c);
    if (c.d.moneda !== BASE) return { ...t, estado: "otra_moneda" };
    const { dia_corte, dia_pago, limite } = c.d;
    const faltan = ([dia_corte ? null : "dia_corte", dia_pago ? null : "dia_pago", limite ? null : "limite"] as const).filter((x) => x !== null);
    const debe = Math.max(0, -(saldo.get(c.id) ?? 0));
    if (faltan.length || !dia_corte || !dia_pago || !limite) return { ...t, estado: "faltan_datos", faltan, debe };
    const pago = fechaDePago(hoy, dia_corte, dia_pago);
    const descarte: TarjetaDeHoy["descarte"] = [];
    if ((debe + monto) * 100 > limite * USO_MAXIMO_PCT_DEL_LIMITE) descarte.push("limite");
    if (pagoVencido(datos, c.id, { dia_corte, dia_pago }, hoy)) descarte.push("vencido");
    const corte = corteDe(dia_corte, pago);
    return { ...t, estado: descarte.length ? "descartada" : "sirve", descarte, corte, corte_anterior: mesesDespues(corte, -1, dia_corte), dias_al_corte: diasEntre(hoy, corte), fecha_pago: pago, dias: diasEntre(hoy, pago), debe, limite, uso_pct: pct(debe, limite), uso_con_compra_pct: pct(debe + monto, limite) };
  });

  const debitos: TarjetaDeHoy[] = datos.cuentas
    .filter((c) => c.d.clase === "corriente" && c.d.moneda === BASE)
    .map((c) => ({ ...vacia(c), estado: "debito" as const, libres: Math.min(Math.max(0, saldo.get(c.id) ?? 0), libre) }))
    .sort((a, b) => b.libres! - a.libres!);
  const debito = debitos.find((d) => d.libres! >= monto);

  const candidatas = tarjetas.filter((t) => t.estado === "sirve").sort((a, b) => b.dias! - a.dias! || a.nombre.localeCompare(b.nombre));
  const sinIngresos = ingreso === 0;
  const deudaAlta = !sinIngresos && deuda * 100 >= ingreso * DEUDA_MAXIMA_PCT_DEL_INGRESO;

  let veredicto: Veredicto;
  let motivo: Motivo = null;
  let recomendada: string | null = null;
  if (creditos.length === 0) veredicto = "sin_credito";
  else if (deudaAlta || monto > libre || !candidatas.length) {
    motivo = deudaAlta ? "deuda_alta" : monto > libre ? "sin_libre" : "descartadas";
    if (debito) {
      veredicto = "debito";
      recomendada = debito.cuenta;
      debito.estado = "mejor";
    } else {
      veredicto = "no_alcanza";
      if (motivo === "descartadas" && !debitos.length) motivo = "sin_debito";
    }
    for (const t of candidatas) t.estado = "evitar";
  } else {
    veredicto = "credito";
    recomendada = candidatas[0]!.cuenta;
    candidatas[0]!.estado = "mejor";
  }

  const rango: Record<EstadoDeTarjeta, number> = { mejor: 0, sirve: 1, debito: 2, evitar: 3, descartada: 4, faltan_datos: 5, otra_moneda: 6 };
  const todas = [...tarjetas, ...debitos].sort((a, b) => rango[a.estado] - rango[b.estado] || (b.dias ?? -1) - (a.dias ?? -1));
  return {
    hoy,
    monto,
    veredicto,
    motivo,
    recomendada,
    deuda_tarjetas: deuda,
    ingreso_mensual: ingreso,
    sin_ingresos: sinIngresos,
    libre,
    proximo_ingreso: pg?.proximo_ingreso ?? null,
    hasta: pg?.hasta ?? hoy,
    sin_contar_otras_monedas: hayOtrasMonedas(datos),
    tarjetas: todas,
  };
}
