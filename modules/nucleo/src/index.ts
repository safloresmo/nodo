import type { ActionDef } from "@nodo/plugin-sdk";
import { acceso } from "./acceso.ts";
import { armado } from "./armar.ts";
import { avisos } from "./avisos.ts";
import { busqueda } from "./buscar.ts";
import { conexiones } from "./conexiones/acciones.ts";
import { aplicaciones } from "./conexiones/oauth.ts";
import { cuenta } from "./cuenta.ts";
import { dias } from "./dia.ts";
import { definicion } from "./definicion.ts";
import { documentos } from "./documentos.ts";
import { regalos } from "./regalos.ts";
import { eliminar } from "./eliminar.ts";
import { enlaces } from "./enlaces.ts";
import { espacios } from "./espacios.ts";
import { integraciones } from "./integraciones.ts";
import { libro } from "./libro.ts";
import { llaves } from "./llaves.ts";
import { llavesEditar } from "./llaves-editar.ts";
import { leerEnlace } from "./leer-enlace.ts";
import { logos } from "./logos.ts";
import { notas } from "./notas.ts";
import { operador } from "./operador.ts";
import { plantillaEnlace } from "./plantilla-enlace.ts";
import { plantillas } from "./plantillas/acciones.ts";
import { registros } from "./registros.ts";
import { webhooks } from "./webhooks.ts";
import { widgets } from "./widgets.ts";

// Las operaciones genéricas del núcleo, en el vocabulario de quien usa Nodo.
// Un archivo por tema; aquí solo se juntan.
export const acciones: ActionDef[] = [...registros, ...definicion, ...espacios, ...acceso, ...operador, ...busqueda, ...llaves, ...llavesEditar, ...libro, ...notas, ...integraciones, ...conexiones, ...aplicaciones, ...widgets, ...plantillas, ...eliminar, ...avisos, ...dias, ...documentos, ...regalos, ...armado, ...cuenta, ...enlaces, ...plantillaEnlace, ...webhooks, ...logos, ...leerEnlace];

export { instrucciones, temas } from "./guia.ts";
export { DIAS_DE_GRACIA, fraseDeBorrado } from "./cuenta.ts";
export { type IdentidadDeAcceso, type SalidaDeExportacion, exportarDatos } from "./exportar-datos.ts";
export { COLECCIONES_DE_GUIA, DEFINICION_DE_EJEMPLO, EJEMPLOS_DE_BLOQUE, EJEMPLOS_DE_CAMPO } from "./guia-ejemplos.ts";
export { conectores } from "./integraciones.ts";
export { CLASES_DE_WIDGET } from "./widgets.ts";
export { catalogo } from "./catalogo/index.ts";
export { configurarConexiones } from "./conexiones/entorno.ts";
export { type FinDeAutorizacion, type InicioDeAutorizacion, type ResultadoDeAutorizacion, iniciarAutorizacion, procesarAviso, terminarAutorizacion } from "./conexiones/oauth.ts";
export { aplicarPlantilla, validarPlantilla } from "./plantillas/index.ts";
