// El tiempo de un calendario: qué rango se ve en cada vista y cómo se mueve. Puro, sin reloj ni zona: las fechas son
// AAAA-MM-DD y lo comparten el servidor (que calcula los eventos del rango) y la web (que dibuja y navega).


export const VISTAS_DE_CALENDARIO = ["mes", "semana", "agenda"] as const;
export type VistaDeCalendario = (typeof VISTAS_DE_CALENDARIO)[number];
export type InicioDeSemana = "lunes" | "domingo";
export interface Rango {
  desde: string;
  hasta: string;
}
/** Cuántos días abarca la vista de agenda: seis semanas de lo próximo. */
export const DIAS_DE_AGENDA = 42;
/** Un evento de varios días no pasa de aquí: lo demás es un error de captura. */
export const DIAS_MAXIMOS_DE_UN_EVENTO = 366;

const ms = (f: string) => Date.parse(`${f}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export const sumarDias = (f: string, n: number): string => iso(ms(f) + n * 86_400_000);
export const diasEntre = (a: string, b: string): number => Math.round((ms(a) - ms(b)) / 86_400_000);
/** Día de la semana, con el lunes en 0 o el domingo en 0 según el inicio. */
const columna = (f: string, inicio: InicioDeSemana): number => (new Date(ms(f)).getUTCDay() + (inicio === "lunes" ? 6 : 0)) % 7;
export const inicioDeSemana = (f: string, inicio: InicioDeSemana = "lunes"): string => sumarDias(f, -columna(f, inicio));
export const primeroDelMes = (f: string): string => `${f.slice(0, 7)}-01`;
export const ultimoDelMes = (f: string): string => iso(Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)), 0));

/** Suma meses al primer día del mes de la fecha: el 31 de enero más un mes es el 1 de febrero, nunca un 31 que no existe. */
export function sumarMeses(f: string, n: number): string {
  const total = Number(f.slice(0, 4)) * 12 + (Number(f.slice(5, 7)) - 1) + n;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

/**
 * Lo que se ve alrededor de una fecha. `periodo` es lo que el título nombra (el mes, la semana, las seis semanas de la agenda);
 * `ventana` es lo que hay que pedir para dibujarlo: en el mes, las semanas enteras que toca, con sus días de los meses vecinos.
 */
export function rangoVisible(vista: VistaDeCalendario, ancla: string, inicio: InicioDeSemana = "lunes"): { periodo: Rango; ventana: Rango } {
  if (vista === "mes") {
    const periodo = { desde: primeroDelMes(ancla), hasta: ultimoDelMes(ancla) };
    return { periodo, ventana: { desde: inicioDeSemana(periodo.desde, inicio), hasta: sumarDias(inicioDeSemana(periodo.hasta, inicio), 6) } };
  }
  if (vista === "semana") {
    const desde = inicioDeSemana(ancla, inicio);
    const periodo = { desde, hasta: sumarDias(desde, 6) };
    return { periodo, ventana: periodo };
  }
  const periodo = { desde: ancla, hasta: sumarDias(ancla, DIAS_DE_AGENDA - 1) };
  return { periodo, ventana: periodo };
}

/** El ancla de la página anterior (n = -1) o siguiente (n = 1) de una vista. */
export function moverAncla(vista: VistaDeCalendario, ancla: string, n: number): string {
  if (vista === "mes") return sumarMeses(ancla, n);
  return sumarDias(ancla, n * (vista === "semana" ? 7 : DIAS_DE_AGENDA));
}

/** Un evento toca un rango si empieza antes de que termine y termina después de que empieza (sin `hasta`, dura un día). */
export const tocaElRango = (e: { fecha: string; hasta?: string | undefined }, r: Rango): boolean => e.fecha <= r.hasta && (e.hasta ?? e.fecha) >= r.desde;

/** Lo que dura un evento en días, contando los dos extremos. */
export const diasDelEvento = (e: { fecha: string; hasta?: string | undefined }): number => diasEntre(e.hasta ?? e.fecha, e.fecha) + 1;

/** Las fechas AAAA-MM-DD de un rango, de punta a punta. */
export function diasDelRango(r: Rango): string[] {
  const dias: string[] = [];
  for (let f = r.desde; f <= r.hasta && dias.length <= 400; f = sumarDias(f, 1)) dias.push(f);
  return dias;
}
