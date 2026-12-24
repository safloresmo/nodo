import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { anioVer } from "./anio.ts";
import { avisosVer } from "./avisos.ts";

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosVer, anio: anioVer } });
