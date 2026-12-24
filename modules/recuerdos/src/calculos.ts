import { isCalendarDate } from "@nodo/core";

// Lo que se calcula de Recuerdos sin base de datos. La fecha de hoy llega como argumento. No hay rachas ni cuentas de días sin
// escribir: solo lo que sí se escribió.

export const MAX_TEXTO = 280;
/** Cuántos «un día como hoy» se traen: los de los últimos años que haya. */
export const MAX_COMO_HOY = 30;

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
export const esMes = (m: string): boolean => MES.test(m) && Number(m.slice(0, 4)) >= 1900 && Number(m.slice(0, 4)) <= 2200;
export const esDia = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && isCalendarDate(d) && d >= "1900-01-01" && d <= "2200-01-01";

/** El primer y el último día de un mes «AAAA-MM» y cuántos días tiene. */
export function limitesDeMes(mes: string): { desde: string; hasta: string; dias: number } {
  const [a, m] = [Number(mes.slice(0, 4)), Number(mes.slice(5, 7))];
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(dias).padStart(2, "0")}`, dias };
}

/** «Hace 1 año», «Hace 3 años»: lo que pasó un día como hoy. */
export const haceAnios = (n: number): string => (n <= 1 ? "Hace 1 año" : `Hace ${n} años`);

/** Cuántos años pasaron entre dos fechas AAAA-MM-DD con el mismo mes y día. */
export const aniosEntre = (antes: string, hoy: string): number => Number(hoy.slice(0, 4)) - Number(antes.slice(0, 4));

/** La frase con que abre la portada, sin culpa: lo que hay, y si no hay nada, que no pasa nada. */
export function fraseDePortada(escritos: number, comoHoy: number): string {
  if (comoHoy > 0) return comoHoy === 1 ? "Un día como hoy escribiste algo" : `Un día como hoy escribiste algo en ${comoHoy} años`;
  if (escritos === 0) return "Una línea al día, cuando quieras";
  return escritos === 1 ? "Llevas 1 día escrito" : `Llevas ${escritos} días escritos`;
}
