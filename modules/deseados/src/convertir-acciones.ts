import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo } from "./comun.ts";
import { convertirArea, deshacerConversion } from "./convertir.ts";
import { hoyDe } from "./leer.ts";

// Convertir un área de «Por comprar» genérica en el área del módulo, y deshacerlo. Es de quien administra el espacio y nunca de
// agentes: cambia de dueño a las colecciones del área.

export const accionesDeConversion: ActionDef[] = [
  defineAction({
    id: "deseados.convertir_deseados",
    descripcion:
      "Convierte un área de «Por comprar» que se creó con la plantilla genérica (o que llegó de otra aplicación con la misma estructura) en el área del módulo: marca sus colecciones como de «Por comprar», les añade los campos nuevos (moneda, estado, para quién, ahorrado, precio pagado), crea las colecciones de precios vistos y de presupuesto, pone a cada deseo su moneda (la que tenía fija la plantilla) y su estado, empieza su historia de precios con los que tenían precio y fecha de revisión, y añade los tableros del módulo (reemplaza el de la plantilla que nadie editó). Conserva registros, autoría e historial; todo en una transacción, repetirla no cambia nada y con «prueba» solo ensaya. Si algo choca (un campo con otro tipo), dice qué y no cambia nada; lo que ya existe y la base no admitiría (un precio de cero, un enlace que no es https) se lista en «por_revisar». Con el «lote» de la respuesta, «deshacer_conversion_deseados» la deshace.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({
      ya_convertida: z.boolean().describe("true si el área ya era del módulo y no se escribió nada."),
      colecciones: z.object({ creadas: z.array(z.string()), adoptadas: z.array(z.string()), restauradas: z.array(z.string()), con_campos_nuevos: z.array(z.object({ coleccion: z.string(), campos: z.array(z.string()) })) }),
      deseados: z.object({ moneda: z.string().nullable(), con_estado: z.number().int(), precios_iniciales: z.number().int() }),
      tableros: z.object({ creados: z.array(z.string()), reemplazados: z.array(z.string()), restaurados: z.array(z.string()) }),
      por_revisar: z.array(z.object({ coleccion: z.string(), registro: id, problema: z.string() })),
      lote: id.nullable().describe("Con él, «deshacer_conversion_deseados» la deshace. null si no había nada que hacer."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => convertirArea(tx, e.area, { motivo: e.motivo, hoy: await hoyDe(tx) }),
  }),

  defineAction({
    id: "deseados.deshacer_conversion_deseados",
    descripcion: "Deshace una conversión con su «lote»: las colecciones vuelven a ser del área, lo que se creó se archiva y lo que se cambió vuelve a como estaba. Los campos añadidos quedan ocultos (los datos no se borran). Solo procede si nadie cambió esas cosas después.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, lote: id.describe("El lote que respondió «convertir_deseados»."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ deshechos: z.number().int().describe("Cuántos renglones del libro se deshicieron."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, lote: e.lote, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => deshacerConversion(tx, e.area, e.lote, e.motivo),
  }),
];
