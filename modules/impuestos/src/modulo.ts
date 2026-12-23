import { defineModule } from "@nodo/plugin-sdk";
import { acciones, base } from "./acciones.ts";
import { avisosImpuestos } from "./avisos.ts";

// El área genérica «Impuestos» sigue siendo la que llega de otra aplicación; se convierte con `impuestos.convertir_impuestos` (la web
// lo ofrece con «Activar»), y `impuestos.crear_impuestos` crea una ya del módulo.
export const modulo = defineModule({ ...base, acciones, avisos: avisosImpuestos });
