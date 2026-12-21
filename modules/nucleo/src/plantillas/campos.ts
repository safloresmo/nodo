import type { FieldDef } from "@nodo/core";

// Atajos para escribir los campos de una plantilla sin repetir la forma de cada tipo.
type Extra = Partial<FieldDef>;

export const texto = (etiqueta: string, extra: Extra = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
export const opcion = (etiqueta: string, opciones: string[], extra: Extra = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones, ...extra });
export const numero = (etiqueta: string, extra: Extra = {}): FieldDef => ({ tipo: "numero", etiqueta, ...extra });
export const entero = (etiqueta: string, extra: Extra = {}): FieldDef => ({ tipo: "entero", etiqueta, ...extra });
export const dinero = (etiqueta: string, extra: Extra = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda: "MXN", ...extra });
export const fecha = (etiqueta: string, extra: Extra = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
export const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
export const enlace = (etiqueta: string): FieldDef => ({ tipo: "enlace", etiqueta });
export const relacion = (etiqueta: string, coleccion: string, extra: Extra = {}): FieldDef => ({ tipo: "relacion", etiqueta, coleccion, ...extra });

export const pendiente = (campo: string) => ({ campo, op: "igual", valor: false });
export const hecho = (campo: string) => ({ campo, op: "igual", valor: true });
export const desdeHoy = (campo: string) => ({ campo, op: "desde", valor: "hoy" });
