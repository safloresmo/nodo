import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosFinanzas } from "./avisos.ts";

export const modulo = defineModule({ ...base, acciones, avisos: avisosFinanzas });
