export interface Op { p: [number, number][]; f: string | null; s: string | null; lw: number; a: number; c?: false }
export interface Dib { w: number; h: number; ops: Op[] }
export interface Toma { forma: string | null; color: string }
export function encajar(t: string, ancho: number, tam: number, lineas?: number, negrita?: boolean, minimo?: number): { t: string; tam: number; n: number };
export const plural: (n: number, uno: string, varios: string) => string;
export const diasTexto: (n: number) => string;
export const horaCorta: (h: string) => string;
export const diasPara: (fecha: string, hoy: string) => number;
export const limpiarEvento: (texto: string, hora: string) => string;
export function estadoPuedes(d: { negativo?: boolean; sin_margen?: boolean; forma?: number[] }): "No alcanza" | "Vas justo" | "Vas bien";
export function lineasDeBloqueo(v: { clase: string; nombre: string; datos: any }): [string, string, string, string];
export function dibTira(forma: number[], w: number, h: number): Dib;
export function tipoDePlatillo(nombre: string, titulo?: string): string;
export function dibPlatillo(nombre: string, titulo?: string): Dib;
export function dibPastilla(tipo: string | null, hex: string): Dib;
export function dibPastillas(tomas: Toma[], w: number, h: number): Dib;
export function dibCanasta(n: number, cosas: { cosa: string }[]): Dib;
export function dibAuto(tipo: string, hex: string): Dib;
export const recorta: (t: string, n: number) => string;
