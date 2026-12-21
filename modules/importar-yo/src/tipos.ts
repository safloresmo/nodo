// Las formas que cruzan el lector, la traducción y la escritura. «Yo» es el proyecto anterior.

export interface RegistroYo {
  id: string;
  datos: Record<string, any>;
  archivado: boolean;
  huella: string | null;
}
export interface ColeccionYo {
  id: string;
  nombre: string;
  esquema: { campos: Record<string, Record<string, any>> };
  archivada: boolean;
  registros: RegistroYo[];
}
export interface TableroYo {
  id: string;
  nombre: string;
  definicion: Record<string, any>;
  archivado: boolean;
}
export interface RenglonYo {
  id: string;
  /** El registro de «yo» al que se refiere; null si el renglón es de un área, una colección o un tablero. */
  registro: string | null;
  cuando: string;
  autor: string;
  accion: string;
  tipo: string;
  antes: unknown;
  despues: unknown;
  motivo: string | null;
}
export interface AreaYo {
  id: string;
  nombre: string;
  cerrada: boolean;
  colecciones: ColeccionYo[];
  tableros: TableroYo[];
  libro: RenglonYo[];
  /** Cuántas fotos diarias tenía: solo se cuentan, no se importan. */
  fotos: number;
}
export interface ExportacionYo {
  /** Día de la exportación, AAAA-MM-DD. */
  fecha: string;
  areas: AreaYo[];
  /** Áreas que no se leyeron y por qué; nunca su contenido. */
  omitidas: { area: string; motivo: "finanzas" | "personal" | "pedida" }[];
}

/** Algo que el dueño debe saber de la traducción. Nunca lleva valores: solo dónde y de qué clase. */
export interface Aviso {
  codigo: string;
  /** «área», «área.colección», «área.colección.campo» o «área/tablero n/bloque id». */
  donde: string;
  detalle?: string;
}
