// Lo que la página del Recetario sabe de las recetas, sin pantalla: los filtros como entrada de la acción y las cantidades escaladas.

export const TIPOS = [
  ["desayuno", "Desayuno"],
  ["comida", "Comida"],
  ["cena", "Cena"],
  ["postre", "Postre"],
  ["botana", "Botana"],
  ["bebida", "Bebida"],
] as const;
export const DIFICULTADES = [
  ["facil", "Fácil"],
  ["media", "Media"],
  ["dificil", "Difícil"],
] as const;
export const TIEMPOS = [
  ["hasta_15", "Hasta 15 min"],
  ["hasta_30", "Hasta 30 min"],
  ["hasta_60", "Hasta 1 h"],
  ["mas_de_60", "Más de 1 h"],
] as const;
export const ORDENES = [
  ["recientes", "Más recientes"],
  ["rapidas", "Más rápidas"],
  ["guardadas", "Más guardadas"],
] as const;
export const MOTIVOS = [
  ["spam", "Es spam"],
  ["ofensivo", "Es ofensiva"],
  ["no_es_receta", "No es una receta"],
  ["otro", "Otro"],
] as const;

export const etiquetaDe = (lista: readonly (readonly [string, string])[], clave: string): string => lista.find(([k]) => k === clave)?.[1] ?? clave;

export interface Filtros {
  pestana: "todas" | "guardadas" | "mias";
  texto: string;
  tiempo: string;
  tipo_comida: string;
  cocina: string;
  ingredientes: string[];
  orden: string;
}
export const SIN_FILTROS: Filtros = { pestana: "todas", texto: "", tiempo: "", tipo_comida: "", cocina: "", ingredientes: [], orden: "recientes" };

/** Los filtros como los pide `recetario.buscar_recetas`: lo vacío no se manda. */
export function entradaDeBusqueda(f: Filtros, despues?: string): Record<string, unknown> {
  const e: Record<string, unknown> = { pestana: f.pestana, orden: f.orden };
  if (f.texto.trim()) e.texto = f.texto.trim();
  if (f.tiempo) e.tiempo = f.tiempo;
  if (f.tipo_comida) e.tipo_comida = f.tipo_comida;
  if (f.cocina.trim()) e.cocina = f.cocina.trim();
  if (f.ingredientes.length) e.ingredientes = f.ingredientes;
  if (despues) e.despues = despues;
  return e;
}

/** «45 min», «1 h», «1 h 30 min». */
export function minutosTexto(m: number): string {
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 60)} h`;
}

const CUARTOS = new Set(["taza", "tazas", "cucharada", "cucharadas", "cucharadita", "cucharaditas"]);
const MEDIOS = new Set(["pieza", "piezas"]);

/** La cantidad para `hasta` porciones, redondeada como la del servidor: cuartos en tazas y cucharadas, medios en piezas, 2 decimales en lo demás. */
export function escalar(cantidad: number, unidad: string | null | undefined, desde: number, hasta: number): number {
  const v = (cantidad * hasta) / desde;
  const u = (unidad ?? "").trim().toLowerCase();
  const paso = CUARTOS.has(u) ? 0.25 : MEDIOS.has(u) ? 0.5 : 0;
  if (!paso) return Math.round(v * 100) / 100;
  return v > 0 ? Math.max(paso, Math.round(v / paso) * paso) : 0;
}

/** Las direcciones del Recetario dentro de un área: cada pestaña, ficha y edición tiene la suya. */
export const rutas = (area: string) => ({
  recetas: `/a/${area}/recetario/recetas`,
  crear: `/a/${area}/recetario/crear`,
  mias: `/a/${area}/recetario/mias`,
  ficha: (id: string) => `/a/${area}/recetario/receta/${id}`,
  cocinar: (id: string) => `/a/${area}/recetario/receta/${id}/cocinar`,
  editar: (id: string) => `/a/${area}/recetario/receta/${id}/editar`,
});

/** Si se llegó a la ficha desde la lista de esta misma sesión: «volver» entonces es atrás, y la lista conserva su posición. */
export const viaje = { adentro: false, cocina: false };
