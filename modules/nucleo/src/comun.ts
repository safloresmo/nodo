import { z } from "zod";
import { referencia } from "@nodo/plugin-sdk";

// Piezas de entrada que comparten todas las acciones del núcleo.

export const id = z.uuid();
export const motivo = z.string().trim().min(1, "falta el motivo").describe("Por qué se hace el cambio. Queda en el libro.");
export const version = z.number().int().describe("La versión que leíste. Si ya cambió, la respuesta es «conflicto».");

// Los tres niveles de un área, en el borde y adentro.
export const nivel = z.enum(["leer", "datos", "definicion"]);
export const NIVEL_BASE = { leer: "read", datos: "write", definicion: "define" } as const;
export const NIVEL = { read: "leer", write: "datos", define: "definicion" } as const;

// Parámetros que aceptan el id o el nombre exacto: la entrada llega ya resuelta a su id (ver `referencia` en el plugin-sdk).
export const areaRef = referencia("area", "El área");
export const coleccionRef = referencia("coleccion", "La colección");
export const tableroRef = referencia("tablero", "El tablero");
