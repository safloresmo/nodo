// Lo que la web lee de «ver_personas» y «ver_persona» (modules/personas/src). Nada se calcula aquí salvo cómo se agrupa y se dibuja.

export const CIRCULOS = [
  { circulo: 0, nombre: "Cada semana", corto: "Semana" },
  { circulo: 1, nombre: "Cada mes", corto: "Mes" },
  { circulo: 2, nombre: "Cada tres meses", corto: "Tres meses" },
  { circulo: 3, nombre: "Un par de veces al año", corto: "Dos al año" },
  { circulo: 4, nombre: "Sin ritmo", corto: "Sin ritmo" },
] as const;

export const TIPOS_DE_RECUERDO = [
  { tipo: "familia", etiqueta: "Su familia" },
  { tipo: "no_come", etiqueta: "No come" },
  { tipo: "gusta", etiqueta: "Le gusta" },
  { tipo: "otro", etiqueta: "Otra cosa" },
] as const;
export type TipoDeRecuerdo = (typeof TIPOS_DE_RECUERDO)[number]["tipo"];

export interface Recuerdo {
  id: string;
  tipo: TipoDeRecuerdo;
  etiqueta: string;
  texto: string;
}
export interface Cumple {
  mes: number;
  dia: number;
  anio: number | null;
  proxima: string;
  dias: number;
  texto: string;
  de: "propio" | "regalos";
}
export interface Persona {
  id: string;
  version: number;
  nombre: string;
  relacion: string | null;
  circulo: number;
  circulo_nombre: string;
  tono: number;
  cumple: Cumple | null;
  ultima: { fecha: string; nota: string | null } | null;
  dias: number;
  toca: boolean;
  olvidada: boolean;
  frase: string;
  recuerdos: Recuerdo[];
  ligas: string[];
}
export interface Lectura {
  hoy: string;
  abierta_a_llaves: boolean;
  circulos: { circulo: number; nombre: string; dias: number | null }[];
  personas: Persona[];
  para_saludar: string[];
  cumples: string[];
  archivadas: { id: string; version: number; nombre: string }[];
}
export interface Liga {
  tipo: "regalos" | "amigos" | "casa";
  nombre: string;
  detalle: string | null;
  ir: string | null;
}
export interface Ficha {
  persona: Persona;
  charlas: { id: string; fecha: string; nota: string | null }[];
  ligas: Liga[];
}
export interface Opcion {
  tipo: "regalos" | "amigos" | "casa";
  ref: Record<string, string>;
  nombre: string;
  detalle: string | null;
}

export const NOMBRE_DE_LIGA = { regalos: "Para regalar", amigos: "Cuentas entre amigos", casa: "Quienes viven en tu casa" } as const;

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const diaYMes = (f: string): string => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;
export const diaMesDe = (mes: number, dia: number): string => `${dia} ${MESES[mes - 1]}`;
export const cuando = (dias: number): string => (dias === 0 ? "Hoy" : dias === 1 ? "Mañana" : `En ${dias} días`);

/** La letra de su disco: la primera de su nombre, en mayúscula. */
export const inicial = (nombre: string): string => (nombre.trim().match(/\p{L}|\p{N}/u)?.[0] ?? "?").toLocaleUpperCase("es-MX");

/** Cómo se reparten por círculo; los vacíos no salen. */
export function porCirculo(personas: Persona[]): { circulo: (typeof CIRCULOS)[number]; personas: Persona[] }[] {
  return CIRCULOS.map((circulo) => ({ circulo, personas: personas.filter((p) => p.circulo === circulo.circulo) })).filter((g) => g.personas.length > 0);
}
