import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosFinanzas } from "./avisos.ts";
import { semanaFinanzas } from "./semana.ts";
import { anioFinanzas } from "./anio.ts";

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosFinanzas, semana: semanaFinanzas, anio: anioFinanzas } });
