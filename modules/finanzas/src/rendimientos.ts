import { loQueVence, mesesDespues, saldos, sumarDias } from "./calculos.ts";
import type { Datos, Reg } from "./leer.ts";

// El motor del rendimiento de una cuenta: puro, sin base ni reloj, en aritmética entera.
// Las tasas van en millonésimas (10 % = 100000), el dinero en centavos y los productos en BigInt: un saldo de
// 100 mil millones de pesos por 100000 pasa de 2^53. Lo estimado nunca se guarda: se recalcula en cada lectura.

const MILLON = 1_000_000n;
const BASES = [360, 365] as const;
/** Base de días de la retención: 365 aun en año bisiesto, como la aplican los bancos. */
const BASE_RETENCION = 365n;

/** «hasta» en centavos (null: sin tope, el tramo es abierto) y la tasa anual en millonésimas. */
export interface Tramo {
  hasta: number | null;
  tasa: number;
}
export interface Condicion {
  desde: string;
  tramos: Tramo[];
  base_dias: number;
  tope_aportacion: number | null;
  retiene: boolean;
  /** El capital que no se retiene (la exención de 5 UMA de las cajitas a la vista), en centavos. */
  exento_hasta: number | null;
}
/** La tasa anual de retención sobre el capital, en millonésimas, desde un día. */
export interface Regla {
  desde: string;
  tasa: number;
}
export interface Flujo {
  fecha: string;
  importe: number;
}
export interface Dia {
  fecha: string;
  /** El saldo al final del día, con sus movimientos y sin el interés de ese día. */
  saldo: number;
  interes: number;
  retencion: number;
}

/** «2000000:10» es hasta $20,000.00 al 10 %; «:3», sin tope al 3 %. */
export const tramoATexto = (t: Tramo): string => `${t.hasta ?? ""}:${t.tasa / 10000}`;

/** Un porcentaje con a lo más 4 decimales a millonésimas, sin pasar por decimales binarios. */
export function porcientoAMillonesimas(p: number | string): number {
  const texto = String(p).trim();
  const m = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(texto);
  if (!m) throw new Error(`la tasa «${texto}» debe ser un porcentaje de 0 a 100 con a lo más 4 decimales`);
  const v = Number(m[1]) * 10000 + Number((m[2] ?? "").padEnd(4, "0"));
  if (v > 1_000_000) throw new Error(`la tasa «${texto}» pasa de 100 %`);
  return v;
}

export function validarTramos(tramos: Tramo[]): void {
  if (tramos.length === 0) throw new Error("hace falta al menos un tramo");
  if (tramos.length > 8) throw new Error("a lo más 8 tramos");
  let previo = 0;
  tramos.forEach((t, i) => {
    if (t.hasta === null) {
      if (i !== tramos.length - 1) throw new Error("solo el último tramo puede ir sin «hasta»");
    } else if (!Number.isSafeInteger(t.hasta) || t.hasta <= previo) throw new Error("los tramos van ordenados, de menor a mayor «hasta», y sin repetirse");
    else previo = t.hasta;
  });
}

export function tramosDeTexto(textos: readonly string[]): Tramo[] {
  const tramos = textos.map((s) => {
    const m = /^(\d*):(.+)$/.exec(s);
    if (!m) throw new Error(`el tramo «${s}» debe ser «centavos:porcentaje»`);
    return { hasta: m[1] === "" ? null : Number(m[1]), tasa: porcientoAMillonesimas(m[2]!) };
  });
  validarTramos(tramos);
  return tramos;
}

/** La condición que rige un día: la de «desde» más reciente que no pasa de él. */
export function vigente<T extends { desde: string }>(lista: readonly T[], dia: string): T | undefined {
  let mejor: T | undefined;
  for (const x of lista) if (x.desde <= dia && (!mejor || x.desde > mejor.desde)) mejor = x;
  return mejor;
}

