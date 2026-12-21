import { DomainError } from "@nodo/core";
import { updateArea } from "@nodo/db";
import { type ActionContext, type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id, motivo, version } from "./comun.ts";

// Archivar es el primer paso (nucleo.archivar_area); aquí el resto: ver lo archivado, restaurarlo o eliminarlo
// para siempre. Quién puede y qué se borra lo decide la base (migración 0012, app.delete_area).

const resumen = z.object({
  colecciones: z.number().int(),
  registros: z.number().int(),
  tableros: z.number().int(),
  notas: z.number().int(),
  widgets: z.number().int(),
  personas: z.number().int().describe("Personas con acceso concedido al área."),
  llaves: z.number().int().describe("Llaves y conexiones con tope sobre el área."),
  invitaciones: z.number().int().describe("Invitaciones pendientes a esta sola área."),
  historial: z.number().int().describe("Renglones del libro del área y del historial importado."),
});

type Cuentas = Record<"collections" | "records" | "dashboards" | "notes" | "widgets" | "people" | "keys" | "invitations" | "history", number | string>;
const aBorde = (c: Cuentas): z.input<typeof resumen> => ({
  colecciones: Number(c.collections),
  registros: Number(c.records),
  tableros: Number(c.dashboards),
  notas: Number(c.notes),
  widgets: Number(c.widgets),
  personas: Number(c.people),
  llaves: Number(c.keys),
  invitaciones: Number(c.invitations),
  historial: Number(c.history),
});

const espacioDeArea = async ({ tx }: ActionContext, e: { area: string }): Promise<string | null> =>
  (await tx.query("select workspace_id from areas where id = $1", [e.area])).rows[0]?.workspace_id ?? null;

export const eliminar: ActionDef[] = [
  defineAction({
    id: "nucleo.listar_areas_archivadas",
    descripcion: "Las áreas archivadas de los espacios que administras, con lo que contiene cada una y si puedes eliminarla (solo el dueño del espacio).",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      areas: z.array(z.object({
        area: id,
        nombre: z.string(),
        modulo: z.string(),
        version: z.number().int(),
        espacio: z.string().describe("Nombre del espacio."),
        espacio_id: id,
        archivada: z.string().nullable().describe("Cuándo se archivó."),
        archivada_por: z.string().nullable(),
        puede_eliminar: z.boolean().describe("true si eres el dueño del espacio: es quien elimina para siempre."),
        resumen,
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select a.id, a.name, a.module, a.version, w.id as workspace_id, case when w.kind = 'personal' then 'Personal' else w.name end as workspace,
                app.role_in(w.id) = 'owner' as owner, app.area_summary(a.id) as summary, l.at, p.name as person
         from areas a
         join workspaces w on w.id = a.workspace_id
         left join lateral (select at, actor_user_id from ledger where target_id = a.id and action = 'archive' order by id desc limit 1) l on true
         left join profiles p on p.user_id = l.actor_user_id
         where a.archived and app.is_admin(a.workspace_id)
         order by l.at desc nulls last, a.name`,
      );
      return {
        areas: rows.map((r) => ({
          area: r.id,
          nombre: r.name,
          modulo: r.module,
          version: r.version,
          espacio: r.workspace,
          espacio_id: r.workspace_id,
          archivada: r.at?.toISOString() ?? null,
          archivada_por: r.person,
          puede_eliminar: r.owner,
          resumen: aBorde(r.summary),
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.restaurar_area",
    descripcion: "Devuelve un área archivada a tus áreas, tal como estaba: nada se había borrado. Solo quien administra el espacio.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area: id, version, motivo }),
    salida: z.object({ area: id, nombre: z.string(), version: z.number().int(), renglon: id }),
    espacio: espacioDeArea,
    ejemplo: (e) => ({ area: e.area, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const actual = (await tx.query("select archived from areas where id = $1", [e.area])).rows[0];
      if (!actual?.archived) throw new DomainError("invalido", "esa área no está archivada");
      const h = await updateArea(tx, { areaId: e.area, version: e.version, reason: e.motivo, archived: false });
      return { area: h.id, nombre: h.snapshot.name, version: h.snapshot.version, renglon: h.ledgerId };
    },
  }),

  defineAction({
    id: "nucleo.eliminar_area",
    descripcion:
      "Elimina para siempre un área archivada y todo lo suyo: colecciones, registros, tableros, notas, accesos, invitaciones, topes de llaves y conexiones, widgets e historial. No se puede deshacer. Solo el dueño del espacio; hay que escribir el nombre exacto del área. En el libro del espacio queda solo una constancia con el nombre y los conteos.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area: id, confirmar: z.string().max(200).describe("El nombre del área, escrito igual."), motivo }),
    salida: z.object({ area: id, nombre: z.string(), eliminado: z.literal(true), resumen, renglon: id }),
    espacio: espacioDeArea,
    ejemplo: (e) => ({ area: e.area, confirmar: "Finanzas", motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const nombre = (await tx.query("select name from areas where id = $1", [e.area])).rows[0]?.name as string | undefined;
      let cuentas: Cuentas;
      try {
        cuentas = (await tx.query("select app.delete_area($1, $2, $3) as r", [e.area, e.confirmar, e.motivo])).rows[0].r;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "42501") throw new DomainError("sin_permiso", (error as Error).message);
        if (code === "P0002") throw new DomainError("no_existe", "esa área no existe");
        throw error;
      }
      const renglon = (await tx.query("select id from ledger where target_id = $1 and action = 'delete_area' order by id desc limit 1", [e.area])).rows[0].id;
      return { area: e.area, nombre: nombre ?? "", eliminado: true as const, resumen: aBorde(cuentas), renglon };
    },
  }),
];
