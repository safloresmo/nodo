// Semanas cotizadas del IMSS, calculadas con lo que la persona capturó a mano. Puro: sin base, sin reloj (recibe «hoy»).
// No hay una sola cifra de ley aquí: las semanas que piden cada año son datos con fundamento y fuente (ver `ReglaDeSemanas`).
// Las dos constantes de abajo (la edad y los tres años de una laguna) son texto de la Ley del Seguro Social que no cambia por ejercicio.

const DIA = 86_400_000;
const num = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DIA);
const iso = (n: number): string => new Date(n * DIA).toISOString().slice(0, 10);
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const fechaEnLetras = (f: string): string => `${Number(f.slice(8))} de ${MESES[Number(f.slice(5, 7)) - 1]} de ${f.slice(0, 4)}`;

/** LSS arts. 154 y 162: la cesantía se pide desde los 60 años y la vejez desde los 65. */
export const EDAD_DE_CESANTIA = 60;
export const EDAD_DE_VEJEZ = 65;
/** LSS art. 151, fracción I: una interrupción de hasta tres años no quita las semanas anteriores. */
export const AÑOS_DE_LAGUNA = 3;
/** Una semana de diferencia se toma por un redondeo, no por un hueco: un día de más o de menos no es una discrepancia. */
export const TOLERANCIA_DE_SEMANAS = 1;
const AVISO = "Estimación con lo que capturaste y la Ley del Seguro Social vigente; no es asesoría. Lo oficial lo dice el IMSS.";

export type Regimen = "ley73" | "ley97";

export interface PeriodoDeEntrada {
  id: string;
  nombre: string;
  desde: string;
  /** null: sigue abierto, cuenta hasta hoy. */
  hasta: string | null;
}
export interface DatosDeConstancia {
  total: number | null;
  constancia_fecha: string | null;
  descontadas: number | null;
  reintegradas: number | null;
  regimen: Regimen | null;
  nacimiento: number | null;
}
export interface ReglaDeEntrada {
  id: string;
  regimen: Regimen;
  desde_ejercicio: number;
  hasta_ejercicio: number | null;
  semanas: number;
  fundamento: string | null;
  fuente: string | null;
  comprobada: string | null;
}

/** Lo que está mal en un periodo, o null si se puede guardar. */
export function problemaDePeriodo(p: { desde: string; hasta: string | null }, hoy: string): string | null {
  if (p.hasta !== null && p.hasta < p.desde) return "el periodo termina antes de empezar";
  if (p.desde > hoy) return "el periodo empieza después de hoy: solo se anotan semanas que ya pasaron";
  if (p.hasta !== null && p.hasta > hoy) return "el periodo termina después de hoy: déjalo abierto si sigues cotizando";
  return null;
}

type Rango = { a: number; b: number };
/** Los días que cubre un periodo; uno abierto llega hasta hoy. null si no cubre ninguno. */
function rango(p: { desde: string; hasta: string | null }, hoy: string): Rango | null {
  const a = num(p.desde);
  const b = Math.min(num(p.hasta ?? hoy), num(hoy));
  return b >= a ? { a, b } : null;
}

/** Las semanas de un periodo solo: sus días entre siete, sin redondear hacia arriba. */
export const semanasDeUnPeriodo = (p: { desde: string; hasta: string | null }, hoy: string): number => {
  const r = rango(p, hoy);
  return r ? Math.floor((r.b - r.a + 1) / 7) : 0;
};

interface Segmento extends Rango {
  id: string;
}

