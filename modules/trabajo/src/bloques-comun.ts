import type { SummarySource } from "@nodo/blocks";

// Lo que comparten los resúmenes de los bloques: una columna, una tabla, una cifra y una fecha corta.

export const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
export type Fila = { registro: string; version: number; valores: Record<string, unknown> };
export const tabla = (columnas: ReturnType<typeof columna>[], filas: Fila[]): SummarySource => ({ tabla: { columnas, filas } });
export const cifra = (valor: number | null, formato: "dinero" | "numero" = "numero", moneda?: string): SummarySource => ({ cifra: { valor, formato, ...(moneda ? { moneda } : {}) } });
export const corta = (fecha: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${fecha}T00:00:00Z`));

