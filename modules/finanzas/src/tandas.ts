// Tandas: un grupo pone la misma cantidad en cada turno y, en cada turno, una persona se lleva todo. Reglas puras, sin base ni reloj:
// `hoy` llega como argumento y todo el dinero va en centavos enteros.
//
// El dinero de una tanda no es ingreso ni gasto: se aparta y regresa. Cada tanda tiene una cuenta de contraparte (clase «préstamo») y todo lo que
// entra o sale de las cuentas de la persona se anota como un traspaso contra ella. Su saldo es «lo que la tanda te debe» mientras es positivo
// (lo que pusiste antes de cobrar) y «lo que debes a la tanda» cuando es negativo (lo que falta por poner después de cobrar, o lo que juntas de otros).
// Así el patrimonio no cambia con ninguna de las dos cosas y el dinero de otros no cuenta como libre.
import { mesesDespues, siguienteFecha, sumarDias } from "./calculos.ts";

export const ROLES_DE_TANDA = ["participo", "organizo"] as const;
export const FRECUENCIAS_DE_TANDA = ["semanal", "quincenal", "mensual"] as const;
export type RolDeTanda = (typeof ROLES_DE_TANDA)[number];
export type FrecuenciaDeTanda = (typeof FRECUENCIAS_DE_TANDA)[number];

export const MAX_LUGARES = 60;

export interface DatosDeTanda {
  nombre: string;
  rol: RolDeTanda;
  /** Centavos que pone cada número en cada turno. */
  aportacion: number;
  frecuencia: FrecuenciaDeTanda;
  /** El día del primer turno. */
  primera_fecha: string;
  /** La cuenta de contraparte: el saldo de la tanda. */
  cuenta: string;
  /** Quien la organiza, cuando no eres tú. */
  organiza?: string | null;
  /** La cuenta de la que sueles poner o a la que llega lo que juntas. */
  cuenta_pago?: string | null;
}
export interface LugarDeTanda {
  id: string;
  nombre: string;
  numero: number;
  tuyo: boolean;
  /** El día en que se entregó (o cobraste) el turno; null mientras no. */
  entregado: string | null;
  /** Lo que se entregó o cobró de verdad, en centavos. */
  entregado_monto?: number | null;
  entrega_operacion?: string | null;
}
export interface PagoDeTanda {
  lugar: string;
  turno: number;
  fecha: string;
  monto: number;
}

// ---------------------------------------------------------------- fechas

/** El primer turno de una tanda quincenal cae el 15 o el último día del mes: así se alternan sin saltos. */
export function primeraFechaValida(frecuencia: FrecuenciaDeTanda, primera: string): string | null {
  if (frecuencia !== "quincenal") return null;
  const dia = Number(primera.slice(8));
  const ultimo = Number(sumarDias(mesesDespues(`${primera.slice(0, 7)}-01`, 1), -1).slice(8));
  return dia === 15 || dia === ultimo ? null : "una tanda quincenal empieza el 15 o el último día del mes";
}

