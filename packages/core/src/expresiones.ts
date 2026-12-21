// Lenguaje de expresiones para campos calculados (docs/formulas.md). Puro: nivel 0, sin reloj, red ni entorno.
import { type Limites, type ErrorExpr, analizar } from "./expresiones-sintaxis.ts";
import { type Dependencias, type Esquemas, type Tipo, comprobar } from "./expresiones-tipos.ts";

export { LIMITES_POR_OMISION, limitesConfigurados, formatearError, analizar } from "./expresiones-sintaxis.ts";
export type { Limites, ErrorExpr, Nodo, Analisis } from "./expresiones-sintaxis.ts";
export { NOMBRES_FUNCIONES, comprobar, descripcionTipo } from "./expresiones-tipos.ts";
export type { CampoCalculado, CampoExpr, ColeccionExpr, Esquemas, Tipo, Dependencias, DepCampo, Comprobacion } from "./expresiones-tipos.ts";
export { compilarDefiniciones, compilarFormula, claveCampo } from "./expresiones-definir.ts";
export type { Compilacion, Compilado, ResultadoFormula } from "./expresiones-definir.ts";
export { crearEvaluador } from "./expresiones-evaluar.ts";
export { redondeoMitad } from "./money.ts";
export type { Evaluador, Dinero, Valor, Resultado, RegistroExpr, Fuente, Entorno } from "./expresiones-evaluar.ts";

export interface ResultadoDependencias {
  errores: ErrorExpr[];
  dependencias: Dependencias;
  tipo: Tipo;
}

/** De qué campos y colecciones depende una fórmula, aunque tenga errores (entonces, de lo que sí se pudo leer). */
export function dependenciasDe(formula: string, coleccion: string, esquemas: Esquemas, limites?: Partial<Limites>): ResultadoDependencias {
  const a = analizar(formula, limites);
  if (!a.ok) return { errores: a.errores, dependencias: { campos: [], colecciones: [coleccion], usaHoy: false }, tipo: { base: "error" } };
  const c = comprobar(a.ast, coleccion, esquemas, { limites });
  return { errores: c.errores, dependencias: c.dependencias, tipo: c.tipo };
}
