import type { Llavero, Pool } from "@nodo/db";
import type { ConnectorRegistry, OpcionesRed } from "@nodo/plugin-sdk";
import { type ConfigDeAvisos, avisarPersona, manejadoresDeAvisos } from "./avisos.ts";
import { type ConfigDeAlDia, manejadorDeAlDia } from "./al-dia.ts";
import { type Cola, type Manejador, type OpcionesDeCola, crearCola } from "./cola.ts";
import { type ConfigDeExportaciones, manejadorDeBorrado, manejadorDeExportacion, manejadorDeLimpieza } from "./cuenta.ts";
import { type ConfigDeImagenes, manejadorDeImagen } from "./imagenes.ts";
import { manejadorDeFotoDeReceta } from "./recetas.ts";
import { manejadorDeUbicar } from "./ubicar.ts";
import { manejadorDeVista } from "./vistas.ts";
import { manejadorDeLogo } from "./logos.ts";
import { manejadorDeSync } from "./sincronizar.ts";
import { manejadoresDeWebhooks } from "./webhooks.ts";

export * from "./al-dia.ts";
export * from "./almacen.ts";
export * from "./avisos.ts";
export * from "./cifrado.ts";
export * from "./cola.ts";
export * from "./cuenta.ts";
export * from "./imagenes.ts";
export * from "./recetas.ts";
export * from "./ubicar.ts";
export * from "./vistas.ts";
export * from "./logos.ts";
export * from "./push.ts";
export * from "./sincronizar.ts";
export * from "./webhooks.ts";
export * from "./zip.ts";

export interface ConfigDeTrabajos extends Partial<Omit<ConfigDeAvisos, "vapid">>, Pick<OpcionesDeCola, "reloj" | "cadaMs" | "programarCadaMs" | "arrendamientoMs" | "lote" | "plazoMs" | "huellas" | "alDiaCadaMs"> {
  pool: Pool;
  /** Sin las claves no hay avisos: la cola corre sin trabajos de aviso y no programa nada. */
  vapid: ConfigDeAvisos["vapid"] | null;
  /** Con la librería de servicios y la clave del servidor, las conexiones que traen datos se sincronizan solas. */
  conectores?: ConnectorRegistry;
  llavero?: Llavero | null;
  red?: OpcionesRed;
  /** Alternativa a la conexión de logo.dev: su clave publicable de entorno. Sin conexión ni clave, los logotipos salen del icono del propio sitio de cada marca. */
  logoToken?: string;
  /** Los topes de las fotos de los registros; por omisión, 100 MB por persona. */
  imagenes?: Pick<ConfigDeImagenes, "topePorPersona">;
  /** Exportar los datos de una persona y borrar su cuenta a su plazo; sin esto, ninguno de los dos corre. */
  exportaciones?: ConfigDeExportaciones;
  /** Con las acciones y las huellas de los módulos, cada área recibe sola lo nuevo de su módulo tras un despliegue. */
  alDia?: Pick<ConfigDeAlDia, "registro" | "pausaMs">;
}

/** Crea la cola con todos los trabajos del sistema. Quien llama decide cuándo `iniciar()`. */
export function crearTrabajos(config: ConfigDeTrabajos): Cola {
  const manejadores: Record<string, Manejador> = config.vapid ? manejadoresDeAvisos({ ...config, vapid: config.vapid }) : {};
  if (config.conectores && config.llavero) manejadores.sincronizar = manejadorDeSync({ pool: config.pool, conectores: config.conectores, llavero: config.llavero, red: config.red });
  // los webhooks firman con la clave de las conexiones: sin ella no hay secretos que abrir
  if (config.llavero) {
    const vapid = config.vapid;
    Object.assign(manejadores, manejadoresDeWebhooks({ pool: config.pool, llavero: config.llavero, red: config.red, avisar: vapid ? (t, clave, carga) => avisarPersona({ vapid, fetch: config.fetch }, t, clave, carga) : undefined }));
  }
  manejadores.logo = manejadorDeLogo({ pool: config.pool, token: config.logoToken, conectores: config.conectores, llavero: config.llavero, red: config.red });
  manejadores.imagen = manejadorDeImagen({ pool: config.pool, red: config.red, ...config.imagenes });
  manejadores.vista = manejadorDeVista({ pool: config.pool, red: config.red, ...config.imagenes });
  manejadores.ubicar = manejadorDeUbicar({ pool: config.pool, red: config.red });
  manejadores.receta_foto = manejadorDeFotoDeReceta({ pool: config.pool, red: config.red, ...config.imagenes });
  if (config.alDia && config.huellas) manejadores.area_al_dia = manejadorDeAlDia({ pool: config.pool, ...config.alDia });
  if (config.exportaciones) {
    manejadores.exportar = manejadorDeExportacion(config.exportaciones);
    manejadores.limpiar_exportacion = manejadorDeLimpieza(config.exportaciones);
    manejadores.borrar_cuenta = manejadorDeBorrado(config.exportaciones);
  }
  if (!config.vapid) console.warn("trabajos: faltan las claves VAPID; los avisos están apagados");
  return crearCola({ ...config, manejadores });
}
