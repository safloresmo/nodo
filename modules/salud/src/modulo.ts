import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosSalud } from "./avisos.ts";
import { traerDeFatSecret } from "./fatsecret.ts";
import { semanaSalud } from "./semana.ts";
import { anioSalud } from "./anio.ts";
import { traerDeHevy } from "./hevy.ts";
import { traerDeWithings } from "./withings.ts";

// Hevy trae entrenamientos, ejercicios y series; Withings, pesajes y composición corporal; FatSecret, el total de cada día de comidas (los conversores puros están en servicios.ts).
export const modulo = defineModule({ ...base, acciones, avisos: { ...avisosSalud, semana: semanaSalud, anio: anioSalud }, sincronizadores: { "hevy.entrenos": traerDeHevy, "withings.pesajes": traerDeWithings, "fatsecret.comidas": traerDeFatSecret } });
