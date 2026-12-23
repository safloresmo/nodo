import { DomainError } from "@nodo/core";
import { newKeyToken } from "@nodo/db";
import { type ActionContext, type ActionDef, type Solicitud, aprobarSolicitud, defineAction, solicitudesPendientes } from "@nodo/plugin-sdk";
import { z } from "zod";
import { NIVEL, NIVEL_BASE, id, nivel } from "./comun.ts";

// Llaves de acceso para agentes. Solo las maneja la persona desde la web: un agente no ve estas
// acciones. La llave nunca da más que la persona (las políticas de 0005 lo imponen).

const cifra = (centavos: number): string => (centavos / 100).toLocaleString("es-MX", { minimumFractionDigits: 2 });

/** Qué cambió entre la solicitud anterior y esta, en palabras: el saldo de cada cuenta por su nombre; de lo demás, solo qué cambió. */
async function cambiosDe(tx: ActionContext["tx"], { antes, que, monto, estado }: Solicitud): Promise<string[]> {
  if (!antes) return [];
  const cambios: string[] = [];
  if (antes.amount !== monto) cambios.push(`el monto era ${cifra(antes.amount)} y ahora es ${cifra(monto)}`);
  else if (antes.summary !== que) cambios.push(`antes decía «${antes.summary}»`);
  const [a, b] = [(antes.state ?? {}) as Record<string, unknown>, (estado ?? {}) as Record<string, unknown>];
  const claves = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  const { rows } = await tx.query("select id, data->>'nombre' as nombre from records where id::text = any($1)", [claves]);
  const nombre = new Map<string, string>(rows.map((r) => [r.id, r.nombre]));
  for (const k of claves) {
    const [x, y, de] = [a[k], b[k], `«${nombre.get(k) ?? k}»`];
    cambios.push(typeof x === "number" && typeof y === "number" ? `el saldo de ${de} era ${cifra(x)} y ahora es ${cifra(y)}` : `cambiaron los datos de ${de}`);
  }
  return cambios;
}

const topesEntrada = z.array(z.strictObject({ area: id, nivel })).min(1, "indica al menos un área").max(100);

/** Las áreas existen, se ven y la persona tiene en cada una al menos el nivel que pide: una llave nunca da más. */
export async function validarTopes(tx: ActionContext["tx"], topes: { area: string; nivel: keyof typeof NIVEL_BASE }[]): Promise<Map<string, string>> {
  if (new Set(topes.map((a) => a.area)).size !== topes.length) throw new DomainError("invalido", "hay un área repetida");
  const { rows: areas } = await tx.query("select id, workspace_id from areas where id = any($1::uuid[]) and not archived", [topes.map((a) => a.area)]);
  if (areas.length !== topes.length) throw new DomainError("no_existe", "alguna de las áreas no existe o no la puedes ver");
  for (const a of topes) {
    const { rows } = await tx.query("select app.can($1, $2::access_level) as ok", [a.area, NIVEL_BASE[a.nivel]]);
    if (!rows[0].ok) throw new DomainError("sin_permiso", `no puedes dar a una llave más permiso del que tienes: en esa área no tienes «${a.nivel}»`);
  }
  return new Map<string, string>(areas.map((a) => [a.id, a.workspace_id]));
}

export async function guardarTopes(tx: ActionContext["tx"], llave: string, topes: { area: string; nivel: keyof typeof NIVEL_BASE }[], espacios: Map<string, string>): Promise<void> {
  for (const a of topes) {
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [llave, a.area, espacios.get(a.area), NIVEL_BASE[a.nivel]]);
  }
}

const espaciosEntrada = z.array(id).max(20).optional().describe("Espacios donde esta llave puede crear áreas (apagado por omisión). Solo los que administras; el agente crea el área a tu nombre y nunca puede más que tú.");

