import { DomainError } from "@nodo/core";
import { hashClaveDeEnlace, newPublicLinkToken } from "@nodo/db";
import { type ActionContext, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id, motivo, tableroRef } from "./comun.ts";

// Enlaces públicos de solo lectura a un tablero (docs/adr/0013). Los crea quien define el área y los ve y revoca quien
// los creó; el enlace sirve en /e/<token> y nada más. Es una llave de clase «enlace» con tope de lectura en su área
// (como un widget) más una fila de public_links que dice qué bloques salen. Los agentes no los manejan.

const DIAS_POR_OMISION = 90;
const MAX_ENLACES = 20;
/** Lo que pide confirmar: igual que el umbral de dinero, para que un área con dinero siempre pida el código. */
const PIDE_CONFIRMACION = 500_000;

/** El área tiene algún campo de dinero (Finanzas, o cualquiera que los tenga). */
async function manejaDinero(tx: ActionContext["tx"], areaId: string): Promise<boolean> {
  const { rows } = await tx.query(
    "select exists (select 1 from collections c, jsonb_each(c.schema -> 'campos') f where c.area_id = $1 and not c.archived and f.value ->> 'tipo' = 'dinero') as dinero",
    [areaId],
  );
  return rows[0].dinero;
}

const areaDe = async (tx: ActionContext["tx"], tablero: string): Promise<string | null> => (await tx.query("select area_id from dashboards where id = $1", [tablero])).rows[0]?.area_id ?? null;

