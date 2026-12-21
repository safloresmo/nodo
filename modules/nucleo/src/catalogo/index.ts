import { readdirSync } from "node:fs";
import { type ConnectorDef, createConnectorRegistry } from "@nodo/plugin-sdk";

// La librería de APIs: cada archivo de `servicios/` es un servicio y exporta su `defineConnector` por omisión.
// Añadir uno es añadir un archivo; aquí no se toca nada. El registro valida al arrancar que cada uno esté bien escrito.

const carpeta = new URL("./servicios/", import.meta.url);
const archivos = readdirSync(carpeta).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort();

export const conectores: ConnectorDef[] = [];
for (const archivo of archivos) {
  const modulo = (await import(new URL(archivo, carpeta).href)) as { default?: ConnectorDef };
  if (!modulo.default) throw new Error(`catalogo/servicios/${archivo} debe exportar su conector por omisión`);
  conectores.push(modulo.default);
}

export const catalogo = createConnectorRegistry(conectores);
