// Lo que la web lee de «ver_recuerdos» y «ver_dia» (modules/recuerdos/src). Nada se calcula aquí salvo cómo se arma el calendario.

export interface Recuerdo {
  id: string;
  version: number;
  dia: string;
  texto: string;
  foto: boolean;
}
export interface ComoHoy extends Recuerdo {
  anio: number;
  hace: string;
}
export interface DiaDelMes {
  dia: string;
  recuerdo: Recuerdo | null;
  otras: number;
}
export interface Lectura {
  hoy: string;
  mes: string;
  frase: string;
  escritos: number;
  abierta_a_llaves: boolean;
  recordatorio: boolean;
  de_hoy: Recuerdo | null;
  como_hoy: ComoHoy[];
  dias: DiaDelMes[];
}
export interface DeOtraArea {
  dia: string;
  texto: string;
  area: string;
  area_nombre: string;
  modulo: string;
  ir: string;
}
export interface Dia {
  dia: string;
  recuerdo: Recuerdo | null;
  de_otras_areas: DeOtraArea[];
}

export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const DIAS_CORTOS = ["L", "M", "M", "J", "V", "S", "D"];

export const nombreDeMes = (mes: string): string => `${MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
export const diaLargo = (d: string): string => `${Number(d.slice(8, 10))} de ${MESES[Number(d.slice(5, 7)) - 1]} de ${d.slice(0, 4)}`;
export const mover = (mes: string, n: number): string => {
  const f = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 1 + n, 1));
  return f.toISOString().slice(0, 7);
};

/** Las semanas de un mes como filas de siete celdas (lunes primero); las de fuera del mes van en null. */
export function semanasDe(mes: string): (string | null)[][] {
  const primero = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 1, 1));
  const dias = new Date(Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth() + 1, 0)).getUTCDate();
  const celdas: (string | null)[] = Array((primero.getUTCDay() + 6) % 7).fill(null);
  for (let d = 1; d <= dias; d++) celdas.push(`${mes}-${String(d).padStart(2, "0")}`);
  while (celdas.length % 7) celdas.push(null);
  return Array.from({ length: celdas.length / 7 }, (_, i) => celdas.slice(i * 7, i * 7 + 7));
}

export const direccionDeFoto = (id: string, rev: number): string => `/api/recuerdo-foto/${id}?v=${rev}`;
