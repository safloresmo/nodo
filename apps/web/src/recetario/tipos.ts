export interface Resumen {
  id: string;
  nombre: string;
  autor: string | null;
  tipo_comida: string;
  cocina: string | null;
  porciones: number;
  minutos_total: number;
  dificultad: string;
  etiquetas: string[];
  guardadas: number;
  guardada: boolean;
  mia: boolean;
  con_foto: boolean;
  archivada: boolean;
  version: number;
  /** Solo con «Con lo que tengo»: las frases que lleva la tarjeta. */
  extra?: string[];
  /** Con tus precios; solo si se pidió «con_costo». */
  costo?: { por_porcion_centavos: number | null; completo: boolean; faltan: number; con_precio: number };
}
export interface Ingrediente {
  cantidad?: number | null;
  unidad?: string | null;
  nombre: string;
}
export interface Receta extends Resumen {
  minutos_preparacion: number;
  minutos_coccion: number;
  fuente_nombre: string | null;
  fuente_url: string | null;
  fuente_licencia: string | null;
  porciones_originales: number;
  ingredientes: Ingrediente[];
  pasos: string[];
}

export interface LineaDeCosto {
  indice: number;
  ingrediente: string;
  cantidad: number | null;
  unidad: string | null;
  texto: string;
  estado: "con_precio" | "sin_precio" | "sin_conversion" | "sin_cantidad" | "no_contada";
  costo_centavos: number | null;
  precio: { centavos: number; frase: string; origen: string; fuente: "propio" | "casa"; fecha: string | null } | null;
}
export interface CostoLeido {
  porciones: number;
  total_centavos: number | null;
  por_porcion_centavos: number | null;
  al_menos: boolean;
  completo: boolean;
  ingredientes_contados: number;
  con_precio: number;
  faltan: number;
  ingredientes: LineaDeCosto[];
}
