import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { anioVer } from "./anio.ts";
import { avisosVer } from "./avisos.ts";
import { traerDeSteam } from "./steam.ts";
import { traerDeTrakt } from "./trakt.ts";

export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosVer, anio: anioVer }, sincronizadores: { "steam.juegos": traerDeSteam, "trakt.titulos": traerDeTrakt } });