/** Da a la llave el permiso de crear áreas en esos espacios: solo quien los administra, con su renglón en el libro. */
async function darCrearAreas(tx: ActionContext["tx"], llave: string, nombre: string, espacios: string[] | undefined): Promise<string[]> {
  const unicos = [...new Set(espacios ?? [])];
  for (const espacio of unicos) {
    const { rows } = await tx.query("select app.is_member($1) as miembro, app.is_admin($1) as admin", [espacio]);
    if (!rows[0].miembro) throw new DomainError("no_existe", "alguno de los espacios no existe o no lo puedes ver");
    if (!rows[0].admin) throw new DomainError("sin_permiso", "solo quien administra un espacio puede dejar que una llave cree áreas en él");
    await tx.query("insert into key_space_grants (key_id, workspace_id) values ($1, $2)", [llave, espacio]);
    await tx.query(
      "insert into ledger (workspace_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, app.user_id(), 'grant', 'key_space', $2, $3, $4)",
      [espacio, llave, JSON.stringify({ permiso: "crear_areas", workspace_id: espacio }), `la llave «${nombre}» puede crear áreas en este espacio`],
    );
  }
  return unicos;
}

const areaDeLlave = z.object({ area: id, nombre: z.string().nullable().describe("null si ya no ves esa área."), espacio: z.string().nullable(), nivel });

