import { defineModule } from "@nodo/plugin-sdk";
import { accionesEstudio, base } from "./acciones.ts";
import { anioEstudio } from "./anio.ts";
import { avisosEstudio } from "./avisos.ts";

export const modulo = defineModule({ ...base, acciones: accionesEstudio(), avisos: { ...avisosEstudio, anio: anioEstudio } });
