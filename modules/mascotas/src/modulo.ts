import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { anioMascotas } from "./anio.ts";
import { avisosMascotas } from "./avisos.ts";

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosMascotas, anio: anioMascotas } });
