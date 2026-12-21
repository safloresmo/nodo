import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionContext, type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { NIVEL, NIVEL_BASE, id, motivo, nivel } from "./comun.ts";

// Compartir con cuentas que ya existen (ADR 0007). Quién entra y quién sale lo deciden las funciones de la base
// (migración 0010); aquí se valida la entrada, se traducen sus errores y se da la forma que ve quien usa Nodo.

const ROL = { owner: "dueno", admin: "administrador", member: "miembro" } as const;
const rolEntrada = z.enum(["administrador", "miembro"]);
const usuario = z.string().trim().min(1, "falta el nombre de usuario").max(31).describe("El nombre de usuario de la cuenta, con o sin @.");
const dias = z.number().int().min(1).max(90).default(30).describe("Días que vale la invitación.");

/** Lo que la base rechaza con un código propio, dicho como la API lo dice. */
async function traducir<T>(fn: () => Promise<T>, noExiste = "esa invitación no existe, caducó o ya se respondió"): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "42501") throw new DomainError("sin_permiso", (error as Error).message);
    if (code === "P0002") throw new DomainError("no_existe", noExiste);
    if (code === "23505") throw new DomainError("repetido", "ya hay una invitación pendiente para esa persona y ese destino");
    if (code === "NI002") throw new DomainError("limite", (error as Error).message);
    throw error;
  }
}

// Que invitar tarde lo mismo exista o no el nombre: la base ya hace las mismas operaciones; esto tapa lo que quede de diferencia.
const PISO_MS = 150;
async function conPiso<T>(fn: () => Promise<T>): Promise<T> {
  const inicio = performance.now();
  try {
    return await fn();
  } finally {
    const falta = PISO_MS - (performance.now() - inicio);
    if (falta > 0) await new Promise((r) => setTimeout(r, falta));
  }
}

const nombreDeUsuario = (texto: string): string => texto.replace(/^@/, "").toLowerCase();
const delEspacio = async (_: unknown, e: { espacio: string }): Promise<string | null> => e.espacio;
const espacioDeArea = async ({ tx }: ActionContext, e: { area: string }): Promise<string | null> =>
  (await tx.query("select workspace_id from areas where id = $1", [e.area])).rows[0]?.workspace_id ?? null;

async function caducidad(tx: Tx, invitacion: string): Promise<string> {
  return (await tx.query("select expires_at from access_invites where id = $1", [invitacion])).rows[0].expires_at.toISOString();
}

const concesion = z.object({ area: id, nivel });
const invitadaDe = z.object({ invitacion: id, usuario: z.string(), caduca: z.string() }).describe("Igual exista o no esa cuenta: quien invita no puede averiguarlo.");

