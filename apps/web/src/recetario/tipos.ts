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
