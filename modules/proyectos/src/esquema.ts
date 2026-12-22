import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de Proyectos. Las cuatro de la plantilla genérica conservan sus claves y campos, para que un área hecha con
// ella se convierta en área del módulo sin perder nada; `hitos` es nueva. Los campos que la plantilla no tenía son `alta`, no
// `requerido`: los registros que ya existen no los traen.

export const ETAPAS = ["Idea", "Diseño", "Construcción", "Pruebas", "Lanzado", "En pausa"] as const;
export const PRIORIDADES = ["Alta", "Media", "Baja"] as const;
export const ESTADOS_DE_TAREA = ["Por hacer", "En curso"] as const;
export const REPETICIONES = ["Cada semana", "Cada dos semanas", "Cada mes", "Cada año"] as const;
export const INTERESES = ["Mucho", "Algo", "Poco"] as const;

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
const relacion = (etiqueta: string, coleccion: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "relacion", etiqueta, coleccion, ...extra });

export const colecciones: Record<string, ModuleCollection> = {
  proyectos: {
    nombre: "Proyectos",
    campos: {
      nombre: texto("Proyecto", { requerido: true }),
      etapa: opcion("Etapa", ETAPAS, { requerido: true }),
      avance: { tipo: "entero", etiqueta: "Avance (%)", minimo: 0, maximo: 100 },
      siguiente: texto("Siguiente paso"),
      enlace: { tipo: "enlace", etiqueta: "Enlace o repositorio" },
      inicio: fecha("Empezó el"),
      objetivo: fecha("Fecha objetivo"),
      etapa_desde: fecha("En esta etapa desde"),
      nota: texto("Nota"),
      descripcion: texto("Descripción"),
      portada: { tipo: "imagen", etiqueta: "Portada" },
      favorito: casilla("Fijado"),
    },
  },
  tareas: {
    nombre: "Tareas",
    campos: {
      tarea: texto("Tarea", { requerido: true }),
      proyecto: relacion("Proyecto", "proyectos", { requerido: true }),
      hecha: casilla("Hecha"),
      vence: fecha("Vence"),
      prioridad: opcion("Prioridad", PRIORIDADES),
      estado: opcion("Estado", ESTADOS_DE_TAREA),
      depende_de: relacion("Depende de", "tareas"),
      horas: { tipo: "numero", etiqueta: "Horas estimadas", minimo: 0, maximo: 200 },
      hecha_el: fecha("Hecha el"),
      repite: opcion("Se repite", REPETICIONES),
      // el día del mes de la serie: un 31 que cayó en febrero vuelve al 31 en los meses largos
      repite_dia: { tipo: "entero", etiqueta: "Día del mes de la serie", oculto: true, minimo: 1, maximo: 31 },
    },
  },
  hitos: {
    nombre: "Hitos",
    campos: {
      hito: texto("Hito", { requerido: true }),
      proyecto: relacion("Proyecto", "proyectos", { requerido: true }),
      fecha: fecha("Fecha objetivo", { requerido: true }),
      cumplido: casilla("Cumplido"),
      cumplido_el: fecha("Cumplido el"),
    },
  },
  ideas: {
    nombre: "Ideas",
    campos: {
      idea: texto("Idea", { requerido: true }),
      detalle: texto("Detalle"),
      interes: opcion("Qué tanto me interesa", INTERESES),
    },
  },
  bitacora: {
    nombre: "Bitácora",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      proyecto: relacion("Proyecto", "proyectos"),
      entrada: texto("Qué hice o aprendí", { requerido: true }),
      horas: { tipo: "numero", etiqueta: "Horas", minimo: 0, maximo: 24 },
    },
  },
};

export const CLAVES = Object.keys(colecciones);
/** Las de la plantilla genérica: una conversión las encuentra ya hechas. */
export const DE_PLANTILLA = ["proyectos", "tareas", "ideas", "bitacora"];
