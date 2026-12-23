import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosCasa } from "./avisos.ts";
import { semanaCasa } from "./semana.ts";
import { anioCasa } from "./anio.ts";

// La plantilla genérica «casa» (en el núcleo) sigue siendo la que se elige al crear un área; un área hecha con ella se
// convierte con `casa.convertir_area` (la web lo ofrece con «Activar»), y `casa.crear_casa` crea una ya del módulo.
export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosCasa, semana: semanaCasa, anio: anioCasa } });
