import { redondeoMitad } from "@nodo/core";
import { type Mov, aPesos, cargoVigente, diasEntre, esApoyo, mesDe, saldos, sumarDias, valorDeCuenta } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import { type EntradaProyeccion, posicion, proyectar } from "./planeacion.ts";
import { deTerceros } from "./retiro.ts";
import { cuentasDeTanda, dineroAjeno, pagosPendientesDeTandas, cobrosEsperados } from "./tandas-datos.ts";

// Las series y tablas que alimentan las gráficas del tablero. Puras: la fecha de hoy llega como argumento.
// Todo en centavos de la moneda base; lo demás de otras monedas no se mezcla.

export interface Punto {
  fecha: string;
  valor: number;
}

const LIQUIDAS = ["efectivo", "corriente", "ahorro"];
const DE_DEUDA = ["credito", "prestamo"];
const DE_INVERSION = ["inversion", "retiro"];
const BASE = "MXN";
const fin = (mes: string) => {
  const [y, m] = mes.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** Lo gastado cada día (en positivo): gastos y compras a meses; los reembolsos restan. Solo los días con movimiento. */
export function gastoPorDia(movs: Mov[], desde: string, hasta: string): Punto[] {
  const porDia = new Map<string, number>();
  for (const m of movs) {
    if (m.moneda !== BASE || m.fecha < desde || m.fecha > hasta || !["gasto", "compra_meses", "reembolso"].includes(m.clase)) continue;
    porDia.set(m.fecha, (porDia.get(m.fecha) ?? 0) - m.importe);
  }
  return [...porDia].sort(([a], [b]) => (a < b ? -1 : 1)).map(([fecha, valor]) => ({ fecha, valor }));
}

/** El disponible (efectivo, corriente y ahorro) al cierre de cada semana, de la primera con movimientos hasta hoy. */
export function saldoPorSemana(cuentas: { id: string; clase: string; moneda: string }[], movs: Mov[], hoy: string, semanas = 26): Punto[] {
  const liquidas = new Set(cuentas.filter((c) => LIQUIDAS.includes(c.clase) && c.moneda === BASE).map((c) => c.id));
  const propios = movs.filter((m) => liquidas.has(m.cuenta));
  if (propios.length === 0) return [];
  const primero = propios.reduce((a, m) => (m.fecha < a ? m.fecha : a), hoy);
  const puntos: Punto[] = [];
  for (let k = semanas - 1; k >= 0; k--) {
    const fecha = sumarDias(hoy, -7 * k);
    if (fecha < primero) continue;
    puntos.push({ fecha, valor: propios.filter((m) => m.fecha <= fecha).reduce((a, m) => a + m.importe, 0) });
  }
  return puntos;
}

/** Lo que vale cada cuenta en pesos a una fecha (las inversiones, a su último valor capturado; los dólares, al tipo de cambio dado). */
export function valoresDeCuentas(datos: Datos, fecha: string, tipoCambio?: number): { cuenta: string; clase: string; valor: number }[] {
  return datos.cuentas
    .filter((c) => c.d.moneda === BASE || (c.d.moneda === "USD" && tipoCambio !== undefined))
    .map((c) => {
      const movs = datos.movimientos.filter((m) => m.d.cuenta === c.id && m.d.fecha <= fecha);
      const v = valorDeCuenta(c.d.clase, movs.reduce((x, m) => x + m.d.importe, 0) + deTerceros(datos, c.id, fecha), datos.valuaciones.filter((x) => x.d.cuenta === c.id).map((x) => x.d), fecha);
      return { cuenta: c.id, clase: c.d.clase, valor: c.d.moneda === BASE ? v : aPesos(v, tipoCambio!) };
    });
}

/** El patrimonio neto a cada una de estas fechas, desde la primera con movimientos. */
export function patrimonioEn(datos: Datos, fechas: string[], tipoCambio?: number): Punto[] {
  const primero = datos.movimientos.map((m) => m.d.fecha).sort()[0];
  if (!primero) return [];
  return fechas.filter((f) => f >= primero).map((fecha) => ({ fecha, valor: valoresDeCuentas(datos, fecha, tipoCambio).reduce((a, c) => a + c.valor, 0) }));
}

/**
 * El patrimonio neto al cierre de cada semana, de la primera con movimientos hasta hoy: cada cuenta a su saldo de entonces (las
 * inversiones, a su último valor capturado) y los dólares, si hay tipo de cambio, al de hoy.
 */
export function patrimonioPorSemana(datos: Datos, hoy: string, tipoCambio?: number, semanas = 26): Punto[] {
  return patrimonioEn(datos, Array.from({ length: semanas }, (_, k) => sumarDias(hoy, -7 * (semanas - 1 - k))), tipoCambio);
}

/** El patrimonio neto al cierre de cada uno de los últimos `meses` meses (el actual, a hoy). */
export function patrimonioPorMes(datos: Datos, hoy: string, tipoCambio?: number, meses = 12): Punto[] {
  return patrimonioEn(datos, mesesAtras(hoy, meses).map((m) => (m === mesDe(hoy) ? hoy : fin(m))), tipoCambio);
}

/** El gasto de cada uno de los últimos `meses` meses, con el primer día del mes como fecha. */
export function gastoPorMes(movs: Mov[], hoy: string, meses = 6): Punto[] {
  const lista = mesesAtras(hoy, meses);
  const gasto = new Map(lista.map((m) => [m, 0]));
  for (const m of movs) {
    if (m.moneda !== BASE || !["gasto", "compra_meses", "reembolso"].includes(m.clase)) continue;
    const mes = mesDe(m.fecha);
    if (gasto.has(mes)) gasto.set(mes, gasto.get(mes)! - m.importe);
  }
  return lista.map((mes) => ({ fecha: `${mes}-01`, valor: gasto.get(mes)! }));
}

function mesesAtras(hoy: string, n: number): string[] {
  const [y, m] = hoy.split("-").map(Number) as [number, number];
  return Array.from({ length: n }, (_, k) => {
    const total = y * 12 + (m - 1) - (n - 1 - k);
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
  });
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const rotuloDeMes = (mes: string, hoy: string) => `${MESES[Number(mes.slice(5)) - 1]}${mes.slice(0, 4) === hoy.slice(0, 4) ? "" : ` ${mes.slice(2, 4)}`}`;

export function entradaDeProyeccion(datos: Datos, hoy: string, meses: number): EntradaProyeccion {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const aportado = new Map<string, number>();
  for (const a of datos.aportes) aportado.set(a.d.meta, (aportado.get(a.d.meta) ?? 0) + a.d.monto);
  return {
    hoy,
    meses,
    cuentas: datos.cuentas.map((c) => ({ id: c.id, nombre: c.d.nombre, clase: c.d.clase, moneda: c.d.moneda, saldo: saldo.get(c.id) ?? 0, dia_corte: c.d.dia_corte, dia_pago: c.d.dia_pago, tasa: c.d.tasa, pago_minimo: c.d.pago_minimo, paga_con: c.d.paga_con })),
    movimientos: datos.movimientos.map((m) => m.d),
    cuotas: datos.cuotas.map((q) => ({ cuenta: q.d.cuenta, fecha: q.d.fecha, monto: q.d.monto, concepto: q.d.concepto ?? "Cuota" })),
    recurrentes: datos.recurrentes.map((r) => r.d),
    ingresos: datos.ingresos_recurrentes.map((i) => i.d),
    metas: datos.metas.map((m) => ({ nombre: m.d.nombre, objetivo: m.d.objetivo, moneda: m.d.moneda, limite: m.d.limite, guardado: aportado.get(m.id) ?? 0 })),
    tandas: pagosPendientesDeTandas(datos, hoy, sumarDias(hoy, 31 * (meses + 1))).map((p) => ({ nombre: p.nombre, fecha: p.fecha, monto: p.resta, cuenta: p.cuenta, cuenta_tanda: p.cuenta_tanda })),
  };
}

const AL_ANIO: Record<string, number> = { semanal: 52, quincenal: 24, mensual: 12, anual: 1 };

/**
 * Lo que se gasta al día fuera de los cargos fijos, según los últimos 90 días (o desde el primer gasto): los cargos fijos activos se
 * descuentan a su equivalente diario porque la proyección ya los resta en su fecha. null con menos de cuatro semanas de historial.
 */
export function gastoDeSiempre(datos: Datos, hoy: string): { al_dia: number; dias: number } | null {
  const porDia = gastoPorDia(datos.movimientos.map((m) => m.d), sumarDias(hoy, -89), hoy);
  if (porDia.length === 0) return null;
  const dias = diasEntre(porDia[0]!.fecha, hoy) + 1;
  if (dias < 28) return null;
  const moneda = new Map(datos.cuentas.map((c) => [c.id, c.d.moneda]));
  // de un cargo que ya terminó se descuentan solo los días en que corría: si no, sus cobros pasados parecerían gasto de todos los días
  const parte = (d: (typeof datos.recurrentes)[number]["d"]) => (cargoVigente(d) ? 1 : Math.min(1, Math.max(0, diasEntre(sumarDias(hoy, 1 - dias), d.termina!) + 1) / dias));
  const fijos = datos.recurrentes
    .filter(({ d }) => (d.estado ?? "activo") === "activo" && d.monto && d.frecuencia && d.cuenta && moneda.get(d.cuenta) === BASE)
    .reduce((a, { d }) => a + ((d.monto! * AL_ANIO[d.frecuencia!]!) / 365) * parte(d), 0);
  return { al_dia: Math.max(0, porDia.reduce((a, p) => a + p.valor, 0) / dias - fijos), dias };
}

/** Lo que entra y sale un día, para leerlo al tocar su punto: «+$4,000 Sueldo, −$1,500 Pago de tarjeta». */
const detalleDelDia = (eventos: { concepto: string; monto: number }[]) => eventos.map((e) => `${e.monto < 0 ? "−" : "+"}$${(Math.abs(e.monto) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} ${e.concepto}`).join(", ");

/**
 * Todo tu dinero (efectivo, cuentas y ahorro) al cierre de cada día: sube el día de un ingreso fijo y baja el día de un pago de deuda o de un
 * cargo fijo. Entre ellos baja poco a poco con el gasto de siempre. Los días con algo que entra o sale dicen qué.
 */
export function dineroPorDia(datos: Datos, hoy: string, dias = 60): (Punto & { detalle?: string })[] {
  const p = proyectar(entradaDeProyeccion(datos, hoy, 1 + Math.ceil(dias / 28)));
  const propias = p.cuentas.filter((c) => c.moneda === BASE && LIQUIDAS.includes(c.clase));
  if (propias.length === 0) return [];
  const alDia = gastoDeSiempre(datos, hoy)?.al_dia ?? 0;
  const porFecha = new Map<string, typeof p.eventos>();
  for (const e of p.eventos) if (e.moneda === BASE) porFecha.set(e.fecha, [...(porFecha.get(e.fecha) ?? []), e]);
  let saldo = propias.reduce((a, c) => a + c.saldo, 0) - dineroAjeno(datos);
  return Array.from({ length: dias + 1 }, (_, k) => {
    const fecha = sumarDias(hoy, k);
    const suyos = porFecha.get(fecha) ?? [];
    saldo += suyos.reduce((a, e) => a + e.monto, 0);
    return { fecha, valor: saldo - Math.round(alDia * k), ...(suyos.length ? { detalle: detalleDelDia(suyos) } : {}) };
  });
}

/** El ingreso de cada día, en positivo. Solo los días con ingreso. */
export function ingresoPorDia(movs: Mov[], desde: string, hasta: string): Punto[] {
  const porDia = new Map<string, number>();
  for (const m of movs) if (m.moneda === BASE && m.clase === "ingreso" && !esApoyo(m) && m.fecha >= desde && m.fecha <= hasta) porDia.set(m.fecha, (porDia.get(m.fecha) ?? 0) + m.importe);
  return [...porDia].sort(([a], [b]) => (a < b ? -1 : 1)).map(([fecha, valor]) => ({ fecha, valor }));
}

/** El ingreso de cada uno de los últimos `meses` meses. */
export function ingresoPorMes(movs: Mov[], hoy: string, meses = 6): Punto[] {
  const lista = mesesAtras(hoy, meses);
  const total = new Map(lista.map((m) => [m, 0]));
  for (const m of movs) if (m.moneda === BASE && m.clase === "ingreso" && !esApoyo(m) && total.has(mesDe(m.fecha))) total.set(mesDe(m.fecha), total.get(mesDe(m.fecha))! + m.importe);
  return lista.map((mes) => ({ fecha: `${mes}-01`, valor: total.get(mes)! }));
}

export type AgruparIngreso = "concepto" | "categoria" | "procedencia";

/** Sin categoría escrita, el ingreso se agrupa por lo que ya dice de sí mismo: su procedencia, o ser un recibo o un rendimiento real. */
function claseDeIngreso(m: { procedencia?: string | null; fuente?: string | null; bruto?: number | null; periodo_desde?: string | null }): string {
  const p = (m.procedencia ?? "").trim();
  if (esApoyo(m)) return "Apoyo familiar";
  if (m.periodo_desde || /^rendimiento/i.test(p)) return "Rendimientos";
  // un recibo o una nómina cae junto a la categoría «Sueldo»; lo «ganado» sin recibo (ventas, trabajos sueltos) va aparte
  if (/^(n[oó]mina|sueldo)/i.test(p) || m.fuente || m.bruto) return "Sueldo";
  if (/^ganado/i.test(p)) return "Ganado";
  if (/^reembolso/i.test(p)) return "Reembolsos";
  return p ? p[0]!.toUpperCase() + p.slice(1) : "Sin categoría";
}

/**
 * De dónde vino el ingreso de los últimos `dias` (hoy incluido), de mayor a menor. Por concepto cada texto distinto es una fuente; por categoría
 * o por procedencia el mismo ingreso con nombres distintos cae junto. Sin categoría escrita se agrupa por su procedencia (nómina, rendimientos, apoyo…); lo que no dice nada va en «Sin categoría» o «Sin procedencia».
 */
export function ingresoPorFuente(movs: (Mov & { concepto: string; fuente?: string | null; bruto?: number | null; periodo_desde?: string | null })[], hoy: string, por: AgruparIngreso = "concepto", categorias: ReadonlyMap<string, string> = new Map(), dias = 90): { fuente: string; monto: number }[] {
  const desde = sumarDias(hoy, 1 - dias);
  const grupo = (m: (typeof movs)[number]) => (por === "concepto" ? m.concepto : por === "categoria" ? (m.categoria && categorias.get(m.categoria)) || claseDeIngreso(m) : m.procedencia?.trim() || "Sin procedencia");
  const suma = new Map<string, number>();
  for (const m of movs) if (m.moneda === BASE && m.clase === "ingreso" && m.fecha >= desde && m.fecha <= hoy) suma.set(grupo(m), (suma.get(grupo(m)) ?? 0) + m.importe);
  return [...suma].map(([fuente, monto]) => ({ fuente, monto })).sort((a, b) => b.monto - a.monto);
}

/** Lo que se paga cada mes a tarjetas y préstamos, según la proyección. */
export function pagosDeDeudaPorMes(datos: Datos, hoy: string, meses = 6): { mes: string; pagos: number }[] {
  const p = proyectar(entradaDeProyeccion(datos, hoy, meses));
  return p.meses.map((mes) => ({ mes: rotuloDeMes(mes, hoy), pagos: p.eventos.filter((e) => e.tipo === "pago" && e.moneda === BASE && mesDe(e.fecha) === mes).reduce((a, e) => a - e.monto, 0) }));
}

/** Cada tarjeta con límite: lo usado contra lo que puede usar. */
export function usoDeCredito(datos: Datos): { nombre: string; usado: number; limite: number }[] {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  return datos.cuentas
    .filter((c) => c.d.clase === "credito" && c.d.moneda === BASE && c.d.limite)
    .map((c) => ({ nombre: c.d.nombre, usado: Math.max(0, -(saldo.get(c.id) ?? 0)), limite: c.d.limite! }))
    .sort((a, b) => b.usado / b.limite - a.usado / a.limite);
}

/** Lo que entra y sale en los próximos días según la proyección, en orden de fecha. */
export function proximosMovimientos(datos: Datos, hoy: string, dias = 45): { concepto: string; fecha: string; monto: number }[] {
  const p = proyectar(entradaDeProyeccion(datos, hoy, 3));
  const lista = p.eventos.filter((e) => e.moneda === BASE && e.fecha <= sumarDias(hoy, dias)).map((e) => ({ concepto: e.concepto, fecha: e.fecha, monto: e.monto }));
  // tu turno de una tanda es una entrada esperada: se ve en el calendario, pero no es ingreso ni entra a ninguna proyección de dinero libre
  const cobros = cobrosEsperados(datos, hoy, dias).map((c) => ({ concepto: `Tanda ${c.nombre}, tu turno (entrada esperada)`, fecha: c.fecha, monto: c.monto }));
  return [...lista, ...cobros].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}

/** Entradas, salidas y neto de cada mes próximo; en las salidas van los pagos de deudas, los cargos fijos y el gasto de siempre de los días que faltan. */
export function flujoProyectado(datos: Datos, hoy: string, meses = 6): { mes: string; entradas: number; salidas: number; neto: number }[] {
  const p = proyectar(entradaDeProyeccion(datos, hoy, meses));
  const alDia = gastoDeSiempre(datos, hoy)?.al_dia ?? 0;
  return (p.flujo[BASE] ?? []).map((f) => {
    const desde = mesDe(hoy) === f.mes ? hoy : sumarDias(`${f.mes}-01`, -1);
    const gasto = Math.round(alDia * diasEntre(desde, fin(f.mes)));
    return { mes: rotuloDeMes(f.mes, hoy), entradas: f.entradas, salidas: f.salidas + gasto, neto: f.neto - gasto };
  });
}

/** Lo que se debe en cada tarjeta o préstamo con saldo en contra, de mayor a menor. */
export function deudasPorCuenta(datos: Datos): { nombre: string; deuda: number }[] {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const deTanda = cuentasDeTanda(datos);
  return datos.cuentas
    .filter((c) => DE_DEUDA.includes(c.d.clase) && !deTanda.has(c.id) && c.d.moneda === BASE && (saldo.get(c.id) ?? 0) < 0)
    .map((c) => ({ nombre: c.d.nombre, deuda: -(saldo.get(c.id) ?? 0) }))
    .sort((a, b) => b.deuda - a.deuda);
}

/** Con «solo», únicamente las de clase inversión y sin tasa de rendimiento: el retiro y las cuentas con tasa tienen su propia sección. */
const cuentasDeInversion = (datos: Datos, solo = false) =>
  datos.cuentas.filter((c) => c.d.moneda === BASE && (solo ? c.d.clase === "inversion" && !datos.condiciones.some((x) => x.d.cuenta === c.id) : DE_INVERSION.includes(c.d.clase)));

/** Lo aportado y lo que vale el portafolio al cierre de cada mes (y hoy); una inversión sin valor anotado cuenta por lo aportado. */
export function evolucionDeInversiones(datos: Datos, hoy: string, meses = 12, solo = false): { valor: Punto[]; aportado: Punto[] } {
  const cuentas = cuentasDeInversion(datos, solo);
  const ids = new Set(cuentas.map((c) => c.id));
  const movs = datos.movimientos.filter((m) => ids.has(m.d.cuenta)).map((m) => m.d);
  const vals = datos.valuaciones.filter((v) => ids.has(v.d.cuenta)).map((v) => v.d);
  const inicio = [...movs.map((m) => m.fecha), ...vals.map((v) => v.fecha)].sort()[0];
  if (!inicio) return { valor: [], aportado: [] };
  const fechas = [...mesesAtras(hoy, meses).map(fin), hoy].filter((f) => f >= fin(inicio.slice(0, 7)) && f <= hoy);
  if (!fechas.includes(hoy)) fechas.push(hoy);
  const unicas = [...new Set(fechas)].sort();
  const valor: Punto[] = [];
  const aportado: Punto[] = [];
  for (const f of unicas) {
    let v = 0;
    let a = 0;
    for (const c of cuentas) {
      const ap = movs.filter((m) => m.cuenta === c.id && m.fecha <= f).reduce((x, m) => x + m.importe, 0) + deTerceros(datos, c.id, f);
      const ultimo = vals.filter((x) => x.cuenta === c.id && x.fecha <= f).sort((x, y) => (x.fecha < y.fecha ? 1 : -1))[0];
      a += ap;
      v += ultimo ? ultimo.valor : ap;
    }
    valor.push({ fecha: f, valor: v });
    aportado.push({ fecha: f, valor: a });
  }
  return { valor, aportado };
}

/** Totales del portafolio: lo aportado, su valor, y el rendimiento de las que tienen valor anotado. */
export function totalesDeInversiones(datos: Datos, hoy: string, solo = false): { aportado: number; valor: number; rendimiento: number; porcentaje: number | null } {
  let aportado = 0;
  let valor = 0;
  let rendimiento = 0;
  let base = 0;
  for (const c of cuentasDeInversion(datos, solo)) {
    const p = posicion(datos.movimientos.filter((m) => m.d.cuenta === c.id).map((m) => m.d), datos.valuaciones.filter((v) => v.d.cuenta === c.id).map((v) => v.d), hoy, deTerceros(datos, c.id, hoy));
    aportado += p.aportado;
    valor += p.valor ?? p.aportado;
    if (p.rendimiento !== null) {
      rendimiento += p.rendimiento;
      base += p.aportado;
    }
  }
  return { aportado, valor, rendimiento, porcentaje: base > 0 ? redondeoMitad((rendimiento * 10000) / base) / 100 : null };
}

/** Lo que ganó o perdió cada inversión con valor anotado, de mayor a menor. */
export function rendimientoPorCuenta(datos: Datos, hoy: string, solo = false): { nombre: string; rendimiento: number }[] {
  return cuentasDeInversion(datos, solo)
    .flatMap((c) => {
      const p = posicion(datos.movimientos.filter((m) => m.d.cuenta === c.id).map((m) => m.d), datos.valuaciones.filter((v) => v.d.cuenta === c.id).map((v) => v.d), hoy, deTerceros(datos, c.id, hoy));
      return p.rendimiento === null ? [] : [{ nombre: c.d.nombre, rendimiento: p.rendimiento }];
    })
    .sort((a, b) => b.rendimiento - a.rendimiento);
}

/** Cada inversión con su último valor capturado; sin valor, lo aportado. */
export function inversionesPorCuenta(datos: Datos, hoy: string, solo = false): { nombre: string; valor: number; aportado: number }[] {
  return cuentasDeInversion(datos, solo)
    .map((c) => {
      const p = posicion(datos.movimientos.filter((m) => m.d.cuenta === c.id).map((m) => m.d), datos.valuaciones.filter((v) => v.d.cuenta === c.id).map((v) => v.d), hoy, deTerceros(datos, c.id, hoy));
      return { nombre: c.d.nombre, valor: p.valor ?? p.aportado, aportado: p.aportado };
    })
    .sort((a, b) => b.valor - a.valor);
}
