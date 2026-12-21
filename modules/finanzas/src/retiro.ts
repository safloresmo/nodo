import { redondeoMitad } from "@nodo/core";
import { sumarDias } from "./calculos.ts";
import type { Datos } from "./leer.ts";

// Lo que se lee de las cuentas de retiro: aportado (propio y de terceros), valor, rendimiento y lo deducible contra su tope.
// Puro y siempre estimado: nada de esto se guarda. Las reglas (topes y UMA) son datos del área con vigencia por ejercicio;
// aquí no hay una sola cifra legal. Las aportaciones de terceros no son movimientos (no salen de ninguna cuenta del dueño):
// suben lo aportado, y el valor lo dice el estado de cuenta capturado.

const DIAS_PARA_ANUALIZAR = 30;
const DIAS_DE_VALOR_VIEJO = 60;
const AVISO = "Estimación con lo capturado; no es asesoría fiscal. La deducibilidad y el tope dependen de tu declaración y de lo que diga la ley vigente.";

const dias = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const porcentaje = (parte: number, todo: number) => (todo > 0 ? redondeoMitad((parte * 10000) / todo) / 100 : null);

export interface Tope {
  /** El menor de los límites definidos; null si falta algo para calcularlo (nunca se inventa). */
  tope: number | null;
  desde_ejercicio: number | null;
  fundamento: string | null;
  fuente: string | null;
  porcentaje: { porcentaje: number; base: number; importe: number } | null;
  monto: number | null;
  umas: { umas: number; uma: number; importe: number } | null;
  falta: string[];
}

/** Lo que terceros (patrón, gobierno, nómina) aportaron a una cuenta hasta una fecha: no es un movimiento, pero cuenta como aportado. */
export const deTerceros = (datos: Datos, cuenta: string, hasta = "9999-12-31"): number =>
  datos.aportaciones_retiro.filter((a) => a.d.cuenta === cuenta && a.d.origen !== "propia" && a.d.fecha <= hasta).reduce((x, a) => x + a.d.monto, 0) +
  // el fondo de ahorro de nómina de un empleo es de la misma naturaleza: lo pone el recibo, no sale de ninguna cuenta del dueño
  (datos.fondos ?? []).filter((f) => f.cuenta === cuenta && f.fecha <= hasta).reduce((x, f) => x + f.monto, 0);

/** Los ingresos «ganado» del ejercicio hasta hoy, con su bruto si lo tienen; null si no hay ninguno. */
export function ingresosDelEjercicio(datos: Datos, ejercicio: number, hoy: string): number | null {
  const propios = datos.movimientos.filter((m) => m.d.clase === "ingreso" && m.d.moneda === "MXN" && (m.d.procedencia ?? "").trim().toLowerCase() === "ganado" && m.d.fecha.startsWith(`${ejercicio}-`) && m.d.fecha <= hoy);
  return propios.length ? propios.reduce((a, m) => a + (m.d.bruto ?? m.d.importe), 0) : null;
}

