// Lo que trae la ficha de una raza de TheDogAPI o TheCatAPI.
export interface Raza {
  name: string;
  origin?: string;
  temperament?: string;
  life_span?: string;
  weight?: { metric?: string };
  description?: string;
}

/** La primera raza de la respuesta del servicio, o null si no trae ninguna con nombre. */
export const razaDe = (contenido: unknown): Raza | null => {
  const lista = Array.isArray(contenido) ? contenido : [];
  const r = lista[0] as Raza | undefined;
  return r && typeof r.name === "string" ? r : null;
};
