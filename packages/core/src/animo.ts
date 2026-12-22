// «Cómo te sientes»: lo que la persona anota de su ánimo y sus síntomas, y las cuentas simples que se hacen con eso.
// Nada aquí diagnostica, aconseja ni dice que una cosa cause otra: solo cuenta días.

export const NIVELES_DE_ANIMO = ["Muy bajo", "Bajo", "Regular", "Bien", "Muy bien"] as const;
export const FUERZAS = ["Nada", "Leve", "Medio", "Fuerte"] as const;
/** Los síntomas con los que arranca cada persona; los demás los elige ella. */
export const SINTOMAS_INICIALES = ["Dolor de cabeza", "Cansancio", "Dolor de espalda"] as const;
export const MAX_SINTOMAS = 12;
export const MAX_NOTA = 500;
/** Hasta cuántos días atrás se puede corregir un día. */
export const DIAS_CORREGIBLES = 30;
/** Días con las dos cosas anotadas que hacen falta para comparar, y los que debe tener cada lado. */
export const MIN_DIAS_PARA_COMPARAR = 10;
export const MIN_DIAS_POR_LADO = 3;
/** Los dos lados se consideran iguales si sus proporciones difieren menos de esto (20 puntos). */
export const DIFERENCIA_MINIMA = 0.2;

export const nombreDeAnimo = (n: number): string => NIVELES_DE_ANIMO[n - 1] ?? "";
export const esAnimoBueno = (n: number | null | undefined): boolean => n === 4 || n === 5;

/** Un día con lo que se sabe de dos cosas; `null` es «no se anotó», que nunca cuenta como «no». */
export interface DiaCruzado {
  fecha: string;
  resultado: boolean | null;
  factor: boolean | null;
}
export type EstadoDeCoincidencia = "alcanza" | "no_alcanza" | "parecidos";
export interface Coincidencia {
  estado: EstadoDeCoincidencia;
  /** Días con las dos cosas anotadas. */
  anotados: number;
  /** Los días con el factor: en cuántos hubo el resultado. */
  con: { si: number; de: number };
  /** Los demás días (con las dos cosas anotadas). */
  sin: { si: number; de: number };
}

/**
 * Cuenta, entre los días con las dos cosas anotadas, en cuántos hubo el resultado cuando estaba el factor y cuando no.
 * - «no_alcanza»: menos de 10 días con las dos cosas, o un lado con menos de 3.
 * - «parecidos»: los dos lados salen casi iguales (menos de 20 puntos de diferencia): no hay nada que mostrar.
 */
export function coincidencia(dias: readonly DiaCruzado[]): Coincidencia {
  const ambos = dias.filter((d) => d.resultado !== null && d.factor !== null);
  const con = { si: 0, de: 0 };
  const sin = { si: 0, de: 0 };
  for (const d of ambos) {
    const lado = d.factor ? con : sin;
    lado.de++;
    if (d.resultado) lado.si++;
  }
  const base = { anotados: ambos.length, con, sin };
  if (ambos.length < MIN_DIAS_PARA_COMPARAR || con.de < MIN_DIAS_POR_LADO || sin.de < MIN_DIAS_POR_LADO) return { estado: "no_alcanza", ...base };
  if (Math.abs(con.si / con.de - sin.si / sin.de) < DIFERENCIA_MINIMA) return { estado: "parecidos", ...base };
  return { estado: "alcanza", ...base };
}

/**
 * El sueño que se compara con un día es el de la noche que terminó esa mañana: lo que el reloj anota con la fecha del día en que
 * uno despierta. Un día sin dato de sueño o con el día sin terminar queda en `null`.
 */
export const suenoDeAnoche = (suenoPorFecha: ReadonlyMap<string, number | null>, fecha: string): number | null => suenoPorFecha.get(fecha) ?? null;

/** Cuántos días hubo de cada nivel. */
export function repartoDeAnimo(niveles: readonly number[]): { nivel: number; nombre: string; dias: number }[] {
  return NIVELES_DE_ANIMO.map((nombre, i) => ({ nivel: i + 1, nombre, dias: niveles.filter((n) => n === i + 1).length })).reverse();
}

/** «6 de 8 días»: el singular solo cuando es uno. */
export const cuentaDeDias = (si: number, de: number): string => `${si} de ${de} ${de === 1 ? "día" : "días"}`;