export const acceso: ActionDef[] = [
  defineAction({
    id: "nucleo.invitar_a_area",
    descripcion: "Invita a una cuenta que ya existe, por su nombre de usuario, a UNA sola área con un nivel. La persona la ve en su bandeja y decide; no ve nada más del espacio. La respuesta es la misma exista o no el nombre.",
    permiso: "definicion",
    agentes: false,
    porMinuto: 10,
    entrada: z.strictObject({ usuario, area: id, nivel, dias, motivo }),
    salida: invitadaDe.extend({ area: id, nivel }),
    espacio: espacioDeArea,
    ejemplo: (e) => ({ usuario: "beto", area: e.area, nivel: "datos" as const, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return conPiso(() =>
        traducir(async () => {
          const ws = (await tx.query("select workspace_id from areas where id = $1", [e.area])).rows[0].workspace_id;
          const { rows } = await tx.query("select app.invite_user($1, $2, $3, 'member', $4::access_level, '[]', $5, $6) as id", [ws, e.area, nombreDeUsuario(e.usuario), NIVEL_BASE[e.nivel], e.dias, e.motivo]);
          return { invitacion: rows[0].id, usuario: nombreDeUsuario(e.usuario), caduca: await caducidad(tx, rows[0].id), area: e.area, nivel: e.nivel };
        }),
      );
    },
  }),

  defineAction({
    id: "nucleo.invitar_a_espacio",
    descripcion: "Invita a una cuenta que ya existe, por su nombre de usuario, a un espacio compartido: como administrador, o como miembro con las áreas y niveles que indiques. La persona la ve en su bandeja y decide. La respuesta es la misma exista o no el nombre.",
    permiso: "definicion",
    agentes: false,
    porMinuto: 10,
    entrada: z.strictObject({
      usuario,
      espacio: id,
      rol: rolEntrada,
      areas: z.array(concesion).max(100).optional().describe("Para un miembro: qué áreas verá y con qué nivel. Un administrador no lleva áreas."),
      dias,
      motivo,
    }),
    salida: invitadaDe.extend({ espacio: id, rol: rolEntrada }),
    espacio: delEspacio,
    ejemplo: (e) => ({ usuario: "beto", espacio: e.espacio, rol: "miembro" as const, areas: [{ area: e.area, nivel: "leer" as const }], motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const areas = e.areas ?? [];
      if ((await tx.query("select kind from workspaces where id = $1", [e.espacio])).rows[0].kind === "personal") {
        throw new DomainError("invalido", "un espacio personal no se comparte entero: comparte un área, o muévela a un espacio compartido");
      }
      if (e.rol === "miembro" && areas.length === 0) throw new DomainError("invalido", "un miembro sin áreas no vería nada: indica al menos una");
      if (e.rol === "administrador" && areas.length > 0) throw new DomainError("invalido", "un administrador ve todo; no lleva áreas");
      if (new Set(areas.map((a) => a.area)).size !== areas.length) throw new DomainError("invalido", "hay un área repetida");
      const { rows: validas } = await tx.query("select count(*)::int as n from areas where workspace_id = $1 and not archived and id = any($2::uuid[])", [e.espacio, areas.map((a) => a.area)]);
      if (validas[0].n !== areas.length) throw new DomainError("invalido", "alguna de las áreas no existe en este espacio");
      return conPiso(() =>
        traducir(async () => {
          const grants = areas.map((a) => ({ area: a.area, level: NIVEL_BASE[a.nivel] }));
          const { rows } = await tx.query("select app.invite_user($1, null, $2, $3::member_role, null, $4::jsonb, $5, $6) as id", [
            e.espacio, nombreDeUsuario(e.usuario), e.rol === "administrador" ? "admin" : "member", JSON.stringify(grants), e.dias, e.motivo,
          ]);
          return { invitacion: rows[0].id, usuario: nombreDeUsuario(e.usuario), caduca: await caducidad(tx, rows[0].id), espacio: e.espacio, rol: e.rol };
        }),
      );
    },
  }),

  defineAction({
    id: "nucleo.mis_invitaciones",
    descripcion: "Las invitaciones que otras cuentas te hicieron y siguen pendientes, con quién te invita y a qué.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      invitaciones: z.array(z.object({
        invitacion: id,
        de: z.object({ nombre: z.string(), usuario: z.string() }),
        espacio: z.string().describe("Nombre del espacio; «Personal de …» si es el de otra persona."),
        alcance: z.enum(["area", "espacio"]),
        area: z.object({ area: id, nombre: z.string() }).nullable(),
        rol: rolEntrada,
        nivel: nivel.nullable().describe("Solo en una invitación a un área."),
        areas: z.array(z.object({ area: id, nombre: z.string(), nivel })).describe("Las áreas de una invitación de miembro a un espacio."),
        caduca: z.string(),
        creada: z.string(),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query("select * from app.my_invitations()");
      return {
        invitaciones: rows.map((r) => ({
          invitacion: r.id,
          de: { nombre: r.by_name, usuario: r.by_username },
          espacio: r.workspace,
          alcance: r.area_id ? ("area" as const) : ("espacio" as const),
          area: r.area_id ? { area: r.area_id, nombre: r.area } : null,
          rol: r.role === "admin" ? ("administrador" as const) : ("miembro" as const),
          nivel: r.level ? NIVEL[r.level as keyof typeof NIVEL] : null,
          areas: (r.grants as { area: string; nombre: string; level: keyof typeof NIVEL }[]).map((g) => ({ area: g.area, nombre: g.nombre, nivel: NIVEL[g.level] })),
          caduca: r.expires_at.toISOString(),
          creada: r.created_at.toISOString(),
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.responder_invitacion",
    descripcion: "Aceptas o rechazas una invitación que te hicieron. Nadie queda agregado sin aceptar.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ invitacion: id, respuesta: z.enum(["aceptar", "rechazar"]) }),
    salida: z.object({ estado: z.enum(["aceptada", "rechazada"]), espacio: id.nullable(), area: id.nullable(), nombre: z.string().nullable().describe("El área o espacio al que entraste.") }),
    ejemplo: (e) => ({ invitacion: e.invitacion, respuesta: "aceptar" as const }),
    async ejecutar({ tx }, e) {
      const aceptar = e.respuesta === "aceptar";
      const r = await traducir(async () => (await tx.query("select * from app.respond_invitation($1, $2)", [e.invitacion, aceptar])).rows[0]);
      if (!aceptar) return { estado: "rechazada" as const, espacio: null, area: null, nombre: null };
      const nombre = r.out_area
        ? (await tx.query("select name from areas where id = $1", [r.out_area])).rows[0]?.name
        : (await tx.query("select name from workspaces where id = $1", [r.out_workspace])).rows[0]?.name;
      return { estado: "aceptada" as const, espacio: r.out_workspace, area: r.out_area, nombre: nombre ?? null };
    },
  }),

  defineAction({
    id: "nucleo.cancelar_invitacion",
    descripcion: "Cancela una invitación a una cuenta que sigue pendiente: deja de aparecer en su bandeja.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ invitacion: id, motivo }),
    salida: z.object({ invitacion: id }),
    espacio: async ({ tx }, e) => (await tx.query("select workspace_id from access_invites where id = $1", [e.invitacion])).rows[0]?.workspace_id ?? null,
    ejemplo: (e) => ({ invitacion: e.invitacion, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      await traducir(() => tx.query("select app.cancel_invite($1, $2)", [e.invitacion, e.motivo]));
      return { invitacion: e.invitacion };
    },
  }),

  defineAction({
    id: "nucleo.ver_acceso",
    descripcion: "Quién tiene acceso a un espacio o a un área y con qué nivel, y las invitaciones que siguen pendientes. Solo para quien administra.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id.optional(), area: id.optional() }).refine((e) => (e.espacio === undefined) !== (e.area === undefined), "indica el espacio o el área, no los dos"),
    salida: z.object({
      personas: z.array(z.object({
        usuario: id,
        nombre: z.string(),
        nombre_de_usuario: z.string(),
        rol: z.enum(["dueno", "administrador", "miembro", "invitado"]),
        nivel: nivel.nullable().describe("En un área: su nivel (quien administra tiene «definicion»). En un espacio, null."),
        areas: z.array(concesion).optional().describe("En un espacio: las áreas que tiene."),
      })),
      invitaciones: z.array(z.object({
        invitacion: id,
        para: z.string().describe("El nombre de usuario que se escribió."),
        alcance: z.enum(["area", "espacio"]),
        area: id.nullable(),
        rol: rolEntrada,
        nivel: nivel.nullable(),
        areas: z.array(concesion),
        estado: z.enum(["pendiente", "caducada"]),
        caduca: z.string(),
        creada: z.string(),
        por: z.string(),
      })),
      enlaces: z.array(z.object({ invitacion: id, nivel, caduca: z.string() })).describe("Invitaciones por enlace pendientes que dan acceso a esta área; solo con «area»."),
    }),
    espacio: async ({ tx }, e) => e.espacio ?? (e.area ? await espacioDeArea({ tx } as ActionContext, { area: e.area }) : null),
    ejemplo: (e) => ({ espacio: e.espacio }),
    async ejecutar({ tx }, e) {
      const ws: string = e.espacio ?? (await espacioDeArea({ tx } as ActionContext, { area: e.area! }))!;
      const personas = e.area
        ? (await tx.query(
            `select m.user_id, m.role, m.guest, p.name, p.username, g.level
             from memberships m join profiles p on p.user_id = m.user_id
             left join area_grants g on g.area_id = $2 and g.user_id = m.user_id
             where m.workspace_id = $1 and (m.role in ('owner', 'admin') or g.level is not null)
             order by m.role, m.since, p.username`,
            [ws, e.area],
          )).rows.map((r) => ({ usuario: r.user_id, nombre: r.name, nombre_de_usuario: r.username, rol: r.guest ? ("invitado" as const) : ROL[r.role as keyof typeof ROL], nivel: r.level ? NIVEL[r.level as keyof typeof NIVEL] : r.role === "member" ? null : ("definicion" as const) }))
        : (await tx.query(
            `select m.user_id, m.role, m.guest, p.name, p.username,
                    coalesce(json_agg(json_build_object('area', g.area_id, 'level', g.level) order by g.area_id) filter (where g.area_id is not null), '[]') as grants
             from memberships m join profiles p on p.user_id = m.user_id
             left join area_grants g on g.workspace_id = m.workspace_id and g.user_id = m.user_id
             where m.workspace_id = $1
             group by m.user_id, m.role, m.guest, m.since, p.name, p.username
             order by m.role, m.since, p.username`,
            [ws],
          )).rows.map((r) => ({
            usuario: r.user_id,
            nombre: r.name,
            nombre_de_usuario: r.username,
            rol: r.guest ? ("invitado" as const) : ROL[r.role as keyof typeof ROL],
            nivel: null,
            areas: (r.grants as { area: string; level: keyof typeof NIVEL }[]).map((g) => ({ area: g.area, nivel: NIVEL[g.level] })),
          }));
      const { rows: inv } = await tx.query(
        `select i.id, i.invitee_username, i.area_id, i.role, i.level, i.grants, i.expires_at, i.created_at, i.expires_at <= now() as expired, p.name as por
         from access_invites i join profiles p on p.user_id = i.invited_by
         where i.workspace_id = $1 and i.accepted_at is null and i.declined_at is null and i.revoked_at is null
           and ($2::uuid is null or i.area_id = $2 or (i.area_id is null and (i.role = 'admin' or jsonb_path_exists(i.grants, '$[*] ? (@.area == $a)', jsonb_build_object('a', $2::text)))))
         order by i.id desc`,
        [ws, e.area ?? null],
      );
      const enlaces = e.area
        ? (await tx.query(
            `select id, expires_at, (select g.value ->> 'level' from jsonb_array_elements(grants) g where g.value ->> 'area' = $2 limit 1) as level
             from invitations
             where workspace_id = $1 and accepted_at is null and revoked_at is null and expires_at > now() and role = 'member'
               and jsonb_path_exists(grants, '$[*] ? (@.area == $a)', jsonb_build_object('a', $2::text))
             order by id desc`,
            [ws, e.area],
          )).rows.map((r) => ({ invitacion: r.id, nivel: NIVEL[r.level as keyof typeof NIVEL], caduca: r.expires_at.toISOString() }))
        : [];
      return {
        personas,
        invitaciones: inv.map((r) => ({
          invitacion: r.id,
          para: r.invitee_username,
          alcance: r.area_id ? ("area" as const) : ("espacio" as const),
          area: r.area_id,
          rol: r.role === "admin" ? ("administrador" as const) : ("miembro" as const),
          nivel: r.level ? NIVEL[r.level as keyof typeof NIVEL] : null,
          areas: (r.grants as { area: string; level: keyof typeof NIVEL }[]).map((g) => ({ area: g.area, nivel: NIVEL[g.level] })),
          estado: r.expired ? ("caducada" as const) : ("pendiente" as const),
          caduca: r.expires_at.toISOString(),
          creada: r.created_at.toISOString(),
          por: r.por,
        })),
        enlaces,
      };
    },
  }),

  defineAction({
    id: "nucleo.salir_de_area",
    descripcion: "Dejas de tener acceso a un área que te dieron. Si era lo único que tenías en ese espacio, sales también de él. Quien administra el espacio no tiene una concesión de la que salir.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ area: id }),
    salida: z.object({ area: id }),
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx, userId }, e) {
      const a = (await tx.query("select workspace_id from areas where id = $1", [e.area])).rows[0];
      if (a && (await tx.query("select app.is_admin($1) as ok", [a.workspace_id])).rows[0].ok) throw new DomainError("invalido", "administras este espacio: no tienes una concesión de la que salir");
      const mia = a ? (await tx.query("select level from area_grants where area_id = $1 and user_id = $2", [e.area, userId])).rows[0] : null;
      if (!a || !mia) throw new DomainError("no_existe", "no tienes acceso a esa área");
      // el renglón va antes: sin más concesiones, el invitado deja de ser miembro y ya no podría escribirlo
      const rid = (await tx.query("select uuidv7() as id")).rows[0].id;
      await tx.query(
        `insert into ledger (id, workspace_id, actor_user_id, action, target_type, target_id, before, reason)
         values ($1, $2, app.user_id(), 'leave_area', 'membership', $3, $4, 'salió del área')`,
        [rid, a.workspace_id, userId, JSON.stringify({ area: e.area, level: mia.level })],
      );
      await tx.query("delete from area_grants where area_id = $1 and user_id = $2", [e.area, userId]);
      await tx.query("select app.prune_access($1, $2)", [a.workspace_id, userId]);
      return { area: e.area };
    },
  }),

  defineAction({
    id: "nucleo.transferir_espacio",
    descripcion: "Pasas la propiedad de un espacio compartido a otro de sus miembros. Quedas como administrador y ya podrías salirte. Solo el dueño.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ espacio: id, usuario: id, motivo }),
    salida: z.object({ espacio: id, dueno: id }),
    espacio: delEspacio,
    ejemplo: (e) => ({ espacio: e.espacio, usuario: e.invitacion, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      await traducir(() => tx.query("select app.transfer_workspace($1, $2, $3)", [e.espacio, e.usuario, e.motivo]));
      return { espacio: e.espacio, dueno: e.usuario };
    },
  }),

  defineAction({
    id: "nucleo.mover_area",
    descripcion:
      "Mueve un área, con sus colecciones, registros, tableros, notas e historial, a otro espacio, de una sola vez. Exige ser dueño del espacio de origen y administrar el de destino. Quien tenía acceso al área lo conserva; quienes administran el espacio de origen y no el de destino lo pierden, y con ello sus llaves y widgets sobre el área.",
    permiso: "definicion",
    agentes: false,
    entrada: z.strictObject({ area: id, espacio: id.describe("El espacio al que va."), motivo }),
    salida: z.object({ area: id, espacio: id, renglon: id }),
    espacio: espacioDeArea,
    ejemplo: (e) => ({ area: e.area, espacio: e.espacio, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      await traducir(() => tx.query("select app.move_area($1, $2, $3)", [e.area, e.espacio, e.motivo]), "esa área no existe");
      const rid = (await tx.query("select id from ledger where target_id = $1 and action = 'move' order by id desc limit 1", [e.area])).rows[0].id;
      return { area: e.area, espacio: e.espacio, renglon: rid };
    },
  }),
];
