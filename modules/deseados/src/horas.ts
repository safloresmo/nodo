import { redondeoMitad } from "@nodo/core";

// El precio de un deseo en horas de trabajo: el valor de una hora neta sale de los recibos de nómina de los últimos meses completos
// y de las horas de esos periodos. Puro y en centavos; quien lo llama lee Trabajo con los permisos de quien mira.
// El neto es lo que dice el recibo: aquí no se calcula ningún impuesto.

/** Cuántos meses completos con recibo se promedian. */
export const MESES_DE_RECIBOS = 3;
/** Un día completo cuando el empleo no dice cuánto dura el suyo (la misma omisión de Trabajo). */
export const JORNADA_POR_OMISION = 7.5;

export interface ReciboDeHoras {
  empleo: string;
  fecha_pago: string;
  periodo_desde: string;
  periodo_hasta: string;
  neto: number;
  moneda: string;
}
export interface TurnoDeHoras {
  empleo: string;
  fecha: string;
  entrada: string;
  salida: string | null;
  descanso_min: number;
  estado: string;
}
export interface HorarioDeHoras {
  empleo: string;
  /** 0 es domingo. */
  dias: number[];
  entrada: string;
  salida: string;
  descanso_min: number;
  desde: string | null;
  hasta: string | null;
}
export interface EmpleoDeHoras {
  id: string;
  jornada_horas: number | null;
}
export type BaseDeHoras = "turnos" | "horario" | "jornada";

export interface ValorDeLaHora {
  moneda: string;
  /** Centavos por hora neta. */
  por_hora: number;
  /** Horas de un turno típico: las de la jornada real. */
  jornada_horas: number;
  /** Los meses (AAAA-MM) de los recibos, del más viejo al más nuevo. */
  meses: string[];
  recibos: number;
  neto: number;
  horas: number;
  horas_de: BaseDeHoras[];
}
export interface HorasDeTrabajo {
  valores: ValorDeLaHora[];
  /** Por qué no hay valor: sin recibos de meses completos, o con recibos pero sin horas que repartir. */
  falta: "recibos" | "horas" | null;
}

const dia = (f: string) => Date.parse(`${f}T00:00:00Z`);
const mas = (f: string, n: number) => new Date(dia(f) + n * 86_400_000).toISOString().slice(0, 10);
const minutos = (h: string) => {
  const [a = 0, b = 0] = h.split(":").map(Number);
  return a * 60 + b;
};
const mes = (f: string) => f.slice(0, 7);

/** Los últimos meses completos (anteriores al de hoy) con al menos un recibo de esa moneda, del más viejo al más nuevo. */
function mesesConRecibo(recibos: ReciboDeHoras[], hoy: string): string[] {
  return [...new Set(recibos.filter((r) => mes(r.fecha_pago) < mes(hoy)).map((r) => mes(r.fecha_pago)))].sort().slice(-MESES_DE_RECIBOS);
}

function horasDelRecibo(r: ReciboDeHoras, e: { turnos: TurnoDeHoras[]; horarios: HorarioDeHoras[]; empleo: EmpleoDeHoras | undefined }): { horas: number; turnos: number; base: BaseDeHoras } {
  const reales = e.turnos.filter((t) => t.empleo === r.empleo && t.estado === "Trabajado" && t.salida !== null && t.fecha >= r.periodo_desde && t.fecha <= r.periodo_hasta);
  const deTurnos = reales.reduce((a, t) => a + Math.max(0, (Date.parse(t.salida!) - Date.parse(t.entrada)) / 60_000 - t.descanso_min), 0) / 60;
  if (deTurnos > 0) return { horas: deTurnos, turnos: reales.length, base: "turnos" };
  const propios = e.horarios.filter((h) => h.empleo === r.empleo);
  let horario = 0;
  let diasDeHorario = 0;
  let laborales = 0;
  for (let f = r.periodo_desde; f <= r.periodo_hasta; f = mas(f, 1)) {
    const d = new Date(dia(f)).getUTCDay();
    if (d !== 0 && d !== 6) laborales++;
    for (const h of propios) {
      if (!h.dias.includes(d) || (h.desde && f < h.desde) || (h.hasta && f > h.hasta)) continue;
      const largo = minutos(h.salida) - minutos(h.entrada);
      horario += Math.max(0, (largo <= 0 ? largo + 1440 : largo) - h.descanso_min) / 60;
      diasDeHorario++;
    }
  }
  if (horario > 0) return { horas: horario, turnos: diasDeHorario, base: "horario" };
  return { horas: laborales * (e.empleo?.jornada_horas ?? JORNADA_POR_OMISION), turnos: laborales, base: "jornada" };
}

/** El valor de una hora neta por moneda, con lo que se usó para calcularlo. Un recibo sin horas no se cuenta. */
export function valorDeLaHora(e: { hoy: string; recibos: ReciboDeHoras[]; empleos: EmpleoDeHoras[]; turnos: TurnoDeHoras[]; horarios: HorarioDeHoras[] }): HorasDeTrabajo {
  const valores: ValorDeLaHora[] = [];
  let hayRecibos = false;
  for (const moneda of [...new Set(e.recibos.map((r) => r.moneda))].sort()) {
    const propios = e.recibos.filter((r) => r.moneda === moneda);
    const meses = mesesConRecibo(propios, e.hoy);
    if (!meses.length) continue;
    hayRecibos = true;
    const usados = propios.filter((r) => meses.includes(mes(r.fecha_pago)));
    let neto = 0;
    let horas = 0;
    let turnos = 0;
    let n = 0;
    const bases = new Set<BaseDeHoras>();
    for (const r of usados) {
      const h = horasDelRecibo(r, { turnos: e.turnos, horarios: e.horarios, empleo: e.empleos.find((x) => x.id === r.empleo) });
      if (h.horas <= 0) continue;
      neto += r.neto;
      horas += h.horas;
      turnos += h.turnos;
      n++;
      bases.add(h.base);
    }
    if (n === 0 || neto <= 0) continue;
    valores.push({ moneda, por_hora: redondeoMitad(neto / horas), jornada_horas: horas / turnos, meses, recibos: n, neto, horas, horas_de: [...bases] });
  }
  return { valores, falta: valores.length ? null : hayRecibos ? "horas" : "recibos" };
}