/** Una semana no cuenta dos veces: cada día es del periodo que empezó primero. */
function repartir(periodos: PeriodoDeEntrada[], hoy: string) {
  const validos = periodos
    .map((p) => ({ p, r: rango(p, hoy) }))
    .filter((x): x is { p: PeriodoDeEntrada; r: Rango } => x.r !== null)
    .sort((x, y) => x.r.a - y.r.a || x.r.b - y.r.b || (x.p.id < y.p.id ? -1 : 1));
  const segmentos: Segmento[] = [];
  const propios = new Map<string, { dias: number; encimados: number }>();
  let hasta = Number.NEGATIVE_INFINITY;
  for (const { p, r } of validos) {
    const ini = Math.max(r.a, hasta + 1);
    const nuevos = r.b >= ini ? r.b - ini + 1 : 0;
    if (nuevos > 0) {
      segmentos.push({ id: p.id, a: ini, b: r.b });
      hasta = r.b;
    }
    propios.set(p.id, { dias: nuevos, encimados: r.b - r.a + 1 - nuevos });
  }
  const dias = segmentos.reduce((x, s) => x + (s.b - s.a + 1), 0);
  // las semanas de cada periodo suman exactamente las del total: lo que sobra va a quien tiene más días sueltos
  const total = Math.floor(dias / 7);
  const semanas = new Map<string, number>();
  for (const [id, v] of propios) semanas.set(id, Math.floor(v.dias / 7));
  let resto = total - [...semanas.values()].reduce((x, n) => x + n, 0);
  const porSueltos = [...propios].filter(([, v]) => v.dias % 7 > 0).sort(([, x], [, y]) => (y.dias % 7) - (x.dias % 7));
  for (const [id] of porSueltos) {
    if (resto <= 0) break;
    semanas.set(id, semanas.get(id)! + 1);
    resto--;
  }
  return { validos: validos.map((v) => v.p), segmentos, propios, semanas, dias, total };
}

const semanasEnSegmentos = (segmentos: Segmento[], desde: number, hasta: number): number =>
  Math.floor(segmentos.reduce((x, s) => x + Math.max(0, Math.min(s.b, hasta) - Math.max(s.a, desde) + 1), 0) / 7);

/** Las semanas de todos los periodos, sin contar dos veces lo que se enciman. */
export const semanasTotales = (periodos: PeriodoDeEntrada[], hoy: string): number => repartir(periodos, hoy).total;

export interface Laguna {
  desde: string;
  hasta: string;
  dias: number;
  semanas: number;
  antes: string | null;
  despues: string | null;
  /** Sin cotizar todavía: corre hasta hoy. */
  sigue: boolean;
  /** Pasó de tres años entre un periodo y el siguiente. */
  pasa_de_tres_anios: boolean;
}

function lagunasDe(segmentos: Segmento[], nombres: Map<string, string>, hoy: string): Laguna[] {
  const salida: Laguna[] = [];
  const h = num(hoy);
  for (let i = 0; i < segmentos.length; i++) {
    const s = segmentos[i]!;
    const sig = segmentos[i + 1];
    const a = s.b + 1;
    const b = sig ? sig.a - 1 : h;
    const dias = b - a + 1;
    if (dias < 7) continue;
    const d = new Date(a * DIA);
    const mas3 = Date.UTC(d.getUTCFullYear() + AÑOS_DE_LAGUNA, d.getUTCMonth(), d.getUTCDate()) / DIA;
    salida.push({ desde: iso(a), hasta: iso(b), dias, semanas: Math.floor(dias / 7), antes: nombres.get(s.id) ?? null, despues: sig ? (nombres.get(sig.id) ?? null) : null, sigue: !sig, pasa_de_tres_anios: !!sig && b + 1 > mas3 });
  }
  return salida;
}

/** Un año en 52 casillas de siete días: el carácter es el periodo (0-9, a-z), «.» sin cotizar y «_» lo que aún no pasa. */
const LETRAS = "0123456789abcdefghijklmnopqrstuvwxyz";
function tejidoDe(segmentos: Segmento[], indice: Map<string, number>, hoy: string) {
  if (!segmentos.length) return [];
  const h = num(hoy);
  const primero = new Date(segmentos[0]!.a * DIA).getUTCFullYear();
  const ultimo = Number(hoy.slice(0, 4));
  const salida: { anio: number; semanas: number; casillas: string }[] = [];
  for (let y = primero; y <= ultimo; y++) {
    const enero = Date.UTC(y, 0, 1) / DIA;
    let casillas = "";
    let llenas = 0;
    for (let i = 0; i < 52; i++) {
      const c0 = enero + 7 * i;
      if (c0 > h) {
        casillas += "_";
        continue;
      }
      const c1 = c0 + 6;
      const por = new Map<string, number>();
      for (const s of segmentos) {
        const n = Math.min(s.b, c1) - Math.max(s.a, c0) + 1;
        if (n > 0) por.set(s.id, (por.get(s.id) ?? 0) + n);
      }
      let mejor: [string, number] | null = null;
      for (const e of por) if (!mejor || e[1] > mejor[1]) mejor = e;
      if (mejor && mejor[1] >= 4) {
        casillas += LETRAS[indice.get(mejor[0])! % LETRAS.length];
        llenas++;
      } else casillas += ".";
    }
    salida.push({ anio: y, semanas: llenas, casillas });
  }
  return salida;
}

