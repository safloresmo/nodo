import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosProyectos } from "./avisos.ts";
import { semanaProyectos } from "./semana.ts";
import { anioProyectos } from "./anio.ts";

// La plantilla genérica «proyectos» (en el núcleo) sigue siendo la que se elige al crear un área; un área hecha con ella se
// convierte con `proyectos.convertir_proyectos` (la web lo ofrece con «Activar»), y `proyectos.crear_proyectos` crea una ya del módulo.
export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosProyectos, semana: semanaProyectos, anio: anioProyectos } });
