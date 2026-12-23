import { DomainError, orderedFields, todayIn } from "@nodo/core";
import { type ActionDef, automatico, defineAction, ensayo, listarPlantillas, plantillaPorId } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id, motivo } from "../comun.ts";
import { actualizarTablerosDePlantilla } from "./actualizar.ts";
import { aplicarPlantilla } from "./aplicar.ts";

// Crear un área ya armada: elegir una plantilla en vez de empezar de cero. Es de personas, como crear_area.

const salidaPlantilla = z.object({
  plantilla: z.string(),
  nombre: z.string(),
  descripcion: z.string(),
  modulo: z.string(),
  via: z.string().nullable().describe("Si no es null, el área se crea con esa otra acción en vez de «crear_area_desde_plantilla»."),
  colecciones: z.array(z.object({ clave: z.string(), nombre: z.string(), para: z.string(), campos: z.array(z.string()).describe("Las etiquetas de sus campos.") })),
  tableros: z.array(z.object({ nombre: z.string(), para: z.string(), bloques: z.number().int() })),
  ejemplos: z.number().int().describe("Cuántos registros de ejemplo trae, que solo se crean si lo pides."),
});

const vista = (p: ReturnType<typeof listarPlantillas>[number]): z.input<typeof salidaPlantilla> => ({
  plantilla: p.id,
  nombre: p.nombre,
  descripcion: p.descripcion,
  modulo: p.modulo,
  via: p.via ?? null,
  colecciones: p.vista
    ? p.vista.colecciones.map((c) => ({ clave: "", nombre: c.nombre, para: c.para, campos: [] }))
    : Object.entries(p.colecciones ?? {}).map(([clave, c]) => ({ clave, nombre: c.nombre, para: c.para, campos: Object.values(orderedFields({ campos: c.campos })).map((f) => f.etiqueta ?? "") })),
  tableros: p.vista ? p.vista.tableros.map((t) => ({ ...t, bloques: 0 })) : (p.tableros ?? []).map((t) => ({ nombre: t.nombre, para: t.para, bloques: t.bloques.length })),
  ejemplos: Object.values(p.ejemplos ?? {}).reduce((n, filas) => n + filas.length, 0),
});

export const plantillas: ActionDef[] = [
  defineAction({
    id: "nucleo.listar_plantillas",
    descripcion: "Las plantillas con las que se puede crear un área: qué colecciones y qué tableros trae cada una. Sirven de modelo para «armar_area».",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({ plantillas: z.array(salidaPlantilla) }),
    ejemplo: () => ({}),
    async ejecutar() {
      return { plantillas: listarPlantillas().map(vista) };
    },
  }),

  defineAction({
    id: "nucleo.crear_area_desde_plantilla",
    descripcion: "Crea un área con las colecciones y los tableros de una plantilla, todo o nada. Con «ejemplos» añade unos registros marcados «(ejemplo)», que se quitan juntos con su lote. Solo quien administra el espacio. Con «prueba» solo valida.",
    permiso: "definicion",
    agentes: false,
    prueba: true,
    entrada: z.strictObject({
      espacio: id,
      plantilla: z.string().describe("El id de la plantilla, de «nucleo.listar_plantillas»."),
      nombre: z.string().trim().min(1).max(80).optional().describe("Cómo se llama el área; sin él, el de la plantilla."),
      ejemplos: z.boolean().default(false).describe("Añadir los registros de ejemplo de la plantilla."),
      motivo,
      ...ensayo,
    }),
    salida: z.object({
      area: id,
      nombre: z.string(),
      version: z.number().int(),
      colecciones: z.record(z.string(), id),
      tableros: z.array(z.object({ tablero: id, nombre: z.string() })),
      lote: id.nullable().describe("El lote de los ejemplos: «deshacer_carga» los archiva juntos. null si no hay."),
      ejemplos: z.number().int(),
      renglon: id,
    }),
    espacio: async (_, e) => e.espacio,
    ejemplo: (e) => ({ espacio: e.espacio, plantilla: "casa", nombre: "Casa", ejemplos: true, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const p = plantillaPorId(e.plantilla);
      if (!p) throw new DomainError("no_existe", `no hay una plantilla «${e.plantilla}»: mira «nucleo.listar_plantillas»`);
      if (p.via) throw new DomainError("invalido", `la plantilla «${p.id}» se crea con «${p.via}»`);
      const zona = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
      return aplicarPlantilla(tx, p, { espacio: e.espacio, nombre: e.nombre ?? p.nombre, motivo: e.motivo, ejemplos: e.ejemplos, hoy: todayIn(new Date(), zona) });
    },
  }),

  defineAction({
    id: "nucleo.actualizar_tableros_de_plantilla",
    descripcion: "Pone al día los tableros de un área con los de su plantilla: los que nadie editó se reemplazan, los editados se conservan y el nuevo se añade aparte como «(nuevo)», y los que faltan se crean. No toca datos. Repetirla no cambia nada.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area: id, motivo, automatico }),
    salida: z.object({
      reemplazados: z.array(z.string()),
      anadidos: z.array(z.string()),
      conservados: z.array(z.string()).describe("Los tableros editados, que se dejaron como estaban."),
      omitidos: z.array(z.object({ tablero: z.string(), razon: z.string() })),
    }),
    // un área que no se ve no existe: sin esta consulta una cuenta ajena recibiría «sin_permiso»
    area: async ({ tx }, e) => (await tx.query("select id from areas where id = $1", [e.area])).rows[0]?.id ?? null,
    ejemplo: (e) => ({ area: e.area, motivo: "ejemplo" }),
    ejecutar: ({ tx }, e) => actualizarTablerosDePlantilla(tx, e.area, e.motivo, e.automatico),
  }),
];