/** La regla que rige en un ejercicio: ninguna si ese año no tiene una propia. Nunca se usa la de otro año. */
export function reglaDe(reglas: ReglaDeEntrada[], regimen: Regimen, ejercicio: number): ReglaDeEntrada | null {
  return reglas.filter((r) => r.regimen === regimen && r.desde_ejercicio <= ejercicio && (r.hasta_ejercicio === null || ejercicio <= r.hasta_ejercicio)).sort((x, y) => y.desde_ejercicio - x.desde_ejercicio)[0] ?? null;
}

/** El problema de una regla nueva: se pisaría con otra del mismo régimen. */
export function reglaPisada(reglas: ReglaDeEntrada[], nueva: { regimen: Regimen; desde_ejercicio: number; hasta_ejercicio: number | null }): ReglaDeEntrada | null {
  const fin = nueva.hasta_ejercicio ?? Number.POSITIVE_INFINITY;
  return reglas.find((r) => r.regimen === nueva.regimen && r.desde_ejercicio <= fin && nueva.desde_ejercicio <= (r.hasta_ejercicio ?? Number.POSITIVE_INFINITY)) ?? null;
}

export interface LecturaDeSemanas {
  hoy: string;
  estimado: true;
  aviso: string;
  /** Sin periodos ni constancia: no hay nada que calcular. */
  vacio: boolean;
  periodos: { id: string; nombre: string; desde: string; hasta: string | null; abierto: boolean; semanas: number; dias_encimados: number; indice: number }[];
  /** Lo que suman los periodos anotados, sin contar dos veces lo encimado. */
  nodo: { semanas: number; a_la_fecha_de_la_constancia: number | null };
  constancia: { total: number; fecha: string; descontadas: number; reintegradas: number } | null;
  /** Lo que lleva la persona para pensionarse: el número de la constancia (que ya es neto de lo descontado) más lo anotado después de su fecha o, sin ella, lo anotado menos lo descontado y no reintegrado. */
  llevas: number | null;
  llevas_de: "constancia" | "periodos" | null;
  descontadas_netas: number;
  comparacion: { constancia: number; equivalente: number; descontadas_netas: number; nodo: number; diferencia: number; cuadra: boolean; sentido: "igual" | "nodo_suma_mas" | "constancia_suma_mas" } | null;
  /** Para pedir una aclaración: solo cuando lo anotado suma más que la constancia. Sin nombre, CURP ni número de seguro. */
  mensaje_para_el_imss: string | null;
  regimen: Regimen | null;
  nacimiento: number | null;
  edad: number | null;
  /** El ejercicio con el que se miden las semanas: el año en que cumple 60, o este si ya los cumplió. */
  ejercicio_de_referencia: number | null;
  anio_de_los_60: number | null;
  requeridas: { semanas: number; ejercicio: number; fundamento: string | null; fuente: string | null; comprobada: string | null } | null;
  /** Lo que falta para poder calcular, dicho con todas sus letras. */
  falta: string[];
  faltan: number | null;
  sobran: number | null;
  completas: boolean;
  cuando: { anio: number; fecha: string; requeridas: number } | { falta_regla: number } | null;
  siguiente_anio: { ejercicio: number; semanas: number | null; las_cumples: boolean | null } | null;
  por_ejercicio: { ejercicio: number; semanas: number | null; actual: boolean }[];
  lagunas: Laguna[];
  tejido: { anio: number; semanas: number; casillas: string }[];
  avisos: string[];
}

