import { cantidadTexto, escalar } from "@nodo/core";

// Escalar una receta: la cantidad se multiplica por las porciones pedidas entre las originales. La receta no cambia. La regla de
// redondeo vive en @nodo/core (escalar), la misma que usa la ficha.

export { escalar };

export interface Ingrediente {
  cantidad?: number | null;
  unidad?: string | null;
  nombre: string;
}

export const escalarIngredientes = (ingredientes: Ingrediente[], desde: number, hasta: number) =>
  ingredientes.map((i) => ({ ...i, cantidad: i.cantidad == null ? null : escalar(i.cantidad, i.unidad, desde, hasta, i.nombre) }));

/** «1 1/2 tazas», «4», «400 g»: la cantidad y la unidad como se dirían (sin el nombre; es lo que va al súper). */
export const texto = (i: Ingrediente): string => cantidadTexto(i.cantidad, i.unidad);
