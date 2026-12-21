import { createHash, randomBytes } from "node:crypto";
import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id, motivo } from "./comun.ts";

// Espacios compartidos, miembros e invitaciones por enlace. Cada acción lleva a la base solo
// lo que las políticas de 0001 y 0003 ya permiten; aquí se cuida que el error sea legible.

const ROL = { owner: "dueno", admin: "administrador", member: "miembro" } as const;
const NIVEL = { read: "leer", write: "datos", define: "definicion" } as const;
const NIVEL_BASE = { leer: "read", datos: "write", definicion: "define" } as const;

const rolEntrada = z.enum(["administrador", "miembro"]);
const nivel = z.enum(["leer", "datos", "definicion"]);
const nivelSalida = z.enum(["leer", "datos", "definicion"]);
const areaConNivel = z.strictObject({ area: id, nivel });
const concesiones = z.array(z.object({ area: id, nivel: nivelSalida }));

const delEspacio = async (_: unknown, e: { espacio: string }): Promise<string | null> => e.espacio;
const hash = (token: string): string => createHash("sha256").update(token).digest("hex");

type Concesion = { area: string; level: keyof typeof NIVEL };
const aBorde = (c: Concesion[]) => c.map((g) => ({ area: g.area, nivel: NIVEL[g.level] }));

async function renglon(tx: Tx, ws: string, action: string, target: string, why: string, before: unknown, after: unknown, type = "membership"): Promise<string> {
  // sin RETURNING: quien no administra no puede leer el renglón que acaba de escribir
  const rid = (await tx.query("select uuidv7() as id")).rows[0].id as string;
  await tx.query(
    `insert into ledger (id, workspace_id, actor_user_id, action, target_type, target_id, before, after, reason)
     values ($1, $2, app.user_id(), $3, $4, $5, $6, $7, $8)`,
    [rid, ws, action, type, target, JSON.stringify(before ?? null), JSON.stringify(after ?? null), why],
  );
  return rid;
}

/** Rol y concesiones de un miembro; null si no pertenece al espacio. */
async function situacion(tx: Tx, ws: string, user: string): Promise<{ role: keyof typeof ROL; guest: boolean; grants: Concesion[] } | null> {
  const m = (await tx.query("select role, guest from memberships where workspace_id = $1 and user_id = $2", [ws, user])).rows[0];
  if (!m) return null;
  const g = (await tx.query("select area_id as area, level from area_grants where workspace_id = $1 and user_id = $2 order by area_id", [ws, user])).rows;
  return { role: m.role, guest: m.guest, grants: g };
}

/** Tras quitar o bajar a alguien: sus llaves, conexiones y widgets sobre lo que ya no alcanza se borran (migración 0010). */
const podar = (tx: Tx, ws: string, user: string) => tx.query("select app.prune_access($1, $2)", [ws, user]);

/** Todas las áreas deben ser de este espacio y estar vigentes. */
async function areasValidas(tx: Tx, ws: string, areas: string[]): Promise<void> {
  const { rows } = await tx.query("select count(*)::int as n from areas where workspace_id = $1 and not archived and id = any($2::uuid[])", [ws, areas]);
  if (rows[0].n !== new Set(areas).size) throw new DomainError("invalido", "alguna de las áreas no existe en este espacio");
}

/** El dueño y uno mismo quedan fuera de los cambios sobre otros miembros. */
async function objetivo(tx: Tx, ws: string, user: string, yo: string) {
  const s = await situacion(tx, ws, user);
  if (!s) throw new DomainError("no_existe", "esa persona no es miembro de este espacio");
  if (s.role === "owner") throw new DomainError("sin_permiso", "el dueño del espacio no se toca");
  if (user === yo) throw new DomainError("invalido", "no puedes hacerlo sobre ti; para irte usa «salir_de_espacio»");
  return s;
}

