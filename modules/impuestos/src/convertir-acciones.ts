import { type ActionDef, automatico, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo } from "./comun.ts";
import { convertirArea, deshacerConversion, ponerAlDia } from "./convertir.ts";

// Convertir un área de Impuestos genérica en el área del módulo, y deshacerlo. Es de quien administra el espacio y nunca de
// agentes: cambia de dueño a las colecciones del área.

export const accionesDeConversion: ActionDef[] = [
  defineAction({
    id: "impuestos.convertir_impuestos",
    descripcion:
      "Convierte un área de Impuestos genérica (la que llegó de otra aplicación con deducciones, recibos, declaraciones y constancias) en el área del módulo: marca sus colecciones como de Impuestos, les añade los campos nuevos, crea las que faltan (regímenes, perfil fiscal, tipos de deducción, parámetros, tramos, fuentes y pagos) y añade los tableros del módulo. Conserva registros, autoría e historial; todo en una transacción, repetirla no cambia nada y con «prueba» solo ensaya. Si una colección con registros tiene un campo de otro tipo, dice qué y no cambia nada; en una colección vacía, ese campo pasa al del módulo (se dice en «con_campo_cambiado»). No carga ningún régimen ni cifra. Con el «lote» de la respuesta, «deshacer_conversion_impuestos» la deshace.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({
      ya_convertida: z.boolean().describe("true si el área ya era del módulo y no se escribió nada."),
      colecciones: z.object({ creadas: z.array(z.string()), adoptadas: z.array(z.string()), restauradas: z.array(z.string()), con_campos_nuevos: z.array(z.object({ coleccion: z.string(), campos: z.array(z.string()) })), con_campo_cambiado: z.array(z.object({ coleccion: z.string(), campos: z.array(z.string()) })) }),
      registros_adoptados: z.number().int(),
      tableros: z.object({ creados: z.array(z.string()), restaurados: z.array(z.string()) }),
      por_revisar: z.array(z.object({ coleccion: z.string(), registro: id, problema: z.string() })),
      lote: id.nullable().describe("Con él, «deshacer_conversion_impuestos» la deshace. null si no había nada que hacer."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => convertirArea(tx, e.area, { motivo: e.motivo }),
  }),

  defineAction({
    id: "impuestos.deshacer_conversion_impuestos",
    descripcion: "Deshace una conversión con su «lote»: las colecciones vuelven a ser del área, lo que se creó se archiva y lo que se cambió vuelve a como estaba. Los campos añadidos quedan ocultos (los datos no se borran). Solo procede si nadie cambió esas cosas después.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({ area, lote: id.describe("El lote que respondió «convertir_impuestos»."), motivo, prueba: camposDeDinero.prueba }),
    salida: z.object({ deshechos: z.number().int().describe("Cuántos renglones del libro se deshicieron."), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, lote: e.lote, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => deshacerConversion(tx, e.area, e.lote, e.motivo),
  }),

  defineAction({
    id: "impuestos.actualizar_impuestos",
    descripcion: "Pone al día los tableros de un área de Impuestos con los de la versión actual: los que nadie editó se reemplazan, los editados se conservan y el nuevo se añade aparte como «(nuevo)», y los que faltan se crean. No toca datos.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area, motivo, automatico }),
    salida: z.object({ reemplazados: z.array(z.string()), anadidos: z.array(z.string()), conservados: z.array(z.string()) }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: async ({ tx }, e) => ponerAlDia(tx, e.area, e.motivo, e.automatico),
  }),
];
