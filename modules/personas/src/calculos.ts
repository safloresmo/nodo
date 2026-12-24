import { diasEntre, proximaVez, textoDeFecha } from "@nodo/core";

// Lo que se calcula de las personas, sin base de datos: cada cuánto se quiere hablar, cuánto hace que se habló y cuándo es un
// cumpleaños. La fecha de hoy llega como argumento. No hay rachas ni puntos: solo cuántos días pasaron, dicho sin reproche.

export const CIRCULOS = [
  { clave: 0, nombre: "Cada semana", dias: 7 },
  { clave: 1, nombre: "Cada mes", dias: 30 },
  { clave: 2, nombre: "Cada tres meses", dias: 90 },
  { clave: 3, nombre: "Un par de veces al año", dias: 182 },
  { clave: 4, nombre: "Sin ritmo", dias: null },
] as const;

export const MAX_PERSONAS = 100;
export const MAX_RECUERDOS = 30;
export const TIPOS_DE_RECUERDO = ["familia", "no_come", "gusta", "otro"] as const;
export type TipoDeRecuerdo = (typeof TIPOS_DE_RECUERDO)[number];
export const NOMBRE_DE_RECUERDO: Record<TipoDeRecuerdo, string> = { familia: "Su familia", no_come: "No come", gusta: "Le gusta", otro: "Otra cosa" };

/** Cada cuántos días quiere hablarle según su círculo; null si no tiene ritmo. */
export const cadaDias = (circulo: number): number | null => CIRCULOS[circulo]?.dias ?? null;

/** «Hace 3 semanas»: lo que pasó desde la última vez, sin juicio. */
export function frasePlazo(dias: number): string {
  if (dias <= 0) return "hoy";
  if (dias === 1) return "ayer";
  if (dias < 14) return `hace ${dias} días`;
  if (dias < 60) return `hace ${Math.floor(dias / 7)} semanas`;
  if (dias < 365) return `hace ${Math.floor(dias / 30)} meses`;
  return dias < 730 ? "hace más de un año" : `hace ${Math.floor(dias / 365)} años`;
}

export interface Contacto {
  /** Días desde la última vez que hablaron; sin ninguna, desde que se añadió. */
  dias: number;
  /** Ya pasó el ritmo que quería llevar. */
  toca: boolean;
  /** Pasó el doble del ritmo: de las que quizá haya ganas de saludar. */
  olvidada: boolean;
  frase: string;
}

/** Cuánto hace que hablaron y si ya toca. `desde` es el día en que se añadió la persona: sin charlas anotadas, de ahí se cuenta. */
export function contacto(circulo: number, ultima: string | null, desde: string, hoy: string): Contacto {
  const dias = Math.max(0, diasEntre(ultima ?? desde, hoy));
  const cada = cadaDias(circulo);
  const toca = cada !== null && dias >= cada;
  const olvidada = cada !== null && dias >= Math.max(2 * cada, 14);
  const frase = ultima ? `Hablaron ${frasePlazo(dias)}` : cada === null ? "Aún no anotas que hablaron" : dias === 0 ? "La añadiste hoy" : `La añadiste ${frasePlazo(dias)}`;
  return { dias, toca, olvidada, frase };
}

export interface Cumple {
  mes: number;
  dia: number;
  anio: number | null;
  proxima: string;
  dias: number;
  texto: string;
}

/** La siguiente vez que cumple, con cuántos años (solo si se sabe el año) y cuántos días faltan. */
export function proximoCumple(mes: number | null, dia: number | null, anio: number | null, hoy: string): Cumple | null {
  if (mes === null || dia === null) return null;
  const v = proximaVez({ tipo: "cumple", mes, dia, anio }, hoy);
  return { mes, dia, anio, proxima: v.fecha, dias: v.dias, texto: textoDeFecha({ tipo: "cumple", mes, dia, anio }, v.numero) };
}