export const espacios: ActionDef[] = [
  defineAction({
    id: "nucleo.listar_espacios",
    descripcion: "Los espacios donde eres miembro, con tu rol y si son personales o compartidos.",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({ espacios: z.array(z.object({ espacio: id, nombre: z.string(), tipo: z.enum(["personal", "compartido"]), rol: z.enum(["dueno", "administrador", "miembro"]) })) }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select w.id, w.name, w.kind, m.role from memberships m join workspaces w on w.id = m.workspace_id
         where m.user_id = app.user_id() and not m.guest order by w.kind, w.created_at`,
      );
      return { espacios: rows.map((r) => ({ espacio: r.id, nombre: r.name, tipo: r.kind === "personal" ? ("personal" as const) : ("compartido" as const), rol: ROL[r.role as keyof typeof ROL] })) };
    },
  }),

  defineAction({
    id: "nucleo.crear_espacio",
    descripcion: "Crea un espacio compartido. Quien lo crea es su dueño.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ nombre: z.string().trim().min(1, "falta el nombre").max(100) }),
    salida: z.object({ espacio: id, nombre: z.string() }),
    ejemplo: () => ({ nombre: "Casa" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query("select app.create_workspace($1) as ws", [e.nombre]);
      return { espacio: rows[0].ws, nombre: e.nombre };
    },
  }),

  defineAction({
    id: "nucleo.listar_miembros",
    descripcion: "Quién es miembro de un espacio y con qué rol. Quien administra ve además sus concesiones por área.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ espacio: id }),
    salida: z.object({
      miembros: z.array(z.object({
        usuario: id,
        nombre: z.string(),
        nombre_de_usuario: z.string(),
        rol: z.enum(["dueno", "administrador", "miembro"]),
        invitado: z.boolean().describe("true si solo entró a áreas sueltas: no es miembro del espacio entero."),
        areas: concesiones.optional().describe("Solo las ve quien administra."),
      })),
    }),
    espacio: delEspacio,
    ejemplo: (e) => ({ espacio: e.espacio }),
    async ejecutar({ tx }, e) {
      const admin = (await tx.query("select app.is_admin($1) as ok", [e.espacio])).rows[0].ok as boolean;
      const { rows } = await tx.query(
        `select m.user_id, m.role, m.guest, p.name, p.username,
                coalesce(json_agg(json_build_object('area', g.area_id, 'level', g.level) order by g.area_id) filter (where g.area_id is not null), '[]') as grants
         from memberships m
         join profiles p on p.user_id = m.user_id
         left join area_grants g on g.workspace_id = m.workspace_id and g.user_id = m.user_id and $2
         where m.workspace_id = $1
         group by m.user_id, m.role, m.guest, m.since, p.name, p.username
         order by m.since, p.username`,
        [e.espacio, admin],
      );
      return {
        miembros: rows.map((r) => ({
          usuario: r.user_id,
          nombre: r.name,
          nombre_de_usuario: r.username,
          rol: ROL[r.role as keyof typeof ROL],
          invitado: r.guest,
          ...(admin ? { areas: aBorde(r.grants) } : {}),
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.invitar",
    descripcion:
      "Invita a alguien a un espacio con un enlace. Devuelve el token una sola vez: no se puede volver a ver. Un miembro entra solo a las áreas que indiques; un administrador ve todo.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({
      espacio: id,
      rol: rolEntrada,
      areas: z.array(areaConNivel).max(100).optional().describe("Para un miembro: qué áreas verá y con qué nivel. Un administrador no lleva áreas."),
      correo: z.email().optional().describe("Solo informativo; no se envía nada."),
      dias: z.number().int().min(1).max(30).default(7).describe("Días que vale el enlace."),
      invitado: z.boolean().default(false).describe("Con un solo área: entra solo a ella, sin ser miembro del espacio ni ver a los demás."),
      motivo,
    }),
    salida: z.object({ invitacion: id, token: z.string(), caduca: z.string() }),
    espacio: delEspacio,
    ejemplo: (e) => ({ espacio: e.espacio, rol: "miembro" as const, areas: [{ area: e.area, nivel: "leer" as const }], dias: 7, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const areas = e.areas ?? [];
      if (e.rol === "miembro" && areas.length === 0) throw new DomainError("invalido", "un miembro sin áreas no vería nada: indica al menos una");
      if (e.rol === "administrador" && areas.length > 0) throw new DomainError("invalido", "un administrador ve todo; no lleva áreas");
      if (e.invitado && (e.rol !== "miembro" || areas.length !== 1)) throw new DomainError("invalido", "un invitado a un área lleva exactamente una");
      if (new Set(areas.map((a) => a.area)).size !== areas.length) throw new DomainError("invalido", "hay un área repetida");
      await areasValidas(tx, e.espacio, areas.map((a) => a.area));

      const token = randomBytes(32).toString("base64url");
      const grants = areas.map((a) => ({ area: a.area, level: NIVEL_BASE[a.nivel] }));
      const rol = e.rol === "administrador" ? "admin" : "member";
      const { rows } = await tx.query(
        `insert into invitations (workspace_id, invited_by, role, grants, token_hash, email, expires_at, guest)
         values ($1, app.user_id(), $2, $3, $4, $5, now() + make_interval(days => $6), $7) returning id, expires_at`,
        [e.espacio, rol, JSON.stringify(grants), hash(token), e.correo ?? null, e.dias, e.invitado],
      );
      await renglon(tx, e.espacio, "invite", rows[0].id, e.motivo, null, { role: rol, grants, guest: e.invitado, expires_at: rows[0].expires_at.toISOString() }, "invitation");
      return { invitacion: rows[0].id, token, caduca: rows[0].expires_at.toISOString() };
    },
  }),

  defineAction({
    id: "nucleo.listar_invitaciones",
    descripcion: "Las invitaciones de un espacio que aún no se usan ni se revocan, pendientes o caducadas. Nunca muestra el token.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id }),
    salida: z.object({
      invitaciones: z.array(z.object({
        invitacion: id,
        rol: z.enum(["administrador", "miembro"]),
        areas: concesiones,
        correo: z.string().nullable(),
        estado: z.enum(["pendiente", "caducada"]),
        caduca: z.string(),
        creada: z.string(),
      })),
    }),
    espacio: delEspacio,
    ejemplo: (e) => ({ espacio: e.espacio }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query(
        `select id, role, grants, email, expires_at, created_at, expires_at <= now() as expired from invitations
         where workspace_id = $1 and accepted_at is null and revoked_at is null order by id desc`,
        [e.espacio],
      );
      return {
        invitaciones: rows.map((r) => ({
          invitacion: r.id,
          rol: r.role === "admin" ? ("administrador" as const) : ("miembro" as const),
          areas: aBorde((r.grants as { area: string; level: keyof typeof NIVEL }[]).map((g) => ({ area: g.area, level: g.level }))),
          correo: r.email,
          estado: r.expired ? ("caducada" as const) : ("pendiente" as const),
          caduca: r.expires_at.toISOString(),
          creada: r.created_at.toISOString(),
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.revocar_invitacion",
    descripcion: "Anula una invitación pendiente: su enlace deja de servir.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ invitacion: id, motivo }),
    salida: z.object({ invitacion: id }),
    espacio: async ({ tx }, e) => (await tx.query("select workspace_id from invitations where id = $1", [e.invitacion])).rows[0]?.workspace_id ?? null,
    ejemplo: (e) => ({ invitacion: e.invitacion, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const { rows } = await tx.query(
        "update invitations set revoked_at = now() where id = $1 and accepted_at is null and revoked_at is null returning workspace_id",
        [e.invitacion],
      );
      if (!rows[0]) throw new DomainError("no_existe", "la invitación ya se usó o se revocó");
      await renglon(tx, rows[0].workspace_id, "revoke", e.invitacion, e.motivo, null, null, "invitation");
      return { invitacion: e.invitacion };
    },
  }),

  defineAction({
    id: "nucleo.aceptar_invitacion",
    descripcion: "Entra a un espacio con el token de una invitación. Sirve una sola vez.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ token: z.string().trim().min(10).max(200) }),
    salida: z.object({ espacio: id, nombre: z.string(), rol: z.enum(["dueno", "administrador", "miembro"]) }),
    ejemplo: () => ({ token: "token-de-ejemplo-con-letras" }),
    async ejecutar({ tx }, e) {
      let ws: string;
      try {
        ws = (await tx.query("select app.accept_invitation($1) as ws", [hash(e.token)])).rows[0].ws;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "P0002") throw new DomainError("no_existe", "la invitación no existe, caducó o ya se usó");
        if (code === "23505") throw new DomainError("repetido", "ya eres miembro de ese espacio");
        throw error;
      }
      const { rows } = await tx.query("select w.name, m.role from workspaces w join memberships m on m.workspace_id = w.id and m.user_id = app.user_id() where w.id = $1", [ws]);
      return { espacio: ws, nombre: rows[0].name, rol: ROL[rows[0].role as keyof typeof ROL] };
    },
  }),

  defineAction({
    id: "nucleo.cambiar_permiso",
    descripcion: "Cambia el rol de un miembro y/o el nivel que tiene en un área; con «nivel: null» se le quita esa área. El dueño no se toca.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({
      espacio: id,
      usuario: id,
      rol: rolEntrada.optional(),
      areas: z.array(z.strictObject({ area: id, nivel: nivel.nullable() })).max(100).optional(),
      motivo,
    }),
    salida: z.object({ usuario: id, rol: z.enum(["administrador", "miembro"]), areas: concesiones, renglon: id }),
    espacio: delEspacio,
    ejemplo: (e) => ({ espacio: e.espacio, usuario: e.invitacion, rol: "miembro" as const, areas: [{ area: e.area, nivel: "datos" as const }], motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      if (!e.rol && !e.areas?.length) throw new DomainError("invalido", "indica el rol, las áreas o ambos");
      const antes = await objetivo(tx, e.espacio, e.usuario, userId);
      if (antes.guest) {
        // un invitado solo cambia de nivel o se retira de lo que ya tiene; lo nuevo pide su aceptación
        if (e.rol) throw new DomainError("invalido", "esa persona entró solo a áreas sueltas: invítala al espacio para darle un rol");
        const tiene = new Set(antes.grants.map((g) => g.area));
        if ((e.areas ?? []).some((a) => a.nivel !== null && !tiene.has(a.area))) throw new DomainError("invalido", "esa persona no tiene esa área: invítala a ella y decidirá si la acepta");
      }
      if (e.rol) {
        await tx.query("update memberships set role = $3 where workspace_id = $1 and user_id = $2", [e.espacio, e.usuario, e.rol === "administrador" ? "admin" : "member"]);
      }
      const ponen = (e.areas ?? []).filter((a) => a.nivel !== null);
      await areasValidas(tx, e.espacio, ponen.map((a) => a.area));
      for (const a of e.areas ?? []) {
        if (a.nivel === null) {
          await tx.query("delete from area_grants where workspace_id = $1 and user_id = $2 and area_id = $3", [e.espacio, e.usuario, a.area]);
        } else {
          await tx.query(
            `insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, $4)
             on conflict (area_id, user_id) do update set level = excluded.level`,
            [e.espacio, e.usuario, a.area, NIVEL_BASE[a.nivel]],
          );
        }
      }
      await podar(tx, e.espacio, e.usuario);
      // un invitado sin concesiones ya no es miembro: el renglón lo cuenta igual
      const despues = (await situacion(tx, e.espacio, e.usuario)) ?? { role: "member" as const, guest: true, grants: [] };
      const rid = await renglon(tx, e.espacio, "change_permission", e.usuario, e.motivo, antes, despues);
      return { usuario: e.usuario, rol: despues.role === "admin" ? ("administrador" as const) : ("miembro" as const), areas: aBorde(despues.grants), renglon: rid };
    },
  }),

  defineAction({
    id: "nucleo.quitar_miembro",
    descripcion: "Saca a un miembro de un espacio y le quita sus áreas. El dueño no se saca.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, usuario: id, motivo }),
    salida: z.object({ usuario: id, renglon: id }),
    espacio: delEspacio,
    ejemplo: (e) => ({ espacio: e.espacio, usuario: e.invitacion, motivo: "ejemplo" }),
    async ejecutar({ tx, userId }, e) {
      const antes = await objetivo(tx, e.espacio, e.usuario, userId);
      await tx.query("delete from area_grants where workspace_id = $1 and user_id = $2", [e.espacio, e.usuario]);
      await tx.query("delete from memberships where workspace_id = $1 and user_id = $2", [e.espacio, e.usuario]);
      await podar(tx, e.espacio, e.usuario);
      return { usuario: e.usuario, renglon: await renglon(tx, e.espacio, "remove_member", e.usuario, e.motivo, antes, null) };
    },
  }),

  defineAction({
    id: "nucleo.salir_de_espacio",
    descripcion: "Te sales de un espacio compartido. El dueño no puede.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ espacio: id }),
    salida: z.object({ espacio: id }),
    ejemplo: (e) => ({ espacio: e.espacio }),
    async ejecutar({ tx, userId }, e) {
      const antes = await situacion(tx, e.espacio, userId);
      if (!antes) throw new DomainError("no_existe", "no eres miembro de ese espacio");
      if (antes.role === "owner") throw new DomainError("sin_permiso", "el dueño no puede salirse de su espacio: transfiérelo antes a otro miembro");
      // el renglón va antes: ya fuera, ya no sería miembro para escribirlo
      await renglon(tx, e.espacio, "leave", userId, "salió del espacio", antes, null);
      await tx.query("delete from area_grants where workspace_id = $1 and user_id = $2", [e.espacio, userId]);
      await tx.query("delete from memberships where workspace_id = $1 and user_id = $2", [e.espacio, userId]);
      await podar(tx, e.espacio, userId);
      return { espacio: e.espacio };
    },
  }),
];
