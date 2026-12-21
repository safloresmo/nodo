/** Lista cerrada: es parte del contrato con la web y con la API (docs/arquitectura.md §7). */
export const ERROR_CODES = ["invalido", "sin_sesion", "sin_permiso", "no_existe", "conflicto", "repetido", "limite", "no_disponible"] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export class DomainError extends Error {
  code: ErrorCode;
  detail: unknown;

  constructor(code: ErrorCode, message: string, detail?: unknown) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.detail = detail;
  }
}

/** Un problema de una definición (esquema, tablero, área): dónde está, qué pasa y cómo se arregla. */
export interface Problema {
  donde: string;
  mensaje: string;
  arreglo: string;
}

/** A lo más cuántos problemas viajan en el detalle: una definición enorme no llena la respuesta. */
export const TOPE_DE_PROBLEMAS = 50;

/**
 * El `invalido` de una definición con todos sus problemas. El mensaje es el del primero (quien solo lee el mensaje
 * sigue enterándose de lo mismo) y avisa de cuántos más hay; el detalle trae la lista completa.
 */
export function invalidoCon(problemas: Problema[]): DomainError {
  const [primero, ...resto] = problemas;
  const mensaje = primero ? `${primero.mensaje}${resto.length ? ` (y ${resto.length} problema${resto.length === 1 ? "" : "s"} más: mira «detalle.errores»)` : ""}` : "la definición no es válida";
  return new DomainError("invalido", mensaje, { errores: problemas.slice(0, TOPE_DE_PROBLEMAS), total: problemas.length });
}
