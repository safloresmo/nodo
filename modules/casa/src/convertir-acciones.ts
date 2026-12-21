import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo } from "./comun.ts";
import { convertirArea, deshacerConversion } from "./convertir.ts";
import { hoyDe } from "./leer.ts";

// Convertir un área de Casa genérica en el área del módulo, y deshacerlo. Es de quien administra el espacio y nunca de agentes:
// cambia de dueño a las colecciones del área.

export const accionesDeConversion: ActionDef[] = [
  defineAction({
    id: "casa.convertir_area",
    descripcion:
      "Convierte un área de Casa que se creó con la plantilla genérica (o que llegó de «yo») en el área del módulo: marca sus colecciones como de Casa, les añade los campos nuevos, crea las colecciones de gastos, liquidaciones, quehaceres hechos y ausencias, pone «A quién le toca» donde el nombre del responsable es el de alguien del área (o «Yo», que es quien lo escribió) y añade los tableros de Casa. De un área que llegó de «yo» pasa también sus gastos (con el reparto calculado como lo hacía «yo»), sus pagos entre personas y sus quehaceres; los nombres de «yo» se buscan entre las personas del área, o se dicen en «personas». Conserva registros, autoría e historial; todo en una transacción, repetirla no cambia nada y con «prueba» solo ensaya. Si algo choca (un campo con otro tipo), dice qué y no cambia nada. Con el «lote» de la respuesta, «deshacer_conversion» la deshace.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, personas: z.record(z.string(), z.string()).optional().describe("Solo para un área que llegó de «yo»: cada nombre que «yo» usaba y la persona del área que es (su nombre, su usuario o su id). Los que coinciden por nombre no hacen falta."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({
      ya_convertida: z.boolean().describe("true si el área ya era del módulo y no se escribió nada."),
      colecciones: z.object({ creadas: z.array(z.string()), adoptadas: z.array(z.string()), restauradas: z.array(z.string()), con_campos_nuevos: z.array(z.object({ coleccion: z.string(), campos: z.array(z.string()) })), aflojados: z.array(z.object({ coleccion: z.string(), campos: z.array(z.string()) })).optional().describe("Campos obligatorios que Casa no conoce: dejan de serlo para que el módulo pueda escribir; los datos se quedan.") }),
      quehaceres: z.object({ con_responsable: z.number().int(), sin_responsable: z.array(z.object({ quehacer: id, tarea: z.string() })).describe("Los que dicen un responsable que no es de nadie del área: asígnalos con «definir_quehacer»."), con_frecuencia: z.number().int() }),
      tableros: z.object({ creados: z.array(z.string()), reemplazados: z.array(z.string()), restaurados: z.array(z.string()), ajustados: z.array(z.object({ tablero: z.string(), columnas_quitadas: z.number().int(), bloques_quitados: z.number().int(), oculto: z.boolean() })).optional().describe("Tableros que el área ya tenía y mostraban campos que ahora guardan a una persona por su id: se quitó esa columna o el bloque.") }),
      desde_yo: z.object({ gastos: z.number().int(), partes: z.number().int(), liquidaciones: z.number().int(), quehaceres: z.number().int(), omitidos: z.array(z.object({ gasto: id, motivo: z.string() })) }),
      lote: id.nullable().describe("Con él, «deshacer_conversion» la deshace. null si no había nada que hacer."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => convertirArea(tx, e.area, { motivo: e.motivo, hoy: await hoyDe(tx), personas: e.personas }),
  }),

  defineAction({
    id: "casa.deshacer_conversion",
    descripcion: "Deshace una conversión con su «lote»: las colecciones vuelven a ser del área, lo que se creó se archiva y lo que se cambió vuelve a como estaba. Los campos añadidos quedan ocultos (los datos no se borran). Solo procede si nadie cambió esas cosas después.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, lote: id.describe("El lote que respondió «convertir_area»."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ deshechos: z.number().int().describe("Cuántos renglones del libro se deshicieron."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, lote: e.lote, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => deshacerConversion(tx, e.area, e.lote, e.motivo),
  }),
];