/** Saldo por tasa, sumado por tramos: sobre cada pedazo del saldo rige la tasa de su tramo. */
function porTramos(saldo: number, tramos: Tramo[]): bigint {
  let n = 0n;
  let piso = 0;
  for (const t of tramos) {
    if (saldo <= piso) break;
    const techo = t.hasta === null ? saldo : Math.min(saldo, t.hasta);
    n += BigInt(techo - piso) * BigInt(t.tasa);
    if (t.hasta === null) break;
    piso = t.hasta;
  }
  return n;
}

/**
 * Día por día desde el primer día con condiciones y saldo hasta `hasta`. El interés del día es la suma por tramos sobre el saldo
 * al final del día, entre 360 o 365; se trunca al centavo y la fracción pasa al día siguiente (así no se crea ni se pierde un
 * centavo). Lo pagado se suma al saldo del día siguiente (capitalización diaria). La retención va sobre el capital, con su
 * propio residuo, y nunca pasa del interés acumulado.
 */
export function simular(o: { flujos: readonly Flujo[]; condiciones: readonly Condicion[]; reglas: readonly Regla[]; hasta: string }): Dia[] {
  const flujos = [...o.flujos].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  if (flujos.length === 0 || o.condiciones.length === 0) return [];
  const primera = o.condiciones.reduce((m, c) => (c.desde < m ? c.desde : m), o.condiciones[0]!.desde);
  const inicio = flujos[0]!.fecha > primera ? flujos[0]!.fecha : primera;
  const dias: Dia[] = [];
  let saldo = 0;
  let k = 0;
  let base = 0;
  let residuo = 0n;
  let residuoRet = 0n;
  let pagado = 0;
  let quitado = 0;
  for (let dia = inicio; dia <= o.hasta; dia = sumarDias(dia, 1)) {
    while (k < flujos.length && flujos[k]!.fecha <= dia) saldo += flujos[k++]!.importe;
    let interes = 0;
    let retencion = 0;
    const c = vigente(o.condiciones, dia);
    if (c) {
      // una fracción guardada con otra base se lleva a la nueva
      if (base !== 0 && base !== c.base_dias) residuo = (residuo * BigInt(c.base_dias)) / BigInt(base);
      base = c.base_dias;
      const d = MILLON * BigInt(base);
      residuo += porTramos(saldo, c.tramos);
      interes = Number(residuo / d);
      residuo -= BigInt(interes) * d;
      pagado += interes;
      const r = c.retiene ? vigente(o.reglas, dia) : undefined;
      if (r) {
        const capital = Math.max(0, saldo - (c.exento_hasta ?? 0));
        residuoRet += BigInt(capital) * BigInt(r.tasa);
        const quiere = residuoRet / (MILLON * BASE_RETENCION);
        residuoRet -= quiere * MILLON * BASE_RETENCION;
        retencion = Math.min(Number(quiere), pagado - quitado);
        quitado += retencion;
      }
    }
    dias.push({ fecha: dia, saldo, interes, retencion });
    saldo += interes - retencion;
  }
  return dias;
}

export interface Suma {
  bruto: number;
  retencion: number;
  neto: number;
}
export const sumar = (dias: readonly Dia[], desde: string, hasta: string): Suma => {
  let bruto = 0;
  let retencion = 0;
  for (const d of dias) if (d.fecha >= desde && d.fecha <= hasta) {
    bruto += d.interes;
    retencion += d.retencion;
  }
  return { bruto, retencion, neto: bruto - retencion };
};

