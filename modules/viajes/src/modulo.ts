import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosViajes } from "./avisos.ts";

export const modulo = defineModule({ ...base, acciones, avisos: avisosViajes });
