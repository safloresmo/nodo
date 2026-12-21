import { defineModule } from "@nodo/plugin-sdk";
import { accionesRecetario, base } from "./acciones.ts";

export const modulo = defineModule({ ...base, acciones: accionesRecetario() });