export const enlaces = [
  defineAction({
    id: "nucleo.crear_enlace_publico",
    descripcion:
      "Crea un enlace público de solo lectura a los bloques que elijas de un tablero: lo abre cualquiera que lo tenga, sin cuenta. Devuelve el enlace una sola vez. Un área con campos de dinero pide confirmación y, por omisión, el enlace no muestra montos. Solo lo hace quien define el área.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({
      tablero: tableroRef,
      bloques: z.array(z.string().min(1)).min(1).max(40).describe("Ids de los bloques del tablero que se ven; nada más sale."),
      titulo: z.string().trim().min(1).max(80).optional().describe("El título de la página; sin él, el nombre del tablero."),
      dias: z.number().int().min(1).max(3650).nullable().optional().describe("Días que vale; 90 por omisión. null: no caduca."),
      con_montos: z.boolean().optional().describe("Mostrar las cifras de dinero. Por omisión no."),
      con_autores: z.boolean().optional().describe("Mostrar quién añadió cada registro. Por omisión no."),
      clave: z.string().min(4).max(64).optional().describe("Una contraseña corta que se pide al abrir."),
      motivo,
      confirmacion: camposDeDinero.confirmacion,
    }),
    salida: z.object({
      enlace: id,
      titulo: z.string(),
      token: z.string().describe("Se muestra una sola vez."),
      direccion: z.string().describe("Ruta de la página pública en este servidor."),
      caduca: z.string().nullable(),
    }),
    area: ({ tx }, e) => areaDe(tx, e.tablero),
    confirmar: {
      monto: async (e, { tx }) => {
        const area = await areaDe(tx, e.tablero);
        return area && (await manejaDinero(tx, area)) ? PIDE_CONFIRMACION : 0;
      },
      mensaje: () => "esta área maneja dinero y un enlace público lo abre cualquiera que lo tenga (por omisión sin montos)",
    },
    ejemplo: (e) => ({ tablero: e.tablero, bloques: ["lista"], titulo: "Lista del súper", motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      const t = (await tx.query("select d.area_id, d.name, d.definition, a.workspace_id from dashboards d join areas a on a.id = d.area_id where d.id = $1 and not a.archived", [e.tablero])).rows[0];
      if (!t) throw new DomainError("no_existe", "ese tablero no existe o está archivado");
      const existentes = new Set((t.definition.bloques as { id: string }[]).map((b) => b.id));
      const bloques = [...new Set(e.bloques)];
      const falta = bloques.find((b) => !existentes.has(b));
      if (falta) throw new DomainError("invalido", `el tablero no tiene un bloque «${falta}»`);
      if ((await tx.query("select count(*)::int as n from public_links")).rows[0].n >= MAX_ENLACES) throw new DomainError("limite", `ya tienes ${MAX_ENLACES} enlaces públicos: revoca alguno`);
      const dias = e.dias === undefined ? DIAS_POR_OMISION : e.dias;
      const titulo = e.titulo ?? t.name;
      const enlace = newPublicLinkToken();
      const llave = (await tx.query(
        `insert into agent_keys (user_id, name, kind, token_hash, prefix, expires_at)
         values ($1, $2, 'enlace', $3, $4, case when $5::int is null then null else now() + make_interval(days => $5::int) end) returning id, expires_at`,
        [userId, `enlace ${enlace.token.slice(7, 15)}`, enlace.hash, enlace.prefix, dias],
      )).rows[0];
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [llave.id, t.area_id, t.workspace_id]);
      const l = (await tx.query(
        `insert into public_links (workspace_id, area_id, owner_id, dashboard_id, key_id, titulo, blocks, con_montos, con_autores, pass_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
        [t.workspace_id, t.area_id, userId, e.tablero, llave.id, titulo, bloques, e.con_montos ?? false, e.con_autores ?? false, e.clave ? await hashClaveDeEnlace(e.clave) : null],
      )).rows[0];
      // el libro del área dice que hay un enlace público, sin el enlace ni lo que muestra
      await tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, $3, 'public_link_create', 'public_link', $4, $5, $6)",
        [t.workspace_id, t.area_id, userId, l.id, JSON.stringify({ bloques: bloques.length, caduca: llave.expires_at?.toISOString() ?? null, montos: e.con_montos ?? false, autores: e.con_autores ?? false, clave: Boolean(e.clave) }), e.motivo],
      );
      return { enlace: l.id, titulo, token: enlace.token, direccion: `/e/${enlace.token}`, caduca: llave.expires_at?.toISOString() ?? null };
    },
  }),

  defineAction({
    id: "nucleo.listar_enlaces_publicos",
    descripcion: "Tus enlaces públicos: qué muestran, hasta cuándo valen y cuántas veces se abrieron. Nunca muestra el enlace.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      enlaces: z.array(z.object({
        enlace: id,
        titulo: z.string(),
        prefijo: z.string(),
        area: z.string().nullable().describe("null si ya no ves el área."),
        tablero: z.string().nullable(),
        bloques: z.array(z.string()),
        estado: z.enum(["vigente", "caducado"]),
        creado: z.string(),
        caduca: z.string().nullable(),
        con_clave: z.boolean(),
        con_montos: z.boolean(),
        con_autores: z.boolean(),
        aperturas: z.number().int().describe("Veces que se abrió, desde que existe."),
        aperturas_30_dias: z.number().int(),
        ultimo_uso: z.string().nullable(),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select l.id, l.titulo, k.prefix, a.name as area, d.name as tablero, l.blocks, l.created_at, l.last_used_at, l.opens, l.con_montos, l.con_autores,
                (l.pass_hash is not null) as con_clave, k.expires_at,
                coalesce((select sum(x.opens) from public_link_days x where x.link_id = l.id and x.day >= current_date - 29), 0)::int as recientes
         from public_links l
         join agent_keys k on k.id = l.key_id
         left join areas a on a.id = l.area_id
         left join dashboards d on d.id = l.dashboard_id
         order by l.id desc limit 100`,
      );
      return {
        enlaces: rows.map((r) => ({
          enlace: r.id,
          titulo: r.titulo,
          prefijo: r.prefix,
          area: r.area,
          tablero: r.tablero,
          bloques: r.blocks,
          estado: r.expires_at && r.expires_at <= new Date() ? ("caducado" as const) : ("vigente" as const),
          creado: r.created_at.toISOString(),
          caduca: r.expires_at?.toISOString() ?? null,
          con_clave: r.con_clave,
          con_montos: r.con_montos,
          con_autores: r.con_autores,
          aperturas: r.opens,
          aperturas_30_dias: r.recientes,
          ultimo_uso: r.last_used_at?.toISOString() ?? null,
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.revocar_enlace_publico",
    descripcion: "Revoca un enlace público: deja de servir al instante, para siempre.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ enlace: id }),
    salida: z.object({ enlace: id }),
    ejemplo: (e) => ({ enlace: e.invitacion }),
    async ejecutar({ tx, userId }, e) {
      const l = (await tx.query("delete from public_links where id = $1 returning key_id, workspace_id, area_id", [e.enlace])).rows[0];
      if (!l) throw new DomainError("no_existe", "ese enlace no existe o ya estaba revocado");
      await tx.query("update agent_keys set revoked_at = now() where id = $1", [l.key_id]);
      // quien ya salió del espacio revoca igual; solo el renglón del libro se omite
      await tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) select $1::uuid, $2::uuid, $3::uuid, 'public_link_revoke', 'public_link', $4::uuid, 'enlace público revocado' where app.is_member($1::uuid)",
        [l.workspace_id, l.area_id, userId, e.enlace],
      );
      return { enlace: e.enlace };
    },
  }),
];
