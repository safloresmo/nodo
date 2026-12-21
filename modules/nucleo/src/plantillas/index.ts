import { readdirSync } from "node:fs";
import { type Plantilla, listarPlantillas, registrarPlantilla } from "@nodo/plugin-sdk";

// Cada archivo de ./catalogo exporta por defecto una plantilla: añadir una es añadir un archivo.
const dir = new URL("./catalogo/", import.meta.url);
for (const archivo of readdirSync(dir).filter((f) => f.endsWith(".ts")).sort()) {
  registrarPlantilla(((await import(new URL(archivo, dir).href)) as { default: Plantilla }).default);
}

export { aplicarPlantilla, validarPlantilla } from "./aplicar.ts";
export { listarPlantillas };
