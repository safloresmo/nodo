import { cantidadTexto } from "@nodo/core";

// Escalar una receta: la cantidad se multiplica por las porciones pedidas entre las originales. La receta no cambia.

const CUARTOS = new Set(["taza", "tazas", "cucharada", "cucharadas", "cucharadita", "cucharaditas"]);
const MEDIOS = new Set(["pieza", "piezas"]);

export interface Ingrediente {
  cantidad?: number | null;
  unidad?: string | null;
  nombre: string;
}

/** La cantidad para `hasta` porciones, redondeada para leerse: cuartos en tazas y cucharadas, medios en piezas, 2 decimales en lo demás. */
export function escalar(cantidad: number, unidad: string | null | undefined, desde: number, hasta: number): number {
  const v = (cantidad * hasta) / desde;
  const u = (unidad ?? "").trim().toLowerCase();
  const paso = CUARTOS.has(u) ? 0.25 : MEDIOS.has(u) ? 0.5 : 0;
  if (!paso) return Math.round(v * 100) / 100;
  // lo que no llega ni a un paso no se redondea a cero: se queda en el paso más chico
  return v > 0 ? Math.max(paso, Math.round(v / paso) * paso) : 0;
}

export const escalarIngredientes = (ingredientes: Ingrediente[], desde: number, hasta: number) =>
  ingredientes.map((i) => ({ ...i, cantidad: i.cantidad == null ? null : escalar(i.cantidad, i.unidad, desde, hasta) }));

/** «1 1/2 tazas», «4», «400 g»: la cantidad y la unidad como se dirían (sin el nombre; es lo que va al súper). */
export const texto = (i: Ingrediente): string => cantidadTexto(i.cantidad, i.unidad);
