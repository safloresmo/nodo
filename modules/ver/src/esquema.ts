import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";
import { ESTADOS, PLATAFORMAS, TIPOS } from "./calculos.ts";

export { ESTADOS, PLATAFORMAS, TIPOS };

// Las colecciones de Ver y jugar. La plataforma es una lista que la persona puede cambiar; el tiempo va en minutos.

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });

export const colecciones: Record<string, ModuleCollection> = {
  titulos: {
    nombre: "Títulos",
    campos: {
      nombre: texto("Título", { requerido: true }),
      tipo: opcion("Qué es", TIPOS, { requerido: true }),
      plataforma: opcion("Plataforma", PLATAFORMAS, { opciones_propias: true }),
      estado: opcion("Estado", ESTADOS, { requerido: true }),
      temporada: { tipo: "entero", etiqueta: "Temporada", minimo: 1, maximo: 200 },
      capitulo: { tipo: "entero", etiqueta: "Capítulo", minimo: 0, maximo: 10000 },
      minutos_capitulo: { tipo: "entero", etiqueta: "Minutos por capítulo", minimo: 1, maximo: 600 },
      tocado: { tipo: "fecha", etiqueta: "Último rato" },
      portada: { tipo: "imagen", etiqueta: "Portada" },
      total_capitulos: { tipo: "entero", etiqueta: "Capítulos en total", minimo: 1, maximo: 5000 },
      proximo: { tipo: "fecha", etiqueta: "Próximo capítulo" },
      deseado: texto("Ligado a Por comprar"),
      nota: texto("Nota"),
      steam_appid: texto("Juego de Steam"),
      minutos_steam: { tipo: "entero", etiqueta: "Minutos en Steam", minimo: 0, maximo: 6000000 },
      trakt_id: texto("Título de Trakt"),
    },
  },
  ratos: {
    nombre: "Ratos",
    campos: {
      titulo: { tipo: "relacion", etiqueta: "Título", coleccion: "titulos", requerido: true },
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      minutos: { tipo: "entero", etiqueta: "Minutos", requerido: true, minimo: 1, maximo: 1440 },
      temporada: { tipo: "entero", etiqueta: "Temporada", minimo: 1, maximo: 200 },
      capitulo: { tipo: "entero", etiqueta: "Capítulo", minimo: 0, maximo: 10000 },
    },
  },
};

export const CLAVES = Object.keys(colecciones);
