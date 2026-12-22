// Las cuentas de «Medicinas» (Salud): qué tomas tocan un día y para cuántos días alcanza una caja. Son funciones puras sobre fechas
// de calendario (AAAA-MM-DD): no dependen de la zona ni del cambio de horario, que solo importan al decidir qué día es «hoy».

export const FORMAS_DE_MEDICINA = ["Redonda", "Ovalada", "Cápsula", "Perla", "Jarabe", "Otra"] as const;
export const COLORES_DE_MEDICINA = ["Blanco", "Azul", "Rosa", "Ámbar", "Verde", "Rojo"] as const;
export const MOMENTOS_DE_TOMA = ["Al despertar", "Con el desayuno", "Con la comida", "Con la cena", "Antes de dormir", "Otro"] as const;
export const DIAS_DE_SEMANA = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"] as const;
export const MAX_HORARIOS = 6;
/** Hasta aquí mira hacia adelante la cuenta: una caja que alcanza más allá no se promete. */
export const HORIZONTE_EN_DIAS = 400;
/** Una toma de un día anterior se puede marcar hasta 48 horas después de su hora. */
export const HORAS_PARA_MARCAR = 48;

export interface Horario {
  hora: string;
  momento: string;
}
/** Lo programado de una medicina: lo único que las cuentas necesitan saber de ella. */
export interface Programa {
  horarios?: string[] | null;
  dias?: string[] | null;
  desde?: string | null;
  hasta?: string | null;
  por_toma?: number | null;
  activa?: boolean | null;
}

/** «08:00|Al despertar» como horario; null si no tiene esa forma. */
export function leerHorario(texto: string): Horario | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)\|(.{1,24})$/.exec(texto);
  return m ? { hora: `${m[1]}:${m[2]}`, momento: m[3]! } : null;
}
export const escribirHorario = (h: Horario): string => `${h.hora}|${h.momento}`;
export const horarios = (p: Programa): Horario[] =>
  (p.horarios ?? [])
    .map(leerHorario)
    .filter((h): h is Horario => h !== null)
    .sort((a, b) => (a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : 0));
/** «8:00», sin el cero de adelante. */
export const horaCorta = (hora: string): string => hora.replace(/^0/, "");

const MS_DIA = 86_400_000;
export const sumaDias = (fecha: string, n: number): string => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * MS_DIA).toISOString().slice(0, 10);
export const diasEntreFechas = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_DIA);
/** 0 es lunes y 6 domingo. */
export const diaDeLaSemana = (fecha: string): number => (new Date(`${fecha}T00:00:00Z`).getUTCDay() + 6) % 7;

/** Las tomas de un día, en orden de hora: ninguna si la medicina está pausada, aún no empieza, ya terminó o ese día no toca. */
export function tomasDelDia(p: Programa, fecha: string): Horario[] {
  if (p.activa === false) return [];
  if ((p.desde && fecha < p.desde) || (p.hasta && fecha > p.hasta)) return [];
  if (p.dias?.length && !p.dias.includes(DIAS_DE_SEMANA[diaDeLaSemana(fecha)]!)) return [];
  return horarios(p);
}

export interface Alcance {
  /** Cuántos días de tomas completas quedan, contando desde hoy (o desde mañana si hoy ya no queda nada por tomar). null: alcanza más que el horizonte o no hay tomas. */
  dias: number | null;
  /** El día de la última toma que sí se cubre. */
  hasta: string | null;
  /** El primer día en que una toma ya no se cubre; null si el tratamiento termina antes de acabarse la caja. */
  se_acaba: string | null;
  /** El tratamiento termina (fecha «hasta») antes de que se acabe lo que queda. */
  termina_antes: boolean;
  /** Lo que sobra cuando termina el tratamiento. */
  sobran: number;
  /** No hay una sola toma programada en el horizonte. */
  sin_tomas: boolean;
}

/**
 * Para cuántos días alcanza lo que queda: simula las tomas programadas día por día (días de la semana, varias al día, medias,
 * fecha de fin). Las de hoy que ya se marcaron (tomadas u omitidas) no se cuentan: lo tomado ya se descontó de lo que queda.
 */
export function alcance(p: Programa, quedan: number, hoy: string, marcadasHoy: readonly string[] = []): Alcance {
  const por = p.por_toma && p.por_toma > 0 ? p.por_toma : 1;
  let resto = quedan;
  let hasta: string | null = null;
  let inicio: string | null = null;
  let vistas = 0;
  for (let n = 0; n <= HORIZONTE_EN_DIAS; n++) {
    const dia = sumaDias(hoy, n);
    if (p.hasta && dia > p.hasta) return { dias: null, hasta, se_acaba: null, termina_antes: vistas > 0, sobran: resto, sin_tomas: vistas === 0 };
    const tomas = tomasDelDia(p, dia).filter((t) => n > 0 || !marcadasHoy.includes(t.hora));
    if (tomas.length && inicio === null) inicio = dia;
    for (const _ of tomas) {
      vistas++;
      if (resto < por) return { dias: diasEntreFechas(inicio ?? dia, dia), hasta, se_acaba: dia, termina_antes: false, sobran: 0, sin_tomas: false };
      resto -= por;
      hasta = dia;
    }
  }
  return { dias: null, hasta, se_acaba: null, termina_antes: false, sobran: resto, sin_tomas: vistas === 0 };
}

/** Cuántas tomas tocaban entre dos fechas (inclusive): lo programado, sin importar lo marcado. */
export function programadas(p: Programa, desde: string, hasta: string): number {
  let n = 0;
  for (let d = desde; d <= hasta; d = sumaDias(d, 1)) n += tomasDelDia(p, d).length;
  return n;
}

/** «1 al día, 8:00», «2 al día, 8:00 y 22:00», «1 al día, con la comida», más los días si no son todos. */
export function describirPrograma(p: Programa): string {
  const hs = horarios(p);
  if (!hs.length) return "Sin horario";
  const lista = hs.map((h) => horaCorta(h.hora));
  const cuando = hs.length === 1 && hs[0]!.momento.startsWith("Con ") ? hs[0]!.momento.toLowerCase() : lista.length > 1 ? `${lista.slice(0, -1).join(", ")} y ${lista.at(-1)}` : lista[0]!;
  const dias = p.dias?.length && p.dias.length < 7 ? ` · ${p.dias.join(", ")}` : "";
  return `${hs.length} al día, ${cuando}${dias}`;
}
