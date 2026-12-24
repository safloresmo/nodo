// Las plantas de Casa, en cálculos puros (sin base, red ni reloj: la fecha de hoy llega como argumento) para que la web y el
// servidor usen los mismos. Nada identifica una planta ni inventa cuidados: los días de inicio por tipo son una SUGERENCIA que
// la persona edita, y desde el primer riego manda lo que la tierra dijo.

import { diasEntre, sumarDias } from "@nodo/core";

export const TIPOS_DE_PLANTA = ["suculenta", "cactus", "colgante", "hoja_grande", "hierba", "flor", "arbol"] as const;
export type TipoDePlanta = (typeof TIPOS_DE_PLANTA)[number];
export const ETIQUETA_DE_PLANTA: Record<TipoDePlanta, string> = { suculenta: "Suculenta", cactus: "Cactus", colgante: "Colgante", hoja_grande: "De hoja grande", hierba: "Hierba de cocina", flor: "Con flor", arbol: "Árbol en maceta" };
/** Cada cuántos días se sugiere regar al empezar. Es un punto de partida editable, no un consejo de cuidado. */
export const DIAS_DE_INICIO: Record<TipoDePlanta, number> = { suculenta: 14, cactus: 21, colgante: 7, hoja_grande: 7, hierba: 3, flor: 4, arbol: 10 };
export const TIERRAS = ["seca", "bien", "humeda"] as const;
export type Tierra = (typeof TIERRAS)[number];
export const ETIQUETA_DE_TIERRA: Record<Tierra, string> = { seca: "Seca", bien: "Bien", humeda: "Húmeda" };
export const TIPOS_DE_CUIDADO = ["riego", "abono", "trasplante", "foto"] as const;
export type TipoDeCuidado = (typeof TIPOS_DE_CUIDADO)[number];
export const MINIMO_DE_DIAS = 1;
export const MAXIMO_DE_DIAS = 90;
export const LARGO_DE_NOMBRE_DE_PLANTA = 60;

const entre = (n: number) => Math.min(MAXIMO_DE_DIAS, Math.max(MINIMO_DE_DIAS, n));

/** El intervalo del siguiente riego según cómo estaba la tierra: seca, se acorta; húmeda, se alarga; bien, igual. Siempre cambia al menos un día. */
export function ajustarIntervalo(cada: number, tierra: Tierra): number {
  if (tierra === "seca") return entre(cada - Math.max(1, Math.round(cada * 0.2)));
  if (tierra === "humeda") return entre(cada + Math.max(1, Math.round(cada * 0.25)));
  return entre(cada);
}

export interface PlantaCalc {
  cada_dias: number;
  ultimo_riego: string | null;
  proximo_riego: string | null;
}

/** El día del siguiente riego: desde el último riego con el intervalo dado. */
export const proximoRiego = (fecha: string, cada: number): string => sumarDias(fecha, cada);

export type Postura = "erguida" | "cansada" | "caida";
/** Cómo se ve: erguida mientras no se pasa de su día; cansada hasta la mitad de su intervalo más; caída después. Sin riego anotado, erguida. */
export function postura(p: Pick<PlantaCalc, "cada_dias" | "ultimo_riego" | "proximo_riego">, hoy: string): { postura: Postura; dias_sin_agua: number | null; atraso: number } {
  const dias = p.ultimo_riego ? Math.max(0, diasEntre(p.ultimo_riego, hoy)) : null;
  const atraso = p.proximo_riego ? Math.max(0, diasEntre(p.proximo_riego, hoy)) : 0;
  if (atraso === 0) return { postura: "erguida", dias_sin_agua: dias, atraso };
  return { postura: atraso > Math.max(1, Math.ceil(p.cada_dias / 2)) ? "caida" : "cansada", dias_sin_agua: dias, atraso };
}

export type CuandoToca = "atrasada" | "hoy" | "pronto" | "despues" | "sin_fecha";
/** Cuándo toca regarla: «pronto» es hoy o en los dos días siguientes. */
export function cuandoToca(proximo: string | null, hoy: string): { estado: CuandoToca; dias: number | null } {
  if (!proximo) return { estado: "sin_fecha", dias: null };
  const dias = diasEntre(hoy, proximo);
  return { estado: dias < 0 ? "atrasada" : dias === 0 ? "hoy" : dias <= 2 ? "pronto" : "despues", dias };
}

/** Lo que dice una planta de cuándo toca, en palabras de casa. */
export function frase(proximo: string | null, hoy: string): string {
  const { estado, dias } = cuandoToca(proximo, hoy);
  if (estado === "sin_fecha") return "Sin riego anotado";
  if (estado === "hoy") return "Toca regarla hoy";
  if (estado === "atrasada") return dias === -1 ? "Tocaba ayer" : `Tocaba hace ${-dias!} días`;
  return dias === 1 ? "Toca mañana" : `Toca en ${dias} días`;
}

/** Lo que dice el riego recién hecho: qué cambió, sin explicar por qué. */
export function fraseDeAjuste(antes: number, despues: number): string {
  const cada = despues === 1 ? "cada día" : `cada ${despues} días`;
  return antes === despues ? `Seguirá regándose ${cada}` : `Ahora se riega ${cada} (antes cada ${antes})`;
}

/** Las que tocan hasta `hasta` (incluidas las atrasadas), con cuántos riegos caen en ese tiempo. Sirve para «Voy a salir». */
export function tocaHasta<T extends PlantaCalc & { nombre: string }>(plantas: T[], hasta: string): (T & { riegos: number })[] {
  return plantas
    .filter((p) => p.proximo_riego !== null && p.proximo_riego <= hasta)
    .map((p) => ({ ...p, riegos: Math.floor(diasEntre(p.proximo_riego!, hasta) / Math.max(1, p.cada_dias)) + 1 }))
    .sort((a, b) => (a.proximo_riego! < b.proximo_riego! ? -1 : a.proximo_riego! > b.proximo_riego! ? 1 : a.nombre.localeCompare(b.nombre, "es")));
}

export interface CuidadoCalc {
  tipo: string;
  fecha: string;
}
/** Hace cuántos días fue el último cuidado de ese tipo (null si nunca). */
export function haceDias(cuidados: CuidadoCalc[], tipo: TipoDeCuidado, hoy: string): number | null {
  const ultimo = cuidados.filter((c) => c.tipo === tipo).reduce<string | null>((m, c) => (m === null || c.fecha > m ? c.fecha : m), null);
  return ultimo === null ? null : Math.max(0, diasEntre(ultimo, hoy));
}