/** El mensaje para el IMSS con lo que la persona anotó. No lleva datos personales: los agrega quien lo envía. */
function mensajeDeAclaracion(constancia: number, descontadas: number, fecha: string, nodo: number, periodos: PeriodoDeEntrada[]): string {
  const equivalente = constancia + descontadas;
  const lista = periodos
    .filter((p) => p.desde <= fecha)
    .sort((x, y) => (x.desde < y.desde ? -1 : 1))
    .map((p) => `- ${p.nombre}: del ${fechaEnLetras(p.desde)} ${p.hasta === null ? "a la fecha" : `al ${fechaEnLetras(p.hasta)}`}`);
  return [
    descontadas > 0
      ? `Mi constancia de semanas cotizadas del ${fechaEnLetras(fecha)} reconoce ${constancia} semanas. Con las ${descontadas} semanas descontadas por retiro de desempleo que aún no he reintegrado, equivale a ${equivalente}, pero según mis registros suman ${nodo}. Me faltarían ${nodo - equivalente}.`
      : `Mi constancia de semanas cotizadas del ${fechaEnLetras(fecha)} reconoce ${constancia} semanas, pero según mis registros suman ${nodo}. Me faltarían ${nodo - constancia}.`,
    "",
    "Trabajé en estos periodos:",
    ...lista,
    "",
    "Pido que revisen mi historial y me digan qué periodos no aparecen. Puedo presentar recibos de nómina, contrato o estados de cuenta.",
  ].join("\n");
}

