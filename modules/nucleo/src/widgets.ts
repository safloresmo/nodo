import { DomainError } from "@nodo/core";
import { newWidgetToken } from "@nodo/db";
import { defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id, tableroRef } from "./comun.ts";

// Enlaces de widget. Solo los maneja la persona; el enlace sirve en /w/<token>
// y nada más. Por omisión no caduca (el dueño lo puede cambiar aquí) y se revoca cuando quiera.
const DIAS_POR_OMISION: number | null = null;
const LARGO_NOMBRE = 60;

/** El nombre por omisión cabe en el tope: se corta en la última palabra entera (o en seco si no hay espacio) y se marca con «…». */
function recortar(t: string): string {
  const limpio = t.trim().replace(/\s+/g, " ");
  if (limpio.length <= LARGO_NOMBRE) return limpio;
  const corte = limpio.slice(0, LARGO_NOMBRE - 1);
  const palabra = corte.lastIndexOf(" ") > 0 && limpio[LARGO_NOMBRE - 1] !== " " ? corte.slice(0, corte.lastIndexOf(" ")) : corte;
  return `${palabra.trimEnd()}…`;
}

export const widgets = [
  defineAction({
    id: "nucleo.crear_widget",
    descripcion: "Crea un enlace de widget de solo lectura para un bloque de un tablero. Devuelve el enlace una sola vez: no se puede volver a ver.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({
      tablero: tableroRef,
      bloque: z.string().min(1).describe("Id del bloque dentro del tablero."),
      nombre: z.string().trim().min(1).max(60).optional().describe("Cómo se llama el widget; sin él, el título del bloque."),
      dias: z.number().int().min(1).max(3650).optional().describe("Días que vale. Sin él, el enlace no caduca."),
    }),
    salida: z.object({
      widget: id,
      nombre: z.string(),
      token: z.string().describe("Se muestra una sola vez."),
      direcciones: z.object({ json: z.string(), txt: z.string() }).describe("Rutas en este servidor."),
      caduca: z.string().nullable(),
    }),
    area: async ({ tx }, e) => (await tx.query("select area_id from dashboards where id = $1", [e.tablero])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ tablero: e.tablero, bloque: "lista", nombre: "Súper" }),
    async ejecutar({ tx, userId }, e) {
      const t = (await tx.query("select d.area_id, d.definition, a.workspace_id from dashboards d join areas a on a.id = d.area_id where d.id = $1", [e.tablero])).rows[0];
      const bloque = (t.definition.bloques as { id: string; opciones: { titulo?: string } }[]).find((b) => b.id === e.bloque);
      if (!bloque) throw new DomainError("invalido", `el tablero no tiene un bloque «${e.bloque}»`);
      const nombre = e.nombre ?? (recortar(bloque.opciones.titulo ?? "") || recortar(bloque.id));
      const dias = e.dias ?? DIAS_POR_OMISION;
      const enlace = newWidgetToken();
      const llave = (await tx.query(
        `insert into agent_keys (user_id, name, kind, token_hash, prefix, expires_at)
         values ($1, $2, 'widget', $3, $4, case when $5::int is null then null else now() + make_interval(days => $5::int) end) returning id, expires_at`,
        [userId, `widget ${enlace.token.slice(7, 15)}`, enlace.hash, enlace.prefix, dias],
      )).rows[0];
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [llave.id, t.area_id, t.workspace_id]);
      const w = (await tx.query(
        "insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, $5, $6, $7) returning id",
        [t.workspace_id, t.area_id, userId, e.tablero, e.bloque, nombre, llave.id],
      )).rows[0];
      return { widget: w.id, nombre, token: enlace.token, direcciones: { json: `/w/${enlace.token}.json`, txt: `/w/${enlace.token}.txt` }, caduca: llave.expires_at?.toISOString() ?? null };
    },
  }),

  defineAction({
    id: "nucleo.listar_widgets",
    descripcion: "Tus enlaces de widget: bloque, último uso y caducidad. Nunca muestra el enlace.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      widgets: z.array(z.object({
        widget: id,
        nombre: z.string(),
        prefijo: z.string(),
        area: z.string().nullable().describe("null si ya no ves el área."),
        tablero: z.string().nullable(),
        bloque: z.string(),
        bloque_existe: z.boolean().describe("false si el bloque se borró del tablero: el enlace ya no muestra nada."),
        estado: z.enum(["vigente", "caducado", "revocado"]),
        creado: z.string(),
        caduca: z.string().nullable(),
        ultimo_uso: z.string().nullable(),
        usos: z.number().int().describe("Lecturas, contadas a lo más una por minuto."),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select w.id, w.nombre, k.prefix, a.name as area, d.name as tablero, w.block_id, w.created_at, w.last_used_at, w.uses, k.expires_at, k.revoked_at,
                coalesce(jsonb_path_exists(d.definition, '$.bloques[*] ? (@.id == $b)', jsonb_build_object('b', w.block_id)), false) as existe
         from widgets w
         join agent_keys k on k.id = w.key_id
         left join areas a on a.id = w.area_id
         left join dashboards d on d.id = w.dashboard_id
         order by w.id desc limit 200`,
      );
      return {
        widgets: rows.map((r) => ({
          widget: r.id,
          nombre: r.nombre,
          prefijo: r.prefix,
          area: r.area,
          tablero: r.tablero,
          bloque: r.block_id,
          bloque_existe: r.existe,
          estado: r.revoked_at ? ("revocado" as const) : r.expires_at && r.expires_at <= new Date() ? ("caducado" as const) : ("vigente" as const),
          creado: r.created_at.toISOString(),
          caduca: r.expires_at?.toISOString() ?? null,
          ultimo_uso: r.last_used_at?.toISOString() ?? null,
          usos: r.uses,
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.revocar_widget",
    descripcion: "Revoca un enlace de widget: deja de servir al instante, para siempre. Sigue en tu lista, marcado como revocado, hasta que lo elimines.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ widget: id }),
    salida: z.object({ widget: id }),
    ejemplo: (e) => ({ widget: e.invitacion }),
    async ejecutar({ tx }, e) {
      const { rowCount } = await tx.query("update agent_keys set revoked_at = now() where revoked_at is null and id = (select key_id from widgets where id = $1)", [e.widget]);
      if (rowCount !== 1) throw new DomainError("no_existe", "ese widget no existe o ya estaba revocado");
      return { widget: e.widget };
    },
  }),

  defineAction({
    id: "nucleo.eliminar_widget",
    descripcion: "Elimina un enlace de widget, revocado o no: lo quita de la lista y borra su secreto y su tope. El tablero y sus datos no se tocan.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ widget: id }),
    salida: z.object({ widget: id }),
    ejemplo: (e) => ({ widget: e.invitacion }),
    async ejecutar({ tx }, e) {
      if (!(await tx.query("select app.delete_widget($1) as ok", [e.widget])).rows[0].ok) throw new DomainError("no_existe", "ese widget no existe o ya estaba eliminado");
      return { widget: e.widget };
    },
  }),
];