/** El tope de un régimen en un ejercicio: la regla con «desde_ejercicio» más reciente que no pasa de él. */
export function topeDe(datos: Datos, regimen: string, ejercicio: number, hoy: string, ingresos?: number): Tope {
  const vacio: Tope = { tope: null, desde_ejercicio: null, fundamento: null, fuente: null, porcentaje: null, monto: null, umas: null, falta: [] };
  const regla = datos.topes_de_retiro
    .filter((t) => t.d.regimen === regimen && t.d.desde_ejercicio <= ejercicio)
    .sort((a, b) => b.d.desde_ejercicio - a.d.desde_ejercicio)[0]?.d;
  if (!regla) return { ...vacio, falta: [`un tope para este régimen que rija en ${ejercicio} («fijar_tope_de_retiro»)`] };
  const salida: Tope = { ...vacio, desde_ejercicio: regla.desde_ejercicio, fundamento: regla.fundamento, fuente: regla.fuente, monto: regla.monto };
  const limites: number[] = [];
  if (regla.monto !== null) limites.push(regla.monto);
  if (regla.porcentaje !== null) {
    const base = ingresos ?? ingresosDelEjercicio(datos, ejercicio, hoy);
    if (base === null) salida.falta.push(`ingresos con procedencia «ganado» en ${ejercicio}, o manda «ingresos», para el ${regla.porcentaje} % del tope`);
    else {
      const importe = Number((BigInt(base) * BigInt(Math.round(regla.porcentaje * 10000))) / 1_000_000n);
      salida.porcentaje = { porcentaje: regla.porcentaje, base, importe };
      limites.push(importe);
    }
  }
  if (regla.umas !== null) {
    const uma = datos.umas.find((u) => u.d.ejercicio === ejercicio)?.d.valor_anual;
    if (uma === undefined) salida.falta.push(`la UMA de ${ejercicio} («fijar_uma»)`);
    else {
      const importe = Number((BigInt(uma) * BigInt(Math.round(regla.umas * 10000))) / 10000n);
      salida.umas = { umas: regla.umas, uma, importe };
      limites.push(importe);
    }
  }
  if (salida.falta.length === 0 && limites.length) salida.tope = Math.min(...limites);
  return salida;
}

export interface CuentaDeRetiro {
  cuenta: string;
  nombre: string;
  banco: string | null;
  moneda: string;
  tipo: string | null;
  regimen: string | null;
  regimen_id: string | null;
  retiro_desde: { fecha: string; dias_faltan: number; ya_puedes: boolean } | null;
  aportado: { todo: number; propio: number; terceros: number; obligatoria: number; patronal: number; gobierno: number };
  valor: number | null;
  valor_al: string | null;
  desactualizado: boolean;
  rendimiento: number | null;
  rendimiento_pct: number | null;
  /** Una Afore sin aportaciones de patrón ni gobierno: lo aportado está incompleto y no hay rendimiento. */
  aportado_incompleto: boolean;
  /** Simple: el rendimiento entre el capital-año aportado, sin capitalizar. */
  rendimiento_anualizado_pct: number | null;
  desglose: { subcuenta: string; valor: number; fecha: string }[];
  /** Cada valor anotado contra lo aportado hasta su fecha: lo que separa a los dos es el rendimiento. */
  serie: { fecha: string; valor: number; aportado: number }[];
}

export interface DeducibleDeRegimen {
  regimen: string | null;
  nombre: string;
  aportado: number;
  tope: Tope;
  queda: number | null;
  excedido: boolean | null;
}

export interface LecturaDeRetiro {
  hoy: string;
  ejercicio: number;
  estimado: true;
  cuentas: CuentaDeRetiro[];
  por_moneda: Record<string, { aportado: number; valor: number; rendimiento: number; sin_valor: number }>;
  deducibles: DeducibleDeRegimen[];
  ejercicios_con_aportaciones: number[];
  avisos: string[];
  aviso: string;
}