const finDeMes = (f: string): string => {
  const [y, m] = f.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** Un movimiento que es el interés real de un periodo: lo escribe «registrar_rendimiento» y la base lo cuida. */
export const esRendimientoReal = (m: { clase: string; periodo_desde?: string | null }): boolean => m.clase === "ingreso" && !!m.periodo_desde;

export interface RendimientoDeCuenta {
  cuenta: string;
  nombre: string;
  moneda: string;
  /** Lo que rinde hoy: los movimientos más el interés estimado ya pagado. */
  saldo_que_rinde: number;
  condicion: { desde: string; tramos: { hasta: number | null; tasa: number }[]; base_dias: number; tope_aportacion: number | null; retiene: boolean; exento_hasta: number | null };
  siguiente: { desde: string; tramos: { hasta: number | null; tasa: number }[] } | null;
  retencion: { tasa: number; desde: string; supuesta: boolean } | null;
  /** Después de retención, de los últimos 30 días: (interés − retención) entre el saldo promedio, a un año de 365 días. */
  tasa_neta: number | null;
  dia: Suma;
  mes: Suma;
  anio: Suma;
  mes_completo: Suma;
  tramo: { tasa: number; queda: number | null } | null;
  tope: { tope: number; aportado: number; queda: number; excedido: boolean } | null;
  periodos: { desde: string; hasta: string; real: Suma; estimado: Suma; diferencia: number }[];
  estimado: true;
}

const aCondicion = (r: Reg<{ desde: string; tramos: string[]; base_dias: number; tope_aportacion: number | null; retiene: boolean | null; exento_hasta: number | null }>): Condicion => ({
  desde: r.d.desde,
  tramos: tramosDeTexto(r.d.tramos),
  base_dias: r.d.base_dias,
  tope_aportacion: r.d.tope_aportacion,
  retiene: r.d.retiene === true,
  exento_hasta: r.d.exento_hasta,
});
export const condicionesDe = (datos: Datos, cuenta: string): Condicion[] => datos.condiciones.filter((c) => c.d.cuenta === cuenta).map(aCondicion);
export const reglasDe = (datos: Datos): Regla[] => datos.retenciones.map((r) => ({ desde: r.d.desde, tasa: porcientoAMillonesimas(r.d.tasa) }));
export const flujosDe = (datos: Datos, cuenta: string): Flujo[] => datos.movimientos.filter((m) => m.d.cuenta === cuenta && !esRendimientoReal(m.d)).map((m) => ({ fecha: m.d.fecha, importe: m.d.importe }));

const porciento = (t: Tramo) => ({ hasta: t.hasta, tasa: t.tasa / 10000 });

/** Lo que se estima de cada cuenta con condiciones, a `hoy`; sin movimientos reales ni estimados guardados. */
export function rendimientosDelArea(datos: Datos, hoy: string): RendimientoDeCuenta[] {
  const reglas = reglasDe(datos);
  const salida: RendimientoDeCuenta[] = [];
  for (const cuenta of datos.cuentas) {
    const condiciones = condicionesDe(datos, cuenta.id);
    if (condiciones.length === 0) continue;
    const flujos = flujosDe(datos, cuenta.id);
    const reales = datos.movimientos.filter((m) => m.d.cuenta === cuenta.id && esRendimientoReal(m.d));
    const fin = [finDeMes(hoy), ...reales.map((m) => m.d.periodo_hasta ?? "")].reduce((a, b) => (b > a ? b : a));
    const dias = simular({ flujos, condiciones, reglas, hasta: fin });
    const c = vigente(condiciones, hoy) ?? condiciones.reduce((a, b) => (b.desde < a.desde ? b : a));
    const siguiente = condiciones.filter((x) => x.desde > hoy).sort((a, b) => (a.desde < b.desde ? -1 : 1))[0];
    const regla = c.retiene ? vigente(reglas, hoy) : undefined;

    const ultimos = dias.filter((d) => d.fecha <= hoy && d.fecha > sumarDias(hoy, -30));
    const promedio = ultimos.length ? ultimos.reduce((a, d) => a + d.saldo, 0) / ultimos.length : 0;
    const neto30 = ultimos.reduce((a, d) => a + d.interes - d.retencion, 0);
    const tasa_neta = promedio > 0 ? Math.round((neto30 / promedio) * (365 / ultimos.length) * 10000) / 100 : null;

    const puestos = flujos.filter((f) => f.fecha <= hoy).reduce((a, f) => a + f.importe, 0);
    const saldoHoy = dias.find((d) => d.fecha === hoy)?.saldo ?? puestos;
    const enTramo = c.tramos.find((t) => t.hasta === null || saldoHoy <= t.hasta);
    const aportado = Math.max(0, puestos);

    salida.push({
      cuenta: cuenta.id,
      nombre: cuenta.d.nombre,
      moneda: cuenta.d.moneda,
      saldo_que_rinde: saldoHoy,
      condicion: { desde: c.desde, tramos: c.tramos.map(porciento), base_dias: c.base_dias, tope_aportacion: c.tope_aportacion, retiene: c.retiene, exento_hasta: c.exento_hasta },
      siguiente: siguiente ? { desde: siguiente.desde, tramos: siguiente.tramos.map(porciento) } : null,
      retencion: regla ? { tasa: regla.tasa / 10000, desde: regla.desde, supuesta: regla.desde.slice(0, 4) < hoy.slice(0, 4) } : null,
      tasa_neta,
      dia: sumar(dias, hoy, hoy),
      mes: sumar(dias, `${hoy.slice(0, 7)}-01`, hoy),
      anio: sumar(dias, `${hoy.slice(0, 4)}-01-01`, hoy),
      mes_completo: sumar(dias, `${hoy.slice(0, 7)}-01`, finDeMes(hoy)),
      tramo: enTramo ? { tasa: enTramo.tasa / 10000, queda: enTramo.hasta === null ? null : Math.max(0, enTramo.hasta - saldoHoy) } : { tasa: 0, queda: null },
      tope: c.tope_aportacion === null ? null : { tope: c.tope_aportacion, aportado, queda: Math.max(0, c.tope_aportacion - aportado), excedido: aportado > c.tope_aportacion },
      periodos: reales
        .filter((m) => m.d.periodo_desde && m.d.periodo_hasta)
        .sort((a, b) => (a.d.periodo_hasta! < b.d.periodo_hasta! ? 1 : -1))
        .slice(0, 6)
        .map((m) => {
          const bruto = m.d.bruto ?? m.d.importe;
          const retencion = m.d.retencion ?? 0;
          const real = { bruto, retencion, neto: bruto - retencion };
          const estimado = sumar(dias, m.d.periodo_desde!, m.d.periodo_hasta!);
          return { desde: m.d.periodo_desde!, hasta: m.d.periodo_hasta!, real, estimado, diferencia: real.neto - estimado.neto };
        }),
      estimado: true,
    });
  }
  return salida.sort((a, b) => (a.nombre < b.nombre ? -1 : 1));
}

// Lo que se mira sobre todas las cuentas: interés por mes, proyección sin aportes y dónde conviene el dinero parado. Todo en pesos (MXN) y estimado.

const mesDeFecha = (f: string) => f.slice(0, 7);
const MXN = "MXN";

/** Un ingreso que es interés ya cobrado: con periodo, o con procedencia «rendimiento» (como lo agrupa series.ts). */
const esInteresCobrado = (m: { clase: string; periodo_desde?: string | null; procedencia?: string | null }): boolean =>
  m.clase === "ingreso" && (!!m.periodo_desde || /^rendimiento/i.test((m.procedencia ?? "").trim()));

export interface InteresDelMes {
  mes: string;
  neto: number;
  /** El mes en curso va con lo que se estima que pagará, no con lo cobrado. */
  estimado: boolean;
}
export interface InteresPorMes {
  total: InteresDelMes[];
  cuentas: { cuenta: string; nombre: string; meses: InteresDelMes[] }[];
}

/** El interés neto de los últimos `n` meses (con el actual): lo real registrado y, del mes en curso, lo estimado completo. Solo pesos. */
export function interesPorMes(datos: Datos, hoy: string, n = 6): InteresPorMes {
  const mes = mesDeFecha(hoy);
  const lista = Array.from({ length: n }, (_, k) => mesDeFecha(mesesDespues(`${mes}-01`, k - (n - 1))));
  const estimados = new Map(rendimientosDelArea(datos, hoy).map((r) => [r.cuenta, r.mes_completo.neto]));
  const cuentas = datos.cuentas
    .filter((c) => c.d.moneda === MXN)
    .map((c) => {
      const real = new Map<string, number>();
      for (const m of datos.movimientos) {
        if (m.d.cuenta !== c.id || !esInteresCobrado(m.d)) continue;
        const k = mesDeFecha(m.d.periodo_hasta ?? m.d.fecha);
        real.set(k, (real.get(k) ?? 0) + m.d.importe);
      }
      const meses = lista.map((k): InteresDelMes => (k === mes && estimados.has(c.id) ? { mes: k, neto: estimados.get(c.id)!, estimado: true } : { mes: k, neto: real.get(k) ?? 0, estimado: false }));
      return { cuenta: c.id, nombre: c.d.nombre, meses };
    })
    .filter((c) => c.meses.some((m) => m.neto !== 0));
  const total = lista.map((k, i): InteresDelMes => ({ mes: k, neto: cuentas.reduce((a, c) => a + c.meses[i]!.neto, 0), estimado: k === mes && cuentas.some((c) => c.meses[i]!.estimado) }));
  return { total, cuentas };
}

export interface ProyeccionDeCuenta {
  cuenta: string;
  nombre: string;
  saldo: number;
  /** Lo que ganarías (neto) y el saldo con que quedarías, sin aportes ni retiros nuevos. */
  a_6: { gana: number; saldo: number };
  a_12: { gana: number; saldo: number };
}

/** Qué pasa con el saldo de cada cuenta que rinde si no se mueve: con sus tramos, base y retención, a 6 y 12 meses. Siempre estimado. */
export function proyectarRendimientos(datos: Datos, hoy: string): { cuentas: ProyeccionDeCuenta[]; a_6: { gana: number; saldo: number }; a_12: { gana: number; saldo: number }; estimado: true } {
  const reglas = reglasDe(datos);
  const f6 = mesesDespues(hoy, 6);
  const f12 = mesesDespues(hoy, 12);
  const cuentas: ProyeccionDeCuenta[] = [];
  for (const cuenta of datos.cuentas) {
    const condiciones = condicionesDe(datos, cuenta.id);
    if (condiciones.length === 0 || cuenta.d.moneda !== MXN) continue;
    const flujos = flujosDe(datos, cuenta.id).filter((f) => f.fecha <= hoy);
    if (flujos.length === 0) continue;
    // sin movimientos nuevos: solo los de hoy hacia atrás y el interés que se va pagando
    const dias = simular({ flujos, condiciones, reglas, hasta: f12 });
    const saldo = dias.find((d) => d.fecha === hoy)?.saldo ?? flujos.reduce((a, f) => a + f.importe, 0);
    const a = (fin: string) => {
      const gana = sumar(dias, hoy, fin).neto;
      return { gana, saldo: saldo + gana };
    };
    cuentas.push({ cuenta: cuenta.id, nombre: cuenta.d.nombre, saldo, a_6: a(f6), a_12: a(f12) });
  }
  const junto = (k: "a_6" | "a_12") => ({ gana: cuentas.reduce((a, c) => a + c[k].gana, 0), saldo: cuentas.reduce((a, c) => a + c[k].saldo, 0) });
  return { cuentas, a_6: junto("a_6"), a_12: junto("a_12"), estimado: true };
}

export interface Sugerencia {
  de: string;
  de_nombre: string;
  a: string;
  a_nombre: string;
  monto: number;
  /** % anual neto de retención del lugar a donde va. */
  tasa_neta: number;
  /** Lo que ganaría al mes con esa tasa (estimado). */
  al_mes: number;
}
export interface DondeConviene {
  /** Lo que vence en los próximos 30 días: se queda en las cuentas corrientes. */
  colchon: number;
  parado: { cuenta: string; nombre: string; clase: string; saldo: number; reserva: number; movible: number }[];
  espacios: { cuenta: string; nombre: string; tasa: number; tasa_neta: number; espacio: number | null; por: "tope" | "tramo" | "libre" }[];
  sugerencias: Sugerencia[];
  movible: number;
  ganancia_mensual: number;
  estimado: true;
}

/** El dinero que no rinde (efectivo y cuentas corrientes con saldo) frente al espacio que queda donde rinde más. Solo informa. */
export function dondeConviene(datos: Datos, hoy: string): DondeConviene {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  const rendimientos = new Map(rendimientosDelArea(datos, hoy).map((r) => [r.cuenta, r]));
  const vence = loQueVence(
    datos.cuotas.map((q) => ({ registro: q.id, fecha: q.d.fecha, monto: q.d.monto, moneda: q.d.moneda, concepto: q.d.concepto ?? "Cuota" })),
    datos.recurrentes.map((r) => ({ registro: r.id, nombre: r.d.nombre, siguiente_fecha: r.d.siguiente_fecha, monto: r.d.monto, moneda: r.d.moneda, estado: r.d.estado, termina: r.d.termina })),
    hoy,
    30,
  );
  const colchon = vence.filter((v) => (v.moneda ?? MXN) === MXN).reduce((a, v) => a + (v.monto ?? 0), 0);

  // lo que vence sale de lo corriente: ahí se paga; el efectivo se puede pasar entero
  let falta = colchon;
  const parado = datos.cuentas
    .filter((c) => c.d.moneda === MXN && (c.d.clase === "efectivo" || c.d.clase === "corriente") && !rendimientos.has(c.id) && (saldo.get(c.id) ?? 0) > 0)
    .sort((a, b) => (a.d.clase === b.d.clase ? (saldo.get(b.id) ?? 0) - (saldo.get(a.id) ?? 0) : a.d.clase === "corriente" ? -1 : 1))
    .map((c) => {
      const s = saldo.get(c.id) ?? 0;
      const reserva = c.d.clase === "corriente" ? Math.min(s, falta) : 0;
      falta -= reserva;
      return { cuenta: c.id, nombre: c.d.nombre, clase: c.d.clase, saldo: s, reserva, movible: s - reserva };
    });

  const espacios: DondeConviene["espacios"] = [];
  for (const r of rendimientos.values()) {
    if (r.moneda !== MXN) continue;
    const mejor = Math.max(...r.condicion.tramos.map((t) => t.tasa));
    if (!r.tramo || r.tramo.tasa !== mejor) continue;
    const delTramo = r.tramo.queda;
    const delTope = r.tope && !r.tope.excedido ? r.tope.queda : null;
    const espacio = delTramo === null ? delTope : delTope === null ? delTramo : Math.min(delTramo, delTope);
    if (espacio === 0) continue;
    const ret = r.condicion.retiene && r.retencion ? r.retencion.tasa : 0;
    espacios.push({ cuenta: r.cuenta, nombre: r.nombre, tasa: mejor, tasa_neta: Math.round((mejor - ret) * 10000) / 10000, espacio, por: delTope !== null && delTope === espacio ? "tope" : delTramo !== null ? "tramo" : "libre" });
  }
  espacios.sort((a, b) => b.tasa_neta - a.tasa_neta);

  const sugerencias: Sugerencia[] = [];
  // primero el efectivo; lo corriente, ya sin su colchón, solo si hace falta
  const libres = parado.map((p) => ({ ...p })).sort((a, b) => (a.clase === b.clase ? 0 : a.clase === "efectivo" ? -1 : 1));
  const huecos = espacios.map((e) => ({ ...e }));
  for (const h of huecos) {
    for (const p of libres) {
      if (p.movible <= 0 || (h.espacio !== null && h.espacio <= 0)) continue;
      const monto = h.espacio === null ? p.movible : Math.min(p.movible, h.espacio);
      p.movible -= monto;
      if (h.espacio !== null) h.espacio -= monto;
      sugerencias.push({ de: p.cuenta, de_nombre: p.nombre, a: h.cuenta, a_nombre: h.nombre, monto, tasa_neta: h.tasa_neta, al_mes: Math.round((monto * Math.round(h.tasa_neta * 10000)) / 1_000_000 / 12) });
    }
  }
  return {
    colchon,
    parado,
    espacios,
    sugerencias,
    movible: parado.reduce((a, p) => a + p.movible, 0),
    ganancia_mensual: sugerencias.reduce((a, s) => a + s.al_mes, 0),
    estimado: true,
  };
}