/** El día de cada turno: semanal cada 7 días; quincenal el 15 y el último día; mensual el mismo día (el 31 cae el último en un mes corto). */
export function fechasDeTurnos(frecuencia: FrecuenciaDeTanda, primera: string, n: number): string[] {
  const fechas: string[] = [];
  const dia = Number(primera.slice(8));
  for (let k = 0; k < n; k++) {
    if (k === 0) fechas.push(primera);
    else if (frecuencia === "semanal") fechas.push(sumarDias(fechas[k - 1]!, 7));
    else if (frecuencia === "quincenal") fechas.push(siguienteFecha(fechas[k - 1]!, "quincenal"));
    else fechas.push(mesesDespues(primera, k, dia));
  }
  return fechas;
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** «viernes 25»: el día de la semana y el del mes. */
export const diaCorto = (f: string): string => `${DIAS[new Date(`${f}T00:00:00Z`).getUTCDay()]} ${Number(f.slice(8))}`;

export const pozoDeTanda = (aportacion: number, lugares: number): number => aportacion * lugares;

/** El mensaje para quien se atrasó. Nodo no lo manda: la persona lo copia y lo envía como quiera. */
export function mensajeDeCobro(nombre: string, resta: number, fecha: string): string {
  const pesos = (resta / 100).toLocaleString("en-US", { minimumFractionDigits: resta % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
  return `Hola, ${nombre}. Falta tu parte de la tanda, $${pesos}, para el ${diaCorto(fecha)}. Gracias.`;
}

// ---------------------------------------------------------------- lectura

export type EstadoDeCelda = "a_tiempo" | "tarde" | "falta" | "parcial" | "no_toca";
export interface CeldaDePago {
  turno: number;
  estado: EstadoDeCelda;
  pagado: number;
  resta: number;
  /** El día del último pago de esa celda, si hay alguno. */
  fecha: string | null;
}
export interface FilaDeMatriz {
  lugar: string;
  nombre: string;
  numero: number;
  tuyo: boolean;
  celdas: CeldaDePago[];
}
export interface TurnoLeido {
  numero: number;
  fecha: string;
  lugar: string;
  nombre: string;
  tuyo: boolean;
  entregado: string | null;
  estado: "recibio" | "actual" | "espera";
}
export interface PersonaDelTurno {
  lugar: string;
  nombre: string;
  tuyo: boolean;
  resta: number;
  /** El día en que completó su parte; null si falta. */
  pago: string | null;
}
export interface LecturaDeTanda {
  n: number;
  aportacion: number;
  pozo: number;
  terminada: boolean;
  /** El turno que sigue por entregar; null si ya se entregaron todos. */
  turno_actual: number | null;
  turnos: TurnoLeido[];
  actual: { numero: number; fecha: string; lugar: string; nombre: string; tuyo: boolean; reunido: number; faltan: PersonaDelTurno[]; pagaron: PersonaDelTurno[] } | null;
  matriz: FilaDeMatriz[];
  /** Lo tuyo: solo si hay números tuyos. */
  mio: {
    lugares: string[];
    /** Lo que pones en total, a lo largo de toda la tanda, y lo que recibes. */
    pones_en_total: number;
    recibes_en_total: number;
    puesto: number;
    cobrado: number;
    pagos_hechos: number;
    pagos_en_total: number;
    /** Lo que falta por poner de lo que le toca a cada uno de tus números, en todos los turnos. */
    falta_por_poner: number;
    /** Lo que ya cobraste menos lo que ya pusiste: lo que debes a la tanda (positivo) o te debe (negativo). */
    saldo_con_la_tanda: number;
    /** El primer turno cuyo pago tuyo no está completo. */
    siguiente_pago: { turno: number; fecha: string; lugar: string; resta: number } | null;
    /** Tu turno por cobrar: el primero tuyo no entregado. */
    tu_turno: { numero: number; fecha: string; lugar: string; monto: number; ya_toca: boolean } | null;
    /** Los pagos que te quedan después de tu último cobro. */
    despues_de_cobrar: { pagos: number; monto: number; hasta: string | null } | null;
  } | null;
}

/** Lo pagado por un número en un turno, y el último día en que se pagó. */
function pagadoPor(pagos: PagoDeTanda[]): Map<string, { monto: number; fecha: string | null }> {
  const mapa = new Map<string, { monto: number; fecha: string | null }>();
  for (const p of pagos) {
    const k = `${p.lugar}|${p.turno}`;
    const a = mapa.get(k) ?? { monto: 0, fecha: null };
    mapa.set(k, { monto: a.monto + p.monto, fecha: a.fecha === null || p.fecha > a.fecha ? p.fecha : a.fecha });
  }
  return mapa;
}

/**
 * Lo que se ve de una tanda. Quien organiza marca cada entrega; quien solo participa no sabe cuándo recibió otra persona, así que un turno ajeno
 * cuenta como recibido cuando pasa su día, y el tuyo, cuando lo cobras.
 */
export function leerTanda(t: Pick<DatosDeTanda, "aportacion" | "frecuencia" | "primera_fecha"> & { rol?: RolDeTanda }, lugares: LugarDeTanda[], pagos: PagoDeTanda[], hoy: string): LecturaDeTanda {
  const orden = [...lugares].sort((a, b) => a.numero - b.numero);
  const n = orden.length;
  const fechas = fechasDeTurnos(t.frecuencia, t.primera_fecha, n);
  const pagado = pagadoPor(pagos);
  const hecho = (l: LugarDeTanda) => l.entregado !== null || (t.rol === "participo" && !l.tuyo && fechas[l.numero - 1]! < hoy);
  const actualNumero = orden.find((l) => !hecho(l))?.numero ?? null;
  const toca = (turno: number) => actualNumero === null || turno <= actualNumero;

  const celda = (l: LugarDeTanda, turno: number): CeldaDePago => {
    const p = pagado.get(`${l.id}|${turno}`) ?? { monto: 0, fecha: null };
    const resta = Math.max(0, t.aportacion - p.monto);
    const base = { turno, pagado: p.monto, resta, fecha: p.fecha };
    if (resta === 0) return { ...base, estado: p.fecha! <= fechas[turno - 1]! ? "a_tiempo" : "tarde" };
    if (!toca(turno)) return { ...base, estado: p.monto > 0 ? "parcial" : "no_toca" };
    return { ...base, estado: p.monto > 0 ? "parcial" : "falta" };
  };
  const matriz: FilaDeMatriz[] = orden.map((l) => ({ lugar: l.id, nombre: l.nombre, numero: l.numero, tuyo: l.tuyo, celdas: orden.map((_, k) => celda(l, k + 1)) }));

  const turnos: TurnoLeido[] = orden.map((l) => ({ numero: l.numero, fecha: fechas[l.numero - 1]!, lugar: l.id, nombre: l.nombre, tuyo: l.tuyo, entregado: l.entregado, estado: hecho(l) ? "recibio" : l.numero === actualNumero ? "actual" : "espera" }));

  let actual: LecturaDeTanda["actual"] = null;
  if (actualNumero !== null) {
    const quien = orden.find((l) => l.numero === actualNumero)!;
    const gente: PersonaDelTurno[] = orden.map((l) => {
      const c = matriz.find((f) => f.lugar === l.id)!.celdas[actualNumero - 1]!;
      return { lugar: l.id, nombre: l.nombre, tuyo: l.tuyo, resta: c.resta, pago: c.resta === 0 ? c.fecha : null };
    });
    actual = {
      numero: actualNumero,
      fecha: fechas[actualNumero - 1]!,
      lugar: quien.id,
      nombre: quien.nombre,
      tuyo: quien.tuyo,
      reunido: gente.reduce((a, g) => a + t.aportacion - g.resta, 0),
      faltan: gente.filter((g) => g.resta > 0),
      pagaron: gente.filter((g) => g.resta === 0),
    };
  }

  const mios = orden.filter((l) => l.tuyo);
  let mio: LecturaDeTanda["mio"] = null;
  if (mios.length > 0) {
    const filas = matriz.filter((f) => f.tuyo);
    const celdas = filas.flatMap((f) => f.celdas);
    const puesto = celdas.reduce((a, c) => a + c.pagado, 0);
    const cobrado = mios.reduce((a, l) => a + (l.entregado !== null ? (l.entregado_monto ?? pozoDeTanda(t.aportacion, n)) : 0), 0);
    let siguiente: NonNullable<LecturaDeTanda["mio"]>["siguiente_pago"] = null;
    for (let turno = 1; turno <= n && !siguiente; turno++) {
      for (const f of filas) {
        const c = f.celdas[turno - 1]!;
        if (c.resta > 0) {
          siguiente = { turno, fecha: fechas[turno - 1]!, lugar: f.lugar, resta: c.resta };
          break;
        }
      }
    }
    const porCobrar = mios.find((l) => l.entregado === null);
    // lo que se debe poner después de cobrar: los pagos de los turnos que siguen a tu turno (o al último que cobraste)
    const desde = porCobrar?.numero ?? Math.max(0, ...mios.map((l) => l.numero));
    const pendientes = filas.flatMap((f) => f.celdas.filter((c) => c.turno > desde && c.resta > 0));
    const despues = { pagos: pendientes.length, monto: pendientes.reduce((a, c) => a + c.resta, 0), hasta: pendientes.length ? fechas[Math.max(...pendientes.map((c) => c.turno)) - 1]! : null };
    mio = {
      lugares: mios.map((l) => l.id),
      pones_en_total: t.aportacion * n * mios.length,
      recibes_en_total: pozoDeTanda(t.aportacion, n) * mios.length,
      puesto,
      cobrado,
      pagos_hechos: celdas.filter((c) => c.resta === 0).length,
      pagos_en_total: celdas.length,
      falta_por_poner: celdas.reduce((a, c) => a + c.resta, 0),
      saldo_con_la_tanda: puesto - cobrado,
      siguiente_pago: siguiente,
      tu_turno: porCobrar ? { numero: porCobrar.numero, fecha: fechas[porCobrar.numero - 1]!, lugar: porCobrar.id, monto: pozoDeTanda(t.aportacion, n), ya_toca: fechas[porCobrar.numero - 1]! <= hoy || porCobrar.numero === actualNumero } : null,
      despues_de_cobrar: despues,
    };
  }

  return { n, aportacion: t.aportacion, pozo: pozoDeTanda(t.aportacion, n), terminada: actualNumero === null && (t.rol !== "participo" || mio === null || mio.falta_por_poner === 0), turno_actual: actualNumero, turnos, actual, matriz, mio };
}

/** Los dos números que se cambian al subir o bajar uno: el vecino de arriba o de abajo, siempre que ninguno de los dos se haya entregado. */
export function vecinoParaCambiar(lugares: Pick<LugarDeTanda, "id" | "numero" | "entregado">[], lugar: string, direccion: "subir" | "bajar"): { a: string; b: string } | null {
  const orden = [...lugares].sort((x, y) => x.numero - y.numero);
  const i = orden.findIndex((l) => l.id === lugar);
  const j = direccion === "subir" ? i - 1 : i + 1;
  const uno = orden[i];
  const otro = orden[j];
  if (!uno || !otro || uno.entregado !== null || otro.entregado !== null) return null;
  return { a: uno.id, b: otro.id };
}

/**
 * El dinero que una persona que organiza guarda de otros: lo que juntó menos lo que ya entregó, si es positivo. Es el saldo en contra de la cuenta de la tanda
 * (negativo = debes a la tanda). No es suyo: no cuenta como dinero libre.
 */
export const dineroDeOtros = (rol: RolDeTanda, saldoDeLaCuenta: number): number => (rol === "organizo" ? Math.max(0, -saldoDeLaCuenta) : 0);
