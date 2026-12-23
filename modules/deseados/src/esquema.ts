import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de «Por comprar». `deseados` conserva las claves y campos de la plantilla genérica, para que un área hecha con ella
// se convierta en área del módulo sin perder nada; los campos que la plantilla no tenía son `alta`, no `requerido`: los registros
// que ya existen no los traen. `precio` y `normal` pasan de moneda fija a «moneda»: cada deseo tiene la suya.

export const MONEDAS = ["MXN", "USD"] as const;
export const PRIORIDADES = ["Alta", "Media", "Baja"] as const;
export const ESTADOS = ["Deseado", "Apartado", "Comprado", "Descartado"] as const;
export type Estado = (typeof ESTADOS)[number];

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });

export const colecciones: Record<string, ModuleCollection> = {
  deseados: {
    nombre: "Por comprar",
    campos: {
      cosa: texto("Qué quiero", { requerido: true }),
      precio: dinero("Precio", { minimo: 1 }),
      normal: dinero("Precio normal", { minimo: 1 }),
      tienda: texto("Tienda"),
      prioridad: opcion("Prioridad", PRIORIDADES),
      revisado: fecha("Precio revisado el"),
      enlace: { tipo: "enlace", etiqueta: "Enlace" },
      foto: { tipo: "imagen", etiqueta: "Foto" },
      comprado: { tipo: "booleano", etiqueta: "Comprado" },
      moneda: opcion("Moneda", MONEDAS, { alta: true }),
      estado: opcion("Estado", ESTADOS),
      para: texto("Para quién o para qué"),
      cuando: fecha("Lo quiero para"),
      ahorrado: dinero("Ya apartado", { minimo: 0 }),
      precio_pagado: dinero("Precio pagado", { minimo: 1 }),
      comprado_el: fecha("Comprado el"),
      objetivo: dinero("Avísame si baja a", { minimo: 1 }),
      nota: texto("Nota"),
    },
  },
  precios: {
    nombre: "Precios vistos",
    campos: {
      deseado: { tipo: "relacion", etiqueta: "Deseo", coleccion: "deseados", requerido: true },
      fecha: fecha("Fecha", { requerido: true }),
      precio: dinero("Precio", { requerido: true, minimo: 1 }),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
      tienda: texto("Tienda"),
      nota: texto("Nota"),
    },
  },
  presupuestos: {
    nombre: "Presupuesto",
    campos: {
      desde: fecha("Vale desde", { requerido: true }),
      monto: dinero("Presupuesto al mes", { requerido: true, minimo: 1 }),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
      nota: texto("Nota"),
    },
  },
};

export const CLAVES = Object.keys(colecciones);
/** Los campos de dinero de `deseados`: en la plantilla genérica tenían moneda fija. */
export const DINEROS_DE_DESEADOS = ["precio", "normal", "ahorrado", "precio_pagado"];
