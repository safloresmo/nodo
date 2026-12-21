import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo } from "./comun.ts";
import { trasladarDeArea } from "./traer-area.ts";

export const accionesDeTraer: ActionDef[] = [
  defineAction({
    id: "trabajo.traer_a_trabajo",
    descripcion:
      "Convierte un área genérica en el área de Trabajo: trae a esta área de Trabajo lo que otra área (la hecha con la plantilla de oficina o la que dejó la importación de la aplicación anterior) tiene de horarios (sus turnos de patrón), horas de bitácora (como turnos trabajados con hora estimada), ausencias, días de descanso, pendientes, tareas y proyectos, con sus huellas de origen. Con «prueba»: true solo cuenta lo que traería. Repetirla no duplica nada y se deshace por su lote con «deshacer_carga». No toca el área de origen. Si el destino no tiene un empleo, crea uno con el nombre del área de origen.",
    permiso: "datos",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({
      area,
      origen: id.describe("El área genérica de la que se trae."),
      empleo: z.string().trim().min(1).optional().describe("El empleo del destino al que van los turnos; sin él, el único que haya o uno nuevo."),
      zona: z.string().trim().min(1).max(60).optional().describe("Zona horaria de las horas del origen (America/Mexico_City); sin ella, la de quien actúa."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      lotes: z.array(id).describe("Con cada uno, «deshacer_carga» archiva lo que trajo."),
      traidos: z.record(z.string(), z.object({ nuevos: z.number().int(), repetidos: z.number().int() })),
      omitidos: z.array(z.object({ coleccion: z.string(), motivo: z.string(), n: z.number().int() })),
      avisos: z.array(z.string()),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, origen: e.area, motivo: "ejemplo" }),
    ejecutar: (ctx, e) => trasladarDeArea(ctx, e),
  }),
];
