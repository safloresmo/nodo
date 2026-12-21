import { DomainError } from "@nodo/core";

/** El SQLSTATE con que las funciones de la base rechazan una invariante (migración 0007). */
export const INVARIANT = "NI001";
/** El SQLSTATE con que la base niega algo que solo puede una persona o el módulo dueño (migración 0016). */
export const DENIED = "NI003";

/** Una invariante de la base se vuelve `invalido` con su mensaje, y una regla de quién escribe, `sin_permiso`; lo demás sigue siendo un fallo. */
export const fromInvariant = (error: unknown): unknown => {
  const code = (error as { code?: string }).code;
  if (code === INVARIANT) return new DomainError("invalido", (error as Error).message);
  if (code === DENIED) return new DomainError("sin_permiso", (error as Error).message);
  return error;
};
