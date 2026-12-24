// Lo que trae una especie de Perenual y cómo se dice en español.

const RIEGO: Record<string, string> = { frequent: "riego frecuente", average: "riego moderado", minimum: "riego escaso", none: "casi sin riego" };
const LUZ: Record<string, string> = { full_shade: "sombra", part_shade: "media sombra", sun_part_shade: "sol y algo de sombra", full_sun: "pleno sol" };
const norma = (t: string) => t.toLowerCase().replace(/[\s-]+/g, "_");

export interface Especie {
  common_name?: string;
  scientific_name?: string[];
  watering?: string;
  sunlight?: string[];
}

/** La primera especie de la respuesta, o null si no hay. */
export const especieDe = (contenido: unknown): Especie | null => {
  const data = (contenido as { data?: unknown } | null)?.data;
  const e = Array.isArray(data) ? (data[0] as Especie | undefined) : undefined;
  return e && typeof e === "object" ? e : null;
};

export const riegoTexto = (e: Especie) => (e.watering ? RIEGO[norma(e.watering)] ?? e.watering : null);
export const luzTexto = (e: Especie) => (e.sunlight?.length ? e.sunlight.map((l) => LUZ[norma(l)] ?? l).join(", ") : null);