export const llaves: ActionDef[] = [
  defineAction({
    id: "nucleo.crear_llave",
    descripcion: "Crea una llave de acceso para un agente, con un tope de nivel por área. Nunca puede dar más permiso del que tienes. Devuelve la llave una sola vez: no se puede volver a ver.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      nombre: z.string().trim().min(1, "falta el nombre").max(40),
      areas: topesEntrada,
      dias: z.number().int().min(1).max(3650).optional().describe("Días que vale. Sin él no caduca."),
      crear_areas: espaciosEntrada,
    }),
    salida: z.object({ llave: id, nombre: z.string(), token: z.string().describe("Se muestra una sola vez."), prefijo: z.string(), caduca: z.string().nullable(), areas: z.array(z.object({ area: id, nivel })), crear_areas: z.array(id) }),
    ejemplo: (e) => ({ nombre: "mandados", areas: [{ area: e.area, nivel: "datos" as const }], dias: 90 }),
    async ejecutar({ tx, userId }, e) {
      const espacios = await validarTopes(tx, e.areas);
      const llave = newKeyToken();
      let creada: { id: string; expires_at: Date | null };
      try {
        creada = (await tx.query(
          `insert into agent_keys (user_id, name, kind, token_hash, prefix, expires_at)
           values ($1, $2, 'llave', $3, $4, case when $5::int is null then null else now() + make_interval(days => $5::int) end) returning id, expires_at`,
          [userId, e.nombre, llave.hash, llave.prefix, e.dias ?? null],
        )).rows[0];
      } catch (error) {
        if ((error as { code?: string }).code === "23505") throw new DomainError("repetido", "ya tienes una llave vigente con ese nombre");
        throw error;
      }
      await guardarTopes(tx, creada.id, e.areas, espacios);
      const crear_areas = await darCrearAreas(tx, creada.id, e.nombre, e.crear_areas);
      return { llave: creada.id, nombre: e.nombre, token: llave.token, prefijo: llave.prefix, caduca: creada.expires_at?.toISOString() ?? null, areas: e.areas, crear_areas };
    },
  }),

  defineAction({
    id: "nucleo.listar_llaves",
    descripcion: "Tus llaves y conexiones de agentes, con sus áreas, su último uso y su estado. Nunca muestra la llave.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      llaves: z.array(z.object({
        llave: id,
        nombre: z.string(),
        tipo: z.enum(["llave", "oauth"]),
        prefijo: z.string().nullable(),
        estado: z.enum(["vigente", "caducada", "revocada"]),
        creada: z.string(),
        caduca: z.string().nullable(),
        ultimo_uso: z.string().nullable(),
        areas: z.array(areaDeLlave),
        crear_areas: z.array(z.object({ espacio: id, nombre: z.string().nullable() })).describe("Los espacios donde puede crear áreas; vacío si no tiene ese permiso."),
        conexiones: z.array(z.object({ conexion: id, nombre: z.string() })).describe("Las conexiones con servicios externos que esta llave puede usar."),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select k.id, k.name, k.kind, k.prefix, k.created_at, k.expires_at, k.last_used_at,
                case when k.revoked_at is not null then 'revocada' when k.expires_at <= now() then 'caducada' else 'vigente' end as status,
                coalesce(json_agg(json_build_object('area', g.area_id, 'nombre', a.name, 'espacio', w.name, 'level', g.level) order by w.name, a.name)
                         filter (where g.area_id is not null), '[]') as grants,
                coalesce((select json_agg(json_build_object('espacio', s.workspace_id, 'nombre', sw.name) order by sw.name)
                          from key_space_grants s left join workspaces sw on sw.id = s.workspace_id where s.key_id = k.id), '[]') as space_grants,
                coalesce((select json_agg(json_build_object('conexion', c.id, 'nombre', c.name) order by c.name)
                          from key_connections kc join connections c on c.id = kc.connection_id where kc.key_id = k.id), '[]') as conns
         from agent_keys k
         left join key_grants g on g.key_id = k.id
         left join areas a on a.id = g.area_id
         left join workspaces w on w.id = g.workspace_id
         where k.kind not in ('widget', 'conector', 'enlace', 'webhook') and k.deleted_at is null
         group by k.id order by k.id desc limit 200`,
      );
      return {
        llaves: rows.map((r) => ({
          llave: r.id,
          nombre: r.name,
          tipo: r.kind,
          prefijo: r.prefix,
          estado: r.status,
          creada: r.created_at.toISOString(),
          caduca: r.expires_at?.toISOString() ?? null,
          ultimo_uso: r.last_used_at?.toISOString() ?? null,
          areas: (r.grants as { area: string; nombre: string | null; espacio: string | null; level: keyof typeof NIVEL }[]).map((g) => ({ area: g.area, nombre: g.nombre, espacio: g.espacio, nivel: NIVEL[g.level] })),
          crear_areas: r.space_grants as { espacio: string; nombre: string | null }[],
          conexiones: r.conns as { conexion: string; nombre: string }[],
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.autorizar_agente",
    descripcion: "Registra la conexión OAuth de un cliente MCP con los topes que la persona eligió en la pantalla de consentimiento. Si ese cliente ya estaba conectado, la conexión anterior se revoca y esta la sustituye.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      cliente: z.string().trim().min(1).max(200).describe("El client_id del cliente OAuth."),
      nombre: z.string().trim().min(1, "falta el nombre").max(100).describe("Cómo se llama el cliente; se recorta a 40 caracteres."),
      areas: topesEntrada,
      crear_areas: espaciosEntrada,
    }),
    salida: z.object({ llave: id, nombre: z.string(), areas: z.array(z.object({ area: id, nivel })), crear_areas: z.array(id) }),
    ejemplo: (e) => ({ cliente: "cliente-de-ejemplo", nombre: "Un cliente MCP", areas: [{ area: e.area, nivel: "datos" as const }] }),
    async ejecutar({ tx, userId }, e) {
      const espacios = await validarTopes(tx, e.areas);
      await tx.query("update agent_keys set revoked_at = now() where user_id = $1 and client_id = $2 and revoked_at is null", [userId, e.cliente]);
      // el nombre es único entre las conexiones vigentes: si otro lo usa, se distingue con un número
      const base = e.nombre.slice(0, 40);
      const { rows: usados } = await tx.query("select lower(name) as n from agent_keys where revoked_at is null");
      const tomados = new Set(usados.map((r) => r.n as string));
      let nombre = base;
      for (let n = 2; tomados.has(nombre.toLowerCase()); n++) nombre = `${base.slice(0, 40 - String(n).length - 3)} (${n})`;
      const creada = (await tx.query("insert into agent_keys (user_id, name, kind, client_id) values ($1, $2, 'oauth', $3) returning id", [userId, nombre, e.cliente])).rows[0];
      await guardarTopes(tx, creada.id, e.areas, espacios);
      const crear_areas = await darCrearAreas(tx, creada.id, nombre, e.crear_areas);
      return { llave: creada.id, nombre, areas: e.areas, crear_areas };
    },
  }),

  defineAction({
    id: "nucleo.permitir_crear_areas_a_llave",
    descripcion: "Deja que una llave o conexión de agente cree áreas en un espacio que administras, a tu nombre (o se lo quita). Apagado por omisión. Quitarlo no borra las áreas que ya creó.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ llave: id, espacio: id, permitir: z.boolean() }),
    salida: z.object({ llave: id, espacio: id, permitido: z.boolean() }),
    ejemplo: (e) => ({ llave: e.invitacion, espacio: e.espacio, permitir: true }),
    async ejecutar({ tx }, e) {
      const { rows: k } = await tx.query("select name from agent_keys where id = $1 and kind in ('llave', 'oauth') and revoked_at is null", [e.llave]);
      if (!k[0]) throw new DomainError("no_existe", "esa llave no existe o ya está revocada");
      const { rows } = await tx.query("select app.is_member($1) as miembro, app.is_admin($1) as admin", [e.espacio]);
      if (!rows[0].miembro) throw new DomainError("no_existe", "ese espacio no existe o no lo puedes ver");
      if (!rows[0].admin) throw new DomainError("sin_permiso", "solo quien administra un espacio puede dejar que una llave cree áreas en él");
      if (e.permitir) await tx.query("insert into key_space_grants (key_id, workspace_id) values ($1, $2) on conflict do nothing", [e.llave, e.espacio]);
      else if ((await tx.query("delete from key_space_grants where key_id = $1 and workspace_id = $2", [e.llave, e.espacio])).rowCount !== 1) throw new DomainError("no_existe", "esa llave no tenía ese permiso");
      await tx.query(
        "insert into ledger (workspace_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, app.user_id(), $2, 'key_space', $3, $4, $5)",
        [e.espacio, e.permitir ? "grant" : "revoke", e.llave, JSON.stringify({ permiso: "crear_areas", workspace_id: e.espacio, permitido: e.permitir }), `${e.permitir ? "se da" : "se quita"} a la llave «${k[0].name}» el permiso de crear áreas en este espacio`],
      );
      return { llave: e.llave, espacio: e.espacio, permitido: e.permitir };
    },
  }),

  defineAction({
    id: "nucleo.revocar_llave",
    descripcion: "Revoca una llave o una conexión de agente: deja de servir en su siguiente petición, para siempre. Lo que ya hizo queda en el libro.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ llave: id }),
    salida: z.object({ llave: id }),
    ejemplo: (e) => ({ llave: e.invitacion }),
    async ejecutar({ tx }, e) {
      const { rowCount } = await tx.query("update agent_keys set revoked_at = now() where id = $1 and revoked_at is null", [e.llave]);
      if (rowCount !== 1) throw new DomainError("no_existe", "esa llave no existe o ya estaba revocada");
      return { llave: e.llave };
    },
  }),

  defineAction({
    id: "nucleo.pendientes_de_aprobacion",
    descripcion: "Las operaciones grandes (dinero, escrituras en servicios externos) que un agente tuyo pidió y esperan tu aprobación. Duran 3 días.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({ pendientes: z.array(z.object({ solicitud: z.string(), accion: z.string(), descripcion: z.string(), entrada: z.record(z.string(), z.unknown()).describe("La entrada completa de la llamada que se aprueba (los textos o listas muy largos van recortados); lo que apruebas es esa llamada exacta."), monto: z.number().int().describe("Centavos; 0 si no es dinero."), cambios: z.array(z.string()).describe("Lo que cambió desde que el agente la pidió antes, en palabras; vacío si nada."), llave: z.string().nullable().describe("El nombre de la llave o conexión del agente."), vence: z.string() })) }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const lista = await solicitudesPendientes(tx);
      const { rows } = lista.length ? await tx.query("select id, name from agent_keys where id = any($1::uuid[])", [lista.map((l) => l.llave)]) : { rows: [] };
      const nombre = new Map<string, string>(rows.map((r) => [r.id, r.name]));
      const pendientes = [];
      for (const l of lista) pendientes.push({ solicitud: l.solicitud, accion: l.accion, descripcion: l.que, entrada: l.entrada, monto: l.monto, cambios: await cambiosDe(tx, l), llave: nombre.get(l.llave) ?? null, vence: l.vence.toISOString() });
      return { pendientes };
    },
  }),

  defineAction({
    id: "nucleo.aprobar_operacion",
    descripcion: "Apruebas (o rechazas) una operación grande que pidió un agente tuyo. Solo tú puedes: el agente no tiene esta acción, y lo que aprobaste vale una sola vez, para esa llamada exacta.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ solicitud: id, aprobar: z.boolean() }),
    salida: z.object({ solicitud: z.string(), aprobada: z.boolean() }),
    ejemplo: (e) => ({ solicitud: e.registro, aprobar: true }),
    async ejecutar({ tx }, e) {
      if (!(await aprobarSolicitud(tx, e.solicitud, e.aprobar))) throw new DomainError("no_existe", "esa solicitud ya no existe, venció o cambió: revisa la lista o que el agente la vuelva a pedir");
      return { solicitud: e.solicitud, aprobada: e.aprobar };
    },
  }),
];
