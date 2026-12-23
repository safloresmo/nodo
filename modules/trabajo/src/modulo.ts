import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosTrabajo } from "./avisos.ts";
import { semanaTrabajo } from "./semana.ts";
import { anioTrabajo } from "./anio.ts";

// El área se crea con `trabajo.crear_trabajo` (turnos y, si se pide, tareas) y se le trae lo de otra área genérica con
// `trabajo.traer_a_trabajo`. La plantilla genérica «trabajo» (en el núcleo) sigue siendo la de oficina y no cambia.
export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosTrabajo, semana: semanaTrabajo, anio: anioTrabajo } });
