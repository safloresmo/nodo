import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { areaRef, id } from "./comun.ts";

// El libro de cambios, para leerlo: qué se hizo, quién lo hizo (persona y, si fue con llave, la llave) y por qué.

const renglon = z.object({
  renglon: id,
  area: id.nullable(),
  accion: z.string(),
  tipo: z.string().describe("Qué se tocó: record, collection, dashboard, area, membership…"),
  objetivo: id,
  motivo: z.string(),
  lote: id.nullable(),
  deshace: id.nullable().describe("El renglón que este deshizo."),
  cuando: z.string(),
  autor: z.object({ persona: z.string().nullable(), llave: z.string().nullable().describe("El nombre de la llave si lo hizo un agente.") }),
  llave: id.nullable(),
  antes: z.unknown().optional(),
  despues: z.unknown().optional(),
});

export const libro: ActionDef[] = [
  defineAction({
    id: "nucleo.ver_libro",
    descripcion: "Los cambios del libro, del más nuevo al más viejo, de 50 en 50. Filtra por área, por llave o por lo que se tocó. Los valores de antes y después solo llegan con «detalle».",
    permiso: "leer",
    entrada: z.strictObject({
      area: areaRef.optional(),
      llave: id.optional().describe("Solo lo que hizo esa llave."),
      objetivo: id.optional().describe("Solo los cambios de ese registro, colección o tablero."),
      limite: z.number().int().min(1).max(100).default(50),
      siguiente: id.optional().describe("El valor de «siguiente» de la página anterior."),
      detalle: z.boolean().default(false).describe("Traer también el valor anterior y el nuevo."),
    }),
    salida: z.object({ renglones: z.array(renglon), siguiente: id.nullable() }),
    ejemplo: (e) => ({ area: e.area, limite: 10 }),
    async ejecutar({ tx }, e) {
      // la seguridad por filas deja ver solo el libro de las áreas legibles
      const { rows } = await tx.query(
        `select l.id, l.area_id, l.action, l.target_type, l.target_id, l.reason, l.batch, l.undoes, l.at, l.key_id, l.before, l.after,
                p.name as person, app.key_label(l.key_id) as key_name
         from ledger l left join profiles p on p.user_id = l.actor_user_id
         where ($1::uuid is null or l.area_id = $1) and ($2::uuid is null or l.key_id = $2) and ($3::uuid is null or l.id < $3) and ($5::uuid is null or l.target_id = $5)
         order by l.id desc limit $4`,
        [e.area ?? null, e.llave ?? null, e.siguiente ?? null, e.limite + 1, e.objetivo ?? null],
      );
      const pagina = rows.slice(0, e.limite);
      return {
        renglones: pagina.map((r) => ({
          renglon: r.id,
          area: r.area_id,
          accion: r.action,
          tipo: r.target_type,
          objetivo: r.target_id,
          motivo: r.reason,
          lote: r.batch,
          deshace: r.undoes,
          cuando: r.at.toISOString(),
          autor: { persona: r.person, llave: r.key_name },
          llave: r.key_id,
          ...(e.detalle ? { antes: r.before, despues: r.after } : {}),
        })),
        siguiente: rows.length > e.limite ? pagina.at(-1).id : null,
      };
    },
  }),
];
