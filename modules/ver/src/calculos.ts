// Las cuentas de Ver y jugar, sobre datos ya leídos y sin base. Fechas AAAA-MM-DD; el dinero, en centavos; el tiempo, en minutos.
import { diasEntre, normalizeConcept } from "@nodo/core";

export const TIPOS = ["Serie", "Película", "Juego"] as const;
export const ESTADOS = ["Quiero ver", "Viendo", "En pausa", "Terminado", "Lo dejé"] as const;
export const PLATAFORMAS = ["Netflix", "Prime Video", "Disney+", "Max", "Crunchyroll", "YouTube", "Steam", "PlayStation", "Nintendo", "Xbox", "Otra"] as const;
/** Lo que dura un capítulo si la persona no dice otra cosa, y una película cuando solo toca «La vi». */
export const MINUTOS_CAPITULO = 45;
export const MINUTOS_PELICULA = 100;
/** Cuántos días sin tocar un título «viendo» antes de recordarlo en «Tu día». */
export const DIAS_SIN_TOCAR = 7;

export const diasHasta = diasEntre;

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const mesDe = (fecha: string): string => fecha.slice(0, 7);
export const nombreDeMes = (fecha: string): string => MESES[Number(fecha.slice(5, 7)) - 1]!;

/** «2 h 30 min», «45 min», «3 h». */
export function horasTexto(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = Math.round(minutos % 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** «hoy», «ayer», «hace 5 días». */
export function haceDias(dias: number): string {
  if (dias <= 0) return "hoy";
  return dias === 1 ? "ayer" : `hace ${dias} días`;
}

/** Palabras sueltas de un nombre, sin acentos ni signos: «Disney+» y «disney plus» comparten «disney». */
const palabras = (t: string): string => ` ${normalizeConcept(t).replace(/[^a-z0-9]+/g, " ").trim()} `;

/** ¿La plataforma de un título es la de este cargo fijo? Por nombre, sin mayúsculas ni acentos, palabra por palabra. «Otra» nunca coincide. */
export function esDeLaPlataforma(plataforma: string, cargo: string): boolean {
  const p = palabras(plataforma);
  if (p.trim() === "" || p.trim() === "otra") return false;
  const c = palabras(cargo);
  return c.includes(p) || p.includes(c);
}

export interface Cargo {
  nombre: string;
  /** Centavos al mes. */
  mes: number;
}

/** Cuánto costó cada hora de una plataforma este mes: lo que cuestan sus cargos entre las horas que hubo. null si no hay cargo o no hubo horas. */
export function costoPorHora(plataforma: string, minutosDelMes: number, cargos: Cargo[]): { cargo_mes: number; centavos_por_hora: number; cargos: string[] } | null {
  const suyos = cargos.filter((c) => esDeLaPlataforma(plataforma, c.nombre));
  if (!suyos.length || minutosDelMes <= 0) return null;
  const cargo_mes = suyos.reduce((a, c) => a + c.mes, 0);
  return { cargo_mes, centavos_por_hora: Math.round((cargo_mes * 60) / minutosDelMes), cargos: suyos.map((c) => c.nombre) };
}

export interface Avance {
  temporada: number | null;
  capitulo: number | null;
}

/** «T2 · cap. 5»; sin avance, null. */
export function avanceTexto(a: Avance): string | null {
  if (a.capitulo === null) return null;
  return `T${a.temporada ?? 1} · cap. ${a.capitulo}`;
}

/** El avance después de ver `n` capítulos, o de empezar otra temporada. */
export function siguienteAvance(a: Avance, o: { capitulos?: number; nuevaTemporada?: boolean }): { temporada: number; capitulo: number } {
  const t = a.temporada ?? 1;
  if (o.nuevaTemporada) return { temporada: t + 1, capitulo: 1 };
  return { temporada: t, capitulo: (a.capitulo ?? 0) + (o.capitulos ?? 1) };
}