export function lecturaDeSemanas(entrada: { periodos: PeriodoDeEntrada[]; datos: DatosDeConstancia | null; reglas: ReglaDeEntrada[] }, hoy: string): LecturaDeSemanas {
  const { periodos, reglas } = entrada;
  const d = entrada.datos;
  const avisos: string[] = [];
  const rep = repartir(periodos, hoy);
  const indice = new Map(rep.validos.map((p, i) => [p.id, i]));
  const nombres = new Map(periodos.map((p) => [p.id, p.nombre]));
  const hoyAnio = Number(hoy.slice(0, 4));

  const constancia = d && d.total !== null && d.constancia_fecha ? { total: d.total, fecha: d.constancia_fecha, descontadas: d.descontadas ?? 0, reintegradas: d.reintegradas ?? 0 } : null;
  if (d && (d.total !== null) !== (d.constancia_fecha !== null)) avisos.push("la constancia necesita las semanas y su fecha juntas: sin una de las dos no se compara");

  // lo descontado por desempleo: lo reintegrado nunca pasa de lo descontado, y lo descontado nunca deja menos de cero
  const descontadas = d?.descontadas ?? 0;
  const reintegradas = Math.min(d?.reintegradas ?? 0, descontadas);
  if ((d?.reintegradas ?? 0) > descontadas) avisos.push("hay más semanas reintegradas que descontadas: solo cuentan las que se descontaron");
  const descontadasNetas = descontadas - reintegradas;

  const delNodo = rep.total;
  let llevas: number | null = null;
  let llevasDe: LecturaDeSemanas["llevas_de"] = null;
  if (constancia) {
    // el número de la constancia ya viene neto de lo descontado por desempleo: no se resta otra vez
    llevas = constancia.total + semanasEnSegmentos(rep.segmentos, num(constancia.fecha) + 1, num(hoy));
    llevasDe = "constancia";
  } else if (periodos.length) {
    // lo anotado es bruto: aquí sí se resta lo descontado y no reintegrado
    if (descontadasNetas > delNodo) avisos.push("las semanas descontadas son más que las que llevas: se toman como cero");
    llevas = Math.max(0, delNodo - descontadasNetas);
    llevasDe = "periodos";
  }

  const nodoALaFecha = constancia ? semanasEnSegmentos(rep.segmentos, Number.NEGATIVE_INFINITY, num(constancia.fecha)) : null;
  let comparacion: LecturaDeSemanas["comparacion"] = null;
  let mensaje: string | null = null;
  if (constancia && periodos.length) {
    // los periodos son brutos y el número de la constancia es neto: se compara lo anotado contra el total más lo descontado
    const equivalente = constancia.total + descontadasNetas;
    const diferencia = equivalente - nodoALaFecha!;
    const cuadra = Math.abs(diferencia) <= TOLERANCIA_DE_SEMANAS;
    comparacion = { constancia: constancia.total, equivalente, descontadas_netas: descontadasNetas, nodo: nodoALaFecha!, diferencia, cuadra, sentido: cuadra ? "igual" : diferencia < 0 ? "nodo_suma_mas" : "constancia_suma_mas" };
    if (!cuadra && diferencia < 0) mensaje = mensajeDeAclaracion(constancia.total, descontadasNetas, constancia.fecha, nodoALaFecha!, periodos);
  }

  const regimen = d?.regimen ?? null;
  const nacimiento = d?.nacimiento ?? null;
  const anioDe60 = nacimiento === null ? null : nacimiento + EDAD_DE_CESANTIA;
  const referencia = anioDe60 === null ? hoyAnio : Math.max(anioDe60, hoyAnio);
  const falta: string[] = [];
  let requeridas: LecturaDeSemanas["requeridas"] = null;
  if (regimen === null) falta.push("tu régimen (Ley 73 o Ley 97) para saber cuántas semanas te piden");
  else {
    const r = reglaDe(reglas, regimen, referencia);
    if (r) requeridas = { semanas: r.semanas, ejercicio: referencia, fundamento: r.fundamento, fuente: r.fuente, comprobada: r.comprobada };
    else falta.push(`la regla de ${referencia} para ${regimen === "ley97" ? "la Ley 97" : "la Ley 73"}: nadie ha anotado cuántas semanas se piden ese año`);
  }
  if (nacimiento === null) falta.push("tu año de nacimiento, para medir con el año en que cumples 60");

  const faltan = requeridas && llevas !== null ? Math.max(0, requeridas.semanas - llevas) : null;
  const sobran = requeridas && llevas !== null ? Math.max(0, llevas - requeridas.semanas) : null;
  const completas = requeridas !== null && llevas !== null && llevas >= requeridas.semanas;

  let cuando: LecturaDeSemanas["cuando"] = null;
  if (regimen && llevas !== null) {
    for (let y = referencia; y < referencia + 80; y++) {
      const r = reglaDe(reglas, regimen, y);
      if (!r) {
        cuando = { falta_regla: y };
        break;
      }
      const fecha = iso(num(hoy) + 7 * Math.max(0, r.semanas - llevas));
      if (Number(fecha.slice(0, 4)) <= y) {
        cuando = { anio: y, fecha, requeridas: r.semanas };
        break;
      }
    }
  }

  let siguiente: LecturaDeSemanas["siguiente_anio"] = null;
  if (regimen && completas) {
    const r = reglaDe(reglas, regimen, referencia + 1);
    siguiente = { ejercicio: referencia + 1, semanas: r?.semanas ?? null, las_cumples: r ? llevas! >= r.semanas : null };
  }

  const ultimo = Math.max(referencia, hoyAnio + 5);
  const porEjercicio: LecturaDeSemanas["por_ejercicio"] = [];
  if (regimen) for (let y = hoyAnio; y <= Math.min(ultimo, hoyAnio + 12); y++) porEjercicio.push({ ejercicio: y, semanas: reglaDe(reglas, regimen, y)?.semanas ?? null, actual: y === referencia });

  const encimadas = [...rep.propios].filter(([, v]) => v.encimados > 0).length;
  if (encimadas) avisos.push(encimadas === 1 ? "un periodo se encima con otro: los días repetidos se cuentan una sola vez" : `${encimadas} periodos se enciman con otros: los días repetidos se cuentan una sola vez`);

  return {
    hoy,
    estimado: true,
    aviso: AVISO,
    vacio: periodos.length === 0 && !constancia,
    periodos: periodos
      .map((p) => ({ id: p.id, nombre: p.nombre, desde: p.desde, hasta: p.hasta, abierto: p.hasta === null, semanas: rep.semanas.get(p.id) ?? 0, dias_encimados: rep.propios.get(p.id)?.encimados ?? 0, indice: indice.get(p.id) ?? -1 }))
      .sort((x, y) => (x.desde < y.desde ? -1 : x.desde > y.desde ? 1 : x.id < y.id ? -1 : 1)),
    nodo: { semanas: delNodo, a_la_fecha_de_la_constancia: nodoALaFecha },
    constancia,
    llevas,
    llevas_de: llevasDe,
    descontadas_netas: descontadasNetas,
    comparacion,
    mensaje_para_el_imss: mensaje,
    regimen,
    nacimiento,
    edad: nacimiento === null ? null : hoyAnio - nacimiento,
    ejercicio_de_referencia: referencia,
    anio_de_los_60: anioDe60,
    requeridas,
    falta,
    faltan,
    sobran,
    completas,
    cuando,
    siguiente_anio: siguiente,
    por_ejercicio: porEjercicio,
    lagunas: lagunasDe(rep.segmentos, nombres, hoy),
    tejido: tejidoDe(rep.segmentos, indice, hoy),
    avisos,
  };
}
