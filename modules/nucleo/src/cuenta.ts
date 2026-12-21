import { DomainError } from "@nodo/core";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";

// La cuenta de una persona y su privacidad (ADR 0003): exportar sus datos, borrar su cuenta con
// plazo de gracia y el acceso de soporte del operador. Todo es solo de personas: una llave de agente nunca llega aquí.
// La base lo vuelve a exigir (migración 0019); estas acciones traducen sus errores y dicen las cosas en claro.

/** Los días entre pedir el borrado y que un trabajo lo haga de verdad. Lo fija app.request_account_deletion. */
export const DIAS_DE_GRACIA = 30;
/** Lo que hay que escribir para pedir el borrado: así un clic suelto no borra una cuenta. */
export const fraseDeBorrado = (usuario: string): string => `borrar la cuenta de ${usuario}`;

function traducir(error: unknown): never {
  const code = (error as { code?: string }).code;
  const mensaje = (error as Error).message;
  if (code === "NI002") throw new DomainError("limite", mensaje);
  if (code === "42501") throw new DomainError("sin_permiso", mensaje);
  if (code === "P0002") throw new DomainError("no_existe", mensaje);
  throw error;
}

/** Solo zonas IANA que el motor conoce; «UTC» y las abreviaturas sueltas (EST) se aceptan como las da Intl. */
const zonaValida = (z: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

const exportacion = z.object({
  exportacion: id,
  estado: z.enum(["pendiente", "lista", "bajada", "fallida", "caducada"]),
  pedida: z.string(),
  lista_el: z.string().nullable(),
  caduca: z.string().nullable().describe("Pasada esta hora el archivo se borra."),
  bytes: z.number().int().nullable(),
  sha256: z.string().nullable().describe("La huella SHA-256 del .zip, para comprobar la descarga."),
  error: z.string().nullable(),
});
const ESTADO = { pending: "pendiente", ready: "lista", downloaded: "bajada", failed: "fallida", expired: "caducada" } as const;

const planDeEspacio = z.strictObject({
  espacio: id,
  accion: z.enum(["transferir", "eliminar"]).describe("«transferir» pasa la propiedad a un miembro ahora mismo; «eliminar» borra el espacio y todo lo suyo junto con la cuenta."),
  a: id.optional().describe("Con «transferir»: la persona (su id de «listar_miembros» o de «revisar_borrado_de_cuenta») que será la dueña. Debe ser miembro del espacio, no una invitada a áreas sueltas."),
});

const concesionDeSoporte = z.object({
  concesion: id,
  concedida_por: z.string(),
  espacio: z.string().nullable().describe("null: todo lo que posee quien concede."),
  espacio_id: id.nullable(),
  area: z.string().nullable(),
  area_id: id.nullable(),
  nota: z.string().nullable(),
  concedida: z.string(),
  vence: z.string(),
  revocada: z.string().nullable(),
  vigente: z.boolean(),
});

const sesionDeSoporte = z.object({
  sesion: id,
  espacio: z.string(),
  espacio_id: id,
  area: z.string().nullable(),
  area_id: id.nullable(),
  operador: z.string(),
  motivo: z.string(),
  abierta: z.string(),
  vence: z.string(),
  cerrada: z.string().nullable(),
  cerrada_por: z.enum(["operador", "dueno"]).nullable(),
  vigente: z.boolean(),
  lecturas: z.number().int().describe("Cuántas acciones hizo el operador mientras estuvo abierta."),
  acciones: z.array(z.object({ accion: z.string(), veces: z.number().int() })),
});

const salidaRevision = z.object({
  usuario: z.string(),
  frase: z.string().describe("Lo que hay que escribir, tal cual, en «borrar_cuenta»."),
  dias_de_gracia: z.number().int(),
  puede_pedirlo: z.boolean(),
  bloqueos: z.array(z.string()).describe("Por qué no puedes pedirlo todavía (por ejemplo, ser la única operadora de la instancia)."),
  se_borra_con_todo: z.array(z.object({ espacio: id, nombre: z.string(), areas: z.number().int(), registros: z.number().int(), motivo: z.enum(["personal", "sin_mas_miembros"]) })),
  hay_que_decidir: z.array(z.object({ espacio: id, nombre: z.string(), miembros: z.array(z.object({ usuario: id, nombre: z.string(), nombre_de_usuario: z.string(), rol: z.enum(["administrador", "miembro"]) })) })),
  escrito_en_areas_de_otras_personas: z.object({ registros: z.number().int(), espacios: z.array(z.object({ espacio: id, nombre: z.string(), registros: z.number().int() })) }),
});

export const cuenta: ActionDef[] = [
  // ------------------------------------------------------------ perfil
  defineAction({
    id: "nucleo.cambiar_perfil",
    descripcion: "Cambia tu nombre o tu zona horaria. La zona debe ser una zona IANA válida, por ejemplo «America/Mexico_City». Solo cambia lo que mandas.",
    permiso: "datos",
    agentes: false,
    entrada: z
      .strictObject({
        nombre: z.string().trim().min(1).max(80).optional(),
        zona_horaria: z.string().max(64).optional(),
      })
      .refine((e) => e.nombre !== undefined || e.zona_horaria !== undefined, "indica el nombre o la zona horaria")
      .refine((e) => e.zona_horaria === undefined || zonaValida(e.zona_horaria), { path: ["zona_horaria"], message: "no es una zona horaria válida" }),
    salida: z.object({ nombre: z.string(), zona_horaria: z.string() }),
    ejemplo: () => ({ nombre: "Ana" }),
    async ejecutar({ tx, userId }, e) {
      const { rows } = await tx.query(
        "update profiles set name = coalesce($2, name), timezone = coalesce($3, timezone) where user_id = $1 returning name, timezone",
        [userId, e.nombre ?? null, e.zona_horaria ?? null],
      );
      return { nombre: rows[0].name, zona_horaria: rows[0].timezone };
    },
  }),

  // ------------------------------------------------------------ exportar
  defineAction({
    id: "nucleo.exportar_mis_datos",
    descripcion:
      "Pide un archivo .zip con todos tus datos en formatos abiertos: tus áreas con colecciones (JSON y CSV), registros (también los archivados), tableros, notas y libro; tus espacios y con quién los compartes; tus llaves y conexiones como datos de referencia (nunca sus secretos); tus dispositivos, preferencias y perfil; y un índice legible. Se prepara en segundo plano; cuando esté lista, bájala con tu sesión reciente: es de un solo uso y caduca a las 24 horas.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({ exportacion: id, estado: z.literal("pendiente") }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      try {
        return { exportacion: (await tx.query("select app.request_export() as id")).rows[0].id, estado: "pendiente" as const };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  defineAction({
    id: "nucleo.ver_mis_exportaciones",
    descripcion: "Tus exportaciones de datos, de la más nueva a la más vieja: si siguen preparándose, si están listas para bajar, cuándo caducan y la huella del archivo.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({ exportaciones: z.array(exportacion) }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query("select id, state, requested_at, ready_at, expires_at, size, sha256, error from export_files order by requested_at desc, id desc limit 20");
      return {
        exportaciones: rows.map((r) => ({
          exportacion: r.id,
          // una lista que ya caducó se dice caducada aunque el trabajo que la borra aún no haya corrido
          estado: r.state === "ready" && r.expires_at <= new Date() ? ("caducada" as const) : ESTADO[r.state as keyof typeof ESTADO],
          pedida: r.requested_at.toISOString(),
          lista_el: iso(r.ready_at),
          caduca: iso(r.expires_at),
          bytes: r.size === null ? null : Number(r.size),
          sha256: r.sha256,
          error: r.error,
        })),
      };
    },
  }),

  // ------------------------------------------------------------ borrar la cuenta
  defineAction({
    id: "nucleo.estado_de_cuenta",
    descripcion: "Si tu cuenta está activa o ya pediste borrarla, y en ese caso cuándo se borra de verdad y qué espacios se eliminarán con ella.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      estado: z.enum(["activa", "borrado_solicitado"]),
      usuario: z.string(),
      solicitado: z.string().nullable(),
      se_borra_el: z.string().nullable().describe("Hasta este momento puedes cancelar entrando a tu cuenta."),
      espacios_que_se_eliminan: z.array(z.object({ espacio: id, nombre: z.string() })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const yo = (await tx.query("select username from profiles where user_id = app.user_id()")).rows[0].username as string;
      const e = (await tx.query("select * from app.account_state()")).rows[0];
      if (!e?.requested_at) return { estado: "activa" as const, usuario: yo, solicitado: null, se_borra_el: null, espacios_que_se_eliminan: [] };
      const { rows } = await tx.query("select id, name from workspaces where id = any($1::uuid[]) order by name", [e.delete_workspaces]);
      return { estado: "borrado_solicitado" as const, usuario: yo, solicitado: iso(e.requested_at), se_borra_el: iso(e.purge_at), espacios_que_se_eliminan: rows.map((r) => ({ espacio: r.id, nombre: r.name })) };
    },
  }),

  defineAction({
    id: "nucleo.revisar_borrado_de_cuenta",
    descripcion: `Lo que pasaría si borras tu cuenta, sin hacer nada: qué espacios tuyos se borran con todo, en cuáles hay que decidir (pasar la propiedad a un miembro o eliminarlos), lo que escribiste en áreas de otras personas (se conserva, sin tu nombre: «Persona eliminada») y la frase que tendrás que escribir. El borrado se hace ${DIAS_DE_GRACIA} días después de pedirlo.`,
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: salidaRevision,
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const yo = (await tx.query("select user_id, username from profiles where user_id = app.user_id()")).rows[0] as { user_id: string; username: string };
      const solo = (await tx.query("select app.sole_operator() as ok")).rows[0].ok as boolean;
      const propios = (await tx.query("select id, name, kind from workspaces where owner_id = $1 order by kind desc, created_at", [yo.user_id])).rows as { id: string; name: string; kind: string }[];
      const conteo = async (ws: string) => ({
        areas: Number((await tx.query("select count(*) as n from areas where workspace_id = $1", [ws])).rows[0].n),
        registros: Number((await tx.query("select count(*) as n from records where workspace_id = $1", [ws])).rows[0].n),
      });
      const con_todo: z.input<typeof salidaRevision>["se_borra_con_todo"] = [];
      const decidir: z.input<typeof salidaRevision>["hay_que_decidir"] = [];
      for (const w of propios) {
        const miembros = (await tx.query(
          "select m.user_id, m.role, p.name, p.username from memberships m join profiles p on p.user_id = m.user_id where m.workspace_id = $1 and m.user_id <> $2 and not m.guest order by m.since, p.username",
          [w.id, yo.user_id],
        )).rows;
        if (w.kind === "personal" || miembros.length === 0) con_todo.push({ espacio: w.id, nombre: w.kind === "personal" ? "Personal" : w.name, ...(await conteo(w.id)), motivo: w.kind === "personal" ? "personal" : "sin_mas_miembros" });
        else decidir.push({ espacio: w.id, nombre: w.name, miembros: miembros.map((m) => ({ usuario: m.user_id, nombre: m.name, nombre_de_usuario: m.username, rol: m.role === "admin" ? ("administrador" as const) : ("miembro" as const) })) });
      }
      const ajenos = (await tx.query(
        "select w.id, w.name, count(*) as n from records r join workspaces w on w.id = r.workspace_id where r.created_by = $1 and w.owner_id <> $1 group by w.id, w.name order by w.name",
        [yo.user_id],
      )).rows;
      return {
        usuario: yo.username,
        frase: fraseDeBorrado(yo.username),
        dias_de_gracia: DIAS_DE_GRACIA,
        puede_pedirlo: !solo,
        bloqueos: solo ? ["Eres la única operadora de esta instancia: nombra a otra persona operadora antes de borrar tu cuenta."] : [],
        se_borra_con_todo: con_todo,
        hay_que_decidir: decidir,
        escrito_en_areas_de_otras_personas: { registros: ajenos.reduce((s, r) => s + Number(r.n), 0), espacios: ajenos.map((r) => ({ espacio: r.id, nombre: r.name, registros: Number(r.n) })) },
      };
    },
  }),

  defineAction({
    id: "nucleo.borrar_cuenta",
    descripcion: `Pide borrar tu cuenta. Pide una sesión abierta hace poco y que escribas la frase que dice «revisar_borrado_de_cuenta». La cuenta se desactiva en el acto (sin sesiones, llaves, conexiones, widgets ni avisos) y a los ${DIAS_DE_GRACIA} días se borra de verdad con todo lo tuyo; en ese plazo puedes entrar y cancelar. En cada espacio compartido tuyo con más gente, di si pasas la propiedad a un miembro o lo eliminas; lo que escribiste en áreas de otras personas se queda, como «Persona eliminada». La única operadora de la instancia no puede borrarse.`,
    permiso: "datos",
    agentes: false,
    sesionReciente: 10,
    entrada: z.strictObject({
      frase: z.string().trim().min(1).max(200).describe("La frase exacta que da «revisar_borrado_de_cuenta»."),
      espacios: z.array(planDeEspacio).max(50).default([]).describe("Qué pasa con cada espacio compartido tuyo que tiene más miembros."),
    }),
    salida: z.object({ solicitado: z.literal(true), se_borra_el: z.string(), dias_de_gracia: z.number().int() }),
    ejemplo: () => ({ frase: fraseDeBorrado("ana"), espacios: [] }),
    async ejecutar({ tx }, e) {
      const usuario = (await tx.query("select username from profiles where user_id = app.user_id()")).rows[0].username as string;
      if (e.frase.toLowerCase().replace(/\s+/g, " ") !== fraseDeBorrado(usuario)) throw new DomainError("invalido", `escribe la frase tal cual: «${fraseDeBorrado(usuario)}»`);
      for (const p of e.espacios) if ((p.accion === "transferir") !== (p.a !== undefined)) throw new DomainError("invalido", "«a» va con «transferir» y solo con «transferir»");
      try {
        const due = (await tx.query("select app.request_account_deletion($1::jsonb) as due", [JSON.stringify(e.espacios)])).rows[0].due as Date;
        return { solicitado: true as const, se_borra_el: due.toISOString(), dias_de_gracia: DIAS_DE_GRACIA };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  defineAction({
    id: "nucleo.cancelar_borrado_de_cuenta",
    descripcion: "Cancela el borrado de tu cuenta mientras no pase el plazo: vuelve a estar activa. Lo ya transferido a otra persona no se revierte; tus llaves, conexiones y avisos vuelven a servir.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({ cancelado: z.boolean().describe("false si no había nada que cancelar.") }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      try {
        return { cancelado: (await tx.query("select app.cancel_account_deletion() as ok")).rows[0].ok as boolean };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  // ------------------------------------------------------------ soporte
  defineAction({
    id: "nucleo.conceder_soporte",
    descripcion:
      "Dejas que la operadora de la instancia mire datos tuyos para ayudarte: sin tu permiso no puede. Eliges qué (un área, un espacio tuyo o todo lo tuyo; solo la dueña de un espacio lo concede) y por cuánto (24 horas por omisión, hasta 7 días). Es solo lectura, nunca ve secretos, cada acción suya queda a tu vista en «listar_soporte» y puedes revocarlo al instante con «revocar_soporte».",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      espacio: id.optional().describe("Un espacio tuyo; sin él, todo lo que posees."),
      area: id.optional().describe("Una sola área de ese espacio."),
      horas: z.number().int().min(1).max(168).default(24),
      nota: z.string().trim().min(1).max(200).optional().describe("Para qué (lo ve la operadora)."),
    }),
    salida: z.object({ concesion: id, vence: z.string() }),
    ejemplo: (e) => ({ espacio: e.espacio, horas: 24 }),
    async ejecutar({ tx }, e) {
      try {
        const concesion = (await tx.query("select app.grant_support($1, $2, $3, $4) as id", [e.espacio ?? null, e.area ?? null, e.horas, e.nota ?? null])).rows[0].id as string;
        return { concesion, vence: (await tx.query("select expires_at from support_grants where id = $1", [concesion])).rows[0].expires_at.toISOString() };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  defineAction({
    id: "nucleo.revocar_soporte",
    descripcion: "Quitas el acceso de soporte que concediste: deja de valer en el acto y se cierran sus sesiones abiertas, a media sesión.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ concesion: id }),
    salida: z.object({ revocada: z.boolean().describe("false si no es tuya o ya estaba revocada.") }),
    ejemplo: (e) => ({ concesion: e.invitacion }),
    async ejecutar({ tx }, e) {
      try {
        return { revocada: (await tx.query("select app.revoke_support($1) as ok", [e.concesion])).rows[0].ok as boolean };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  defineAction({
    id: "nucleo.abrir_soporte",
    descripcion:
      "Solo la operadora de la instancia, y solo donde la persona dueña concedió acceso antes («conceder_soporte»; las vigentes salen en «listar_soporte»). Abre una sesión de soporte de solo lectura sobre ese espacio (o una de sus áreas) con un motivo y por unas horas (hasta 24 y nunca más allá de la concesión). Sin concesión vigente responde sin_permiso. Deja un renglón en el libro del espacio; cada acción de la operadora mientras dure queda contada y a la vista de esa persona, que la puede revocar al instante. Nunca escribe ni ve secretos.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      espacio: id,
      area: id.optional().describe("Obligatoria si la concesión es de una sola área."),
      motivo: z.string().trim().min(1).max(200),
      horas: z.number().int().min(1).max(24).default(2),
    }),
    salida: z.object({ sesion: id, vence: z.string() }),
    ejemplo: (e) => ({ espacio: e.espacio, motivo: "ejemplo", horas: 1 }),
    async ejecutar({ tx }, e) {
      try {
        const sesion = (await tx.query("select app.open_support($1, $2, $3, $4) as id", [e.espacio, e.area ?? null, e.motivo, e.horas])).rows[0].id as string;
        return { sesion, vence: (await tx.query("select expires_at from support_sessions where id = $1", [sesion])).rows[0].expires_at.toISOString() };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  defineAction({
    id: "nucleo.cerrar_soporte",
    descripcion: "Cierra una sesión de soporte al instante: la operadora que la abrió o quien administra ese espacio. El acceso se va en la misma petición.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ sesion: id }),
    salida: z.object({ cerrada: z.boolean().describe("false si no existe, ya estaba cerrada o no te toca.") }),
    ejemplo: (e) => ({ sesion: e.invitacion }),
    async ejecutar({ tx }, e) {
      try {
        return { cerrada: (await tx.query("select app.close_support($1) as ok", [e.sesion])).rows[0].ok as boolean };
      } catch (error) {
        return traducir(error);
      }
    },
  }),

  defineAction({
    id: "nucleo.listar_soporte",
    descripcion: "El acceso de soporte que te toca. «concesiones»: las que tú diste (con su vigencia) y, si eres operadora, las vigentes que te dieron. «sesiones»: si eres operadora, las que abriste; si administras un espacio, las que alguien abrió en él, con el motivo, cuándo, quién las cerró y qué acciones hizo la operadora mientras estuvieron abiertas.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({ concesiones: z.array(concesionDeSoporte), sesiones: z.array(sesionDeSoporte) }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query("select * from app.support_overview()");
      const por = new Map<string, { accion: string; veces: number }[]>();
      if (rows.length) {
        const cuentas = (await tx.query("select session_id, action, sum(n)::int as veces from support_reads where session_id = any($1::uuid[]) group by 1, 2 order by 3 desc, 2", [rows.map((r) => r.id)])).rows;
        for (const c of cuentas) por.set(c.session_id, [...(por.get(c.session_id) ?? []), { accion: c.action, veces: c.veces }]);
      }
      const ahora = new Date();
      const concesiones = (await tx.query("select * from app.support_grants_overview()")).rows;
      return {
        concesiones: concesiones.map((g) => ({
          concesion: g.id,
          concedida_por: g.granted_by,
          espacio: g.workspace,
          espacio_id: g.workspace_id,
          area: g.area,
          area_id: g.area_id,
          nota: g.note,
          concedida: g.granted_at.toISOString(),
          vence: g.expires_at.toISOString(),
          revocada: iso(g.revoked_at),
          vigente: g.revoked_at === null && g.expires_at > ahora,
        })),
        sesiones: rows.map((r) => ({
          sesion: r.id,
          espacio: r.workspace,
          espacio_id: r.workspace_id,
          area: r.area,
          area_id: r.area_id,
          operador: r.operator,
          motivo: r.reason,
          abierta: r.opened_at.toISOString(),
          vence: r.expires_at.toISOString(),
          cerrada: iso(r.closed_at),
          cerrada_por: r.closed_by,
          vigente: r.closed_at === null && r.expires_at > ahora,
          lecturas: Number(r.reads),
          acciones: por.get(r.id) ?? [],
        })),
      };
    },
  }),
];

