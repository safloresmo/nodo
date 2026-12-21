// Decisiones de los gestos táctiles (atrás desde el borde, entre tableros, bajar una hoja). Todo lo que se
// decide con números y con la cadena de elementos va aquí; el DOM lo toca useGestos.ts.

export const BORDE = 24;
export const FIJAR = 10;
const UMBRAL = 0.35;
const RAPIDO = 0.5; // px por ms

export type Eje = "x" | "y";

/** Un elemento de la cadena del toque, de adentro hacia afuera, con lo que importa para decidir si el gesto puede empezar. */
export type Pieza = { tag: string; sinGestos?: boolean; editable?: boolean; desplazaEnX?: boolean };

/** Dónde no arrancan: campos de texto, lo marcado con data-sin-gestos y lo que ya se desplaza en horizontal. */
export function bloqueado(cadena: Pieza[]): boolean {
  return cadena.some((p) => p.sinGestos || p.editable || p.desplazaEnX || /^(INPUT|TEXTAREA|SELECT)$/i.test(p.tag));
}

/** Solo el dedo, y desde el borde izquierdo si es el gesto de atrás. */
export const arranca = (tipo: string, x: number, borde: boolean) => tipo === "touch" && (!borde || x <= BORDE);

/** Fija la dirección tras FIJAR px; antes de eso, null. */
export function fijarEje(dx: number, dy: number): Eje | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < FIJAR) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

/** Pasa del umbral (~35 % de lo ancho o alto) o va rápido. `ms` es lo que duró el gesto. */
export const pasa = (d: number, tam: number, ms: number) => d >= tam * UMBRAL || (d >= 40 && d / Math.max(ms, 1) >= RAPIDO);

/** Cuánto se mueve el contenido por lo que se movió el dedo: sigue, pero cada vez menos. */
export const resistir = (d: number) => Math.max(d, 0) * 0.6;

/** Tablero vecino: el siguiente al deslizar a la izquierda (dx < 0), el anterior a la derecha; null en los extremos. */
export function vecino(ids: string[], actual: string, dx: number): string | null {
  const i = ids.indexOf(actual);
  return i < 0 ? null : (ids[i + (dx < 0 ? 1 : -1)] ?? null);
}
