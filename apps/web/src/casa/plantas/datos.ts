import type { CuandoToca, Postura, Tierra } from "@nodo/casa/plantas";

// Lo que devuelven las acciones de plantas y lo que la pantalla hace con ello. Los cálculos (qué toca, cómo se ve) vienen hechos del servidor:
// la web solo los cuenta y los dibuja.

export interface FichaDePlanta {
  planta: string;
  version: number;
  nombre: string;
  tipo: string;
  dibujo: string;
  cuarto: string | null;
  cada_dias: number;
  cada_dias_inicial: number | null;
  es_sugerencia: boolean;
  ultimo_riego: string | null;
  proximo_riego: string | null;
  tierra_ultima: Tierra | null;
  cuando: CuandoToca;
  dias: number | null;
  frase: string;
  postura: Postura;
  dias_sin_agua: number | null;
  abono: { cada_dias: number | null; ultimo: string | null; hace_dias: number | null; toca: boolean };
  trasplante: { ultimo: string | null; hace_dias: number | null };
  foto_antes: string | null;
  foto_ahora: string | null;
  fecha_antes: string | null;
  fecha_ahora: string | null;
  nota: string | null;
}
export interface Historia {
  cuidado: string;
  tipo: "riego" | "abono" | "trasplante" | "foto";
  fecha: string;
  tierra: Tierra | null;
  quien: string | null;
  con_foto: boolean;
}
export interface SalidaDePlantas {
  salida: string;
  version: number;
  persona: string;
  nombre: string;
  desde: string;
  hasta: string;
  riega: string;
  riega_nombre: string;
  toca: { planta: string; nombre: string; cuarto: string | null; proximo_riego: string; riegos: number }[];
}
export interface ListaDePlantas {
  disponible: boolean;
  hoy: string;
  tipos: { tipo: string; dibujo: string; dias: number }[];
  tocan_hoy: number;
  plantas: FichaDePlanta[];
  salidas: SalidaDePlantas[];
}

export const MOTIVO = "plantas de la casa, desde Casa";

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
export const plantasTexto = (n: number) => plural(n, "planta", "plantas");

/** «jue 25 dic» para una fecha AAAA-MM-DD. */
export const diaCorto = (f: string) => new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${f}T00:00:00Z`)).replace(/\./g, "");

/** Lo que dice el cuarto de lo que le toca a sus plantas, para la casita. */
export function notaDePlantas(plantas: FichaDePlanta[]): string | null {
  if (!plantas.length) return null;
  const tocan = plantas.filter((p) => p.cuando === "hoy" || p.cuando === "atrasada").length;
  return tocan ? `${plural(tocan, "planta por regar", "plantas por regar")}` : plantasTexto(plantas.length);
}

/** «hoy», «ayer» o «hace 5 días». */
export const hace = (dias: number | null) => (dias === null ? "sin anotar" : dias === 0 ? "hoy" : dias === 1 ? "ayer" : `hace ${dias} días`);
