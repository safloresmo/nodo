import type { FieldDef } from "@nodo/core";

/** Si al abrir el registro hay que apagar su marca `nueva`. */
export function debeApagarNueva(campos: Record<string, FieldDef>, datos: Record<string, unknown>, escribe: boolean): boolean {
  return escribe && datos.nueva === true && campos.nueva?.tipo === "booleano";
}
