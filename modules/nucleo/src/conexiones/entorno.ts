import { DomainError } from "@nodo/core";
import { type Llavero, type Pool, llaveroDeEntorno } from "@nodo/db";
import { type ConnectorRegistry, type OpcionesRed } from "@nodo/plugin-sdk";
import { catalogo } from "../catalogo/index.ts";

// Lo que las acciones de conexiones necesitan de fuera: la clave del servidor, el catálogo y las opciones de red.
// El servidor lo deja como viene del entorno; las pruebas lo cambian aquí (nada de esto se lee de datos de nadie).

export interface ConfigDeConexiones {
  /** undefined: de `NODO_CLAVE_CONECTORES` la primera vez que se necesita; null: sin clave. */
  llavero?: Llavero | null;
  registro: ConnectorRegistry;
  red: OpcionesRed;
  /** Llamadas por minuto de una misma llave de agente, entre todas sus conexiones. */
  limiteDeLlavePorMinuto: number;
  /** Lecturas de enlaces de productos por hora (`nucleo.leer_enlace`): por persona, y por llave de agente (lo que una llave lee cuenta también a su persona). */
  enlacesPorHora: { persona: number; llave: number };
  /** La base: renovar un token de OAuth lee y escribe fuera de la acción que llama. Sin ella, las conexiones de OAuth no se pueden usar. */
  pool?: Pool;
  /** El origen público de la instancia (`NODO_URL`): de él sale la dirección de retorno de OAuth. */
  origen?: string;
}

let config: ConfigDeConexiones = { registro: catalogo, red: {}, limiteDeLlavePorMinuto: 60, enlacesPorHora: { persona: 30, llave: 15 } };

export const configurarConexiones = (cambios: Partial<ConfigDeConexiones>): void => {
  config = { ...config, ...cambios };
};
export const configuracion = (): ConfigDeConexiones => config;

/** La clave del servidor; sin ella ninguna conexión se puede crear ni usar, y se dice por qué. */
export function llaveroActivo(): Llavero {
  if (config.llavero === undefined) config = { ...config, llavero: llaveroDeEntorno() };
  if (!config.llavero) throw new DomainError("no_disponible", "las conexiones con servicios externos no están activadas en este servidor: falta la clave NODO_CLAVE_CONECTORES");
  return config.llavero;
}

/** Lo que necesita `ejecutarConConexion`: la base, la clave y la red. */
export function configDeAcceso() {
  return { pool: config.pool, llavero: llaveroActivo(), red: config.red };
}
