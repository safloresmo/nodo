import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosAuto } from "./avisos.ts";
import { semanaAuto } from "./semana.ts";
import { anioAuto } from "./anio.ts";

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosAuto, semana: semanaAuto, anio: anioAuto } });