/** Cada cuenta de clase «retiro» con lo aportado, su valor y su rendimiento, y lo deducible del ejercicio contra el tope de su régimen. */
export function lecturaDeRetiro(datos: Datos, hoy: string, opciones: { ejercicio?: number; ingresos?: number; cuenta?: string } = {}): LecturaDeRetiro {
  const ejercicio = opciones.ejercicio ?? Number(hoy.slice(0, 4));
  const avisos: string[] = [];
  const nombreDe = new Map(datos.regimenes_de_retiro.map((r) => [r.id, r.d.nombre]));
  const retiro = datos.cuentas.filter((c) => c.d.clase === "retiro" && (!opciones.cuenta || c.id === opciones.cuenta));

  const cuentas = retiro
    .map((c): CuentaDeRetiro => {
      const movs = datos.movimientos.filter((m) => m.d.cuenta === c.id);
      const externas = datos.aportaciones_retiro.filter((a) => a.d.cuenta === c.id && a.d.origen !== "propia");
      const suma = (origen: string) => externas.filter((a) => a.d.origen === origen).reduce((x, a) => x + a.d.monto, 0);
      const propio = movs.reduce((x, m) => x + m.d.importe, 0);
      const terceros = externas.reduce((x, a) => x + a.d.monto, 0);
      const total = propio + terceros;
      const ultimo = datos.valuaciones.filter((v) => v.d.cuenta === c.id && v.d.fecha <= hoy).reduce<{ fecha: string; valor: number } | null>((a, v) => (a === null || v.d.fecha >= a.fecha ? v.d : a), null);
      // una Afore sin lo que ponen patrón y gobierno: el valor contra lo propio no es rendimiento, así que no se calcula
      const incompleto = sinLoObligatorio(datos, c);
      const rendimiento = ultimo && !incompleto ? ultimo.valor - total : null;

      // capital-año: cada aportación (o retiro) pesa por los días que lleva hasta la fecha del valor
      let anualizado: number | null = null;
      if (ultimo && rendimiento !== null) {
        const flujos = [...movs.map((m) => ({ fecha: m.d.fecha, monto: m.d.importe })), ...externas.map((a) => ({ fecha: a.d.fecha, monto: a.d.monto }))];
        const capitalDias = flujos.reduce((x, f) => x + f.monto * Math.max(0, dias(ultimo.fecha, f.fecha)), 0);
        const dineroDias = flujos.reduce((x, f) => x + Math.abs(f.monto), 0);
        if (capitalDias > 0 && dineroDias > 0 && capitalDias / dineroDias >= DIAS_PARA_ANUALIZAR) anualizado = Math.round(((rendimiento * 365) / capitalDias) * 10000) / 100;
      }
      const porSubcuenta = new Map<string, { fecha: string; valor: number }>();
      for (const v of datos.subvalores.filter((x) => x.d.cuenta === c.id && x.d.fecha <= hoy)) {
        const k = v.d.subcuenta!.trim();
        const previo = porSubcuenta.get(k);
        if (!previo || v.d.fecha >= previo.fecha) porSubcuenta.set(k, { fecha: v.d.fecha, valor: v.d.valor });
      }
      const desde = c.d.retiro_desde ?? null;
      if (ultimo && incompleto) avisos.push(`«${c.d.nombre}»: faltan las aportaciones de tu patrón y del gobierno (vienen en tu estado de cuenta); sin ellas no se puede saber cuánto es rendimiento.`);
      if (!ultimo) avisos.push(`«${c.d.nombre}» no tiene un valor anotado: anota el de tu último estado de cuenta con «capturar_valor»; el rendimiento sale de ahí.`);
      else if (sumarDias(ultimo.fecha, DIAS_DE_VALOR_VIEJO) < hoy) avisos.push(`el valor de «${c.d.nombre}» es del ${ultimo.fecha}: anota uno más reciente.`);
      return {
        cuenta: c.id,
        nombre: c.d.nombre,
        banco: c.d.banco,
        moneda: c.d.moneda,
        tipo: c.d.retiro_tipo ?? null,
        regimen: c.d.regimen ? (nombreDe.get(c.d.regimen) ?? null) : null,
        regimen_id: c.d.regimen ?? null,
        retiro_desde: desde ? { fecha: desde, dias_faltan: Math.max(0, dias(desde, hoy)), ya_puedes: desde <= hoy } : null,
        aportado: { todo: total, propio, terceros, obligatoria: suma("obligatoria"), patronal: suma("patronal"), gobierno: suma("gobierno") },
        valor: ultimo?.valor ?? null,
        valor_al: ultimo?.fecha ?? null,
        desactualizado: !ultimo || sumarDias(ultimo.fecha, DIAS_DE_VALOR_VIEJO) < hoy,
        rendimiento,
        aportado_incompleto: incompleto,
        rendimiento_pct: rendimiento !== null ? porcentaje(rendimiento, total) : null,
        rendimiento_anualizado_pct: anualizado,
        serie: datos.valuaciones
          .filter((v) => v.d.cuenta === c.id && v.d.fecha <= hoy)
          .sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : 1))
          .map((v) => ({ fecha: v.d.fecha, valor: v.d.valor, aportado: movs.filter((m) => m.d.fecha <= v.d.fecha).reduce((x, m) => x + m.d.importe, 0) + deTerceros(datos, c.id, v.d.fecha) })),
        desglose: [...porSubcuenta].map(([subcuenta, v]) => ({ subcuenta, valor: v.valor, fecha: v.fecha })).sort((a, b) => (a.subcuenta < b.subcuenta ? -1 : 1)),
      };
    })
    .sort((a, b) => b.aportado.todo - a.aportado.todo || (a.nombre < b.nombre ? -1 : 1));

  const por_moneda: LecturaDeRetiro["por_moneda"] = {};
  for (const c of cuentas) {
    const t = (por_moneda[c.moneda] ??= { aportado: 0, valor: 0, rendimiento: 0, sin_valor: 0 });
    t.aportado += c.aportado.todo;
    if (c.valor === null) t.sin_valor++;
    else {
      t.valor += c.valor;
      t.rendimiento += c.rendimiento!;
    }
  }

  // lo deducible, por régimen: el tope de cada uno se compara con la suma de lo aportado en todas sus cuentas (también al pedir una sola)
  const delEjercicio = datos.aportaciones_retiro.filter((a) => a.d.deducible === true && a.d.ejercicio === ejercicio);
  const grupos = new Map<string | null, number>();
  for (const a of delEjercicio) {
    const cuenta = datos.cuentas.find((c) => c.id === a.d.cuenta);
    if (!cuenta) continue;
    if (cuenta.d.moneda !== "MXN") {
      avisos.push(`una aportación deducible de «${cuenta.d.nombre}» es en ${cuenta.d.moneda}: los topes son en pesos y no se compara.`);
      continue;
    }
    const k = cuenta.d.regimen ?? null;
    grupos.set(k, (grupos.get(k) ?? 0) + a.d.monto);
  }
  const deducibles = [...grupos].map(([regimen, aportado]): DeducibleDeRegimen => {
    const nombre = regimen ? (nombreDe.get(regimen) ?? "Sin nombre") : "Sin régimen";
    if (!regimen) {
      avisos.push("hay aportaciones deducibles en cuentas sin régimen: asigna el régimen con «definir_retiro» para compararlas con un tope.");
      return { regimen, nombre, aportado, tope: { tope: null, desde_ejercicio: null, fundamento: null, fuente: null, porcentaje: null, monto: null, umas: null, falta: ["la cuenta no tiene régimen"] }, queda: null, excedido: null };
    }
    const tope = topeDe(datos, regimen, ejercicio, hoy, opciones.ingresos);
    for (const f of tope.falta) avisos.push(`${nombre}: para el tope de ${ejercicio} falta ${f}`);
    return { regimen, nombre, aportado, tope, queda: tope.tope === null ? null : Math.max(0, tope.tope - aportado), excedido: tope.tope === null ? null : aportado > tope.tope };
  }).sort((a, b) => (a.nombre < b.nombre ? -1 : 1));

  const ejercicios = [...new Set(datos.aportaciones_retiro.filter((a) => a.d.deducible === true).map((a) => a.d.ejercicio))].sort((a, b) => b - a);
  return { hoy, ejercicio, estimado: true, cuentas, por_moneda, deducibles, ejercicios_con_aportaciones: ejercicios, avisos, aviso: AVISO };
}

/** Una Afore recibe sobre todo lo de patrón y gobierno: si no hay ninguna de esas aportaciones anotada, lo aportado no está completo. */
export function sinLoObligatorio(datos: Datos, c: { id: string; d: { clase: string; retiro_tipo?: string | null } }): boolean {
  return c.d.clase === "retiro" && c.d.retiro_tipo === "afore" && !datos.aportaciones_retiro.some((a) => a.d.cuenta === c.id && a.d.origen !== "propia");
}
