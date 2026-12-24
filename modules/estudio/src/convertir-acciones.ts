import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo } from "./comun.ts";
import { convertirArea, deshacerConversion } from "./convertir.ts";

// Convertir un área de Estudio hecha con la plantilla genérica en el área del módulo, y deshacerlo. Es de quien administra el espacio y
// nunca de agentes: cambia de dueño a las colecciones del área.

export const accionesDeConversion: ActionDef[] = [
  defineAction({
    id: "estudio.convertir_estudio",
    descripcion:
      "Convierte un área de Estudio que se creó con la plantilla genérica en el área del módulo: marca sus colecciones (materias, entregas y exámenes, apuntes y sesiones) como de Estudio, les añade el tipo de la materia, crea las de libros, lecturas, frases y lecciones, y añade el tablero «Lecturas». Conserva cada registro con su id, su versión, su autoría y su historial, y los tableros que ya tenías; todo en una transacción, repetirla no cambia nada y con «prueba» solo ensaya. Si algo choca (un campo con otro tipo), dice qué y no cambia nada. Con el «lote» de la respuesta, «deshacer_conversion_estudio» la deshace.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({
      ya_convertida: z.boolean().describe("true si el área ya era del módulo y no se escribió nada."),
      colecciones: z.object({ creadas: z.array(z.string()), adoptadas: z.array(z.string()), restauradas: z.array(z.string()), con_campos_nuevos: z.array(z.object({ coleccion: z.string(), campos: z.array(z.string()) })) }),
      tableros: z.object({ creados: z.array(z.string()), restaurados: z.array(z.string()) }),
      lote: id.nullable().describe("Con él, «deshacer_conversion_estudio» la deshace. null si no había nada que hacer."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => convertirArea(tx, e.area, { motivo: e.motivo }),
  }),

  defineAction({
    id: "estudio.deshacer_conversion_estudio",
    descripcion: "Deshace una conversión con su «lote»: las colecciones vuelven a ser del área, lo que se creó se archiva y lo que se cambió vuelve a como estaba. Los campos añadidos quedan ocultos (los datos no se borran). Solo procede si nadie cambió esas cosas después.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, lote: id.describe("El lote que respondió «convertir_estudio»."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ deshechos: z.number().int().describe("Cuántos renglones del libro se deshicieron."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, lote: e.lote, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => deshacerConversion(tx, e.area, e.lote, e.motivo),
  }),
];
