import type { FieldDef } from "@nodo/core";

// Una plantilla de área es solo datos: qué colecciones, qué tableros y, si se quiere, unos registros
// de ejemplo. Quien la aplica (nucleo) la valida con los mismos validadores de siempre y la escribe
// por la puerta de escritura. Cualquier módulo aporta las suyas con `registrarPlantilla`.

export interface PlantillaColeccion {
  nombre: string;
  /** Para qué sirve, en una frase: se muestra en la vista previa. */
  para: string;
  campos: Record<string, FieldDef>;
}

export interface PlantillaBloque {
  id: string;
  tipo: string;
  ancho?: number;
  /** Como las de un bloque, pero «coleccion» lleva la clave de la colección de la plantilla, no un id. */
  opciones: Record<string, unknown>;
  /** En el teléfono queda detrás de «Más» hasta que se abre. */
  plegado?: boolean;
}

export interface PlantillaTablero {
  nombre: string;
  /** Qué se ve ahí, en una frase. */
  para: string;
  bloques: PlantillaBloque[];
  orden_movil?: string[];
}

export interface Plantilla {
  /** Slug estable: `casa`, `viajes`. */
  id: string;
  nombre: string;
  descripcion: string;
  /** El módulo del área que nace: decide el acento. «libre» no lleva ninguno. */
  modulo: string;
  /** Las colecciones, por clave. Una relación apunta a una que va antes en esta lista. */
  colecciones?: Record<string, PlantillaColeccion>;
  tableros?: PlantillaTablero[];
  /**
   * Registros de ejemplo por clave de colección. Fechas: «hoy», «hoy+3», «hoy-2». Una relación:
   * «@clave:0» es el primer ejemplo de esa colección. Todos llevan «(ejemplo)» en su texto.
   */
  ejemplos?: Record<string, Record<string, unknown>[]>;
  /** Si el módulo ya tiene su propia acción para crear el área, su id: la web la llama en vez de la genérica. */
  via?: string;
  /** Solo con `via`: lo que trae, a mano, porque no hay definición que mirar. */
  vista?: { colecciones: { nombre: string; para: string }[]; tableros: { nombre: string; para: string }[] };
}

export const definePlantilla = (p: Plantilla): Plantilla => p;

const plantillas = new Map<string, Plantilla>();

/** Añade una plantilla al registro. El id no se repite. */
export function registrarPlantilla(p: Plantilla): void {
  if (!/^[a-z][a-z0-9_]*$/.test(p.id)) throw new Error(`id de plantilla inválido: ${p.id}`);
  if (plantillas.has(p.id)) throw new Error(`plantilla repetida: ${p.id}`);
  plantillas.set(p.id, p);
}

export const listarPlantillas = (): Plantilla[] => [...plantillas.values()];
export const plantillaPorId = (id: string): Plantilla | undefined => plantillas.get(id);
