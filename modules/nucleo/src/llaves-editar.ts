import { DomainError } from "@nodo/core";
import { newKeyToken } from "@nodo/db";
import { type ActionContext, type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { NIVEL, NIVEL_BASE, id, nivel } from "./comun.ts";
import { guardarTopes, validarTopes } from "./llaves.ts";

// Editar, rotar y eliminar llaves y conexiones de agentes (migración 0028). Solo la persona, desde la web: un agente no
// ve estas acciones. Cada cambio queda en el libro de los espacios a los que la llave llega, y surte efecto en la
// siguiente petición de la llave porque las políticas leen key_grants en cada consulta.

type Tx = ActionContext["tx"];
type Base = (typeof NIVEL_BASE)[keyof typeof NIVEL_BASE];
const ORDEN: Base[] = ["read", "write", "define"];
const unica = (error: unknown): boolean => (error as { code?: string }).code === "23505";

interface Ficha {
  nombre: string;
  tipo: string;
  caduca: string | null;
  areas: { area: string; nombre: string | null; espacio: string; nivel: Base }[];
  espacios: string[];
  conexiones: { conexion: string; nombre: string }[];
}

/** Lo que la persona puede cambiar de una llave, sin el secreto; null si no es suya, no es de agente o ya no existe. */
async function ficha(tx: Tx, llave: string, vigente: boolean): Promise<Ficha | null> {
  const k = (await tx.query(
    `select name, kind, expires_at from agent_keys where id = $1 and kind in ('llave', 'oauth') and deleted_at is null and ($2::boolean is false or revoked_at is null)`,
    [llave, vigente],
  )).rows[0];
  if (!k) return null;
  const areas = (await tx.query("select g.area_id as area, a.name as nombre, g.workspace_id as espacio, g.level from key_grants g left join areas a on a.id = g.area_id where g.key_id = $1 order by g.area_id", [llave])).rows;
  const espacios = (await tx.query("select workspace_id from key_space_grants where key_id = $1 order by workspace_id", [llave])).rows;
  const conexiones = (await tx.query("select c.id as conexion, c.name as nombre from key_connections kc join connections c on c.id = kc.connection_id where kc.key_id = $1 order by c.name", [llave])).rows;
  return {
    nombre: k.name,
    tipo: k.kind,
    caduca: k.expires_at?.toISOString() ?? null,
    areas: areas.map((a) => ({ area: a.area, nombre: a.nombre, espacio: a.espacio, nivel: a.level })),
    espacios: espacios.map((s) => s.workspace_id),
    conexiones,
  };
}

const vista = (f: Ficha, espacio: string) => ({
  nombre: f.nombre,
  tipo: f.tipo,
  caduca: f.caduca,
  areas: f.areas.filter((a) => a.espacio === espacio).map((a) => ({ area: a.area, nombre: a.nombre, nivel: NIVEL[a.nivel] })),
  crear_areas: f.espacios.includes(espacio),
  conexiones: f.conexiones.map((c) => c.nombre),
});

/** Un renglón por espacio al que la llave llegaba o llega, con lo que ve ese espacio y nada de otros. */
async function anotar(tx: Tx, llave: string, accion: string, antes: Ficha, despues: Ficha | null, razon: string): Promise<void> {
  const espacios = new Set([...antes.areas.map((a) => a.espacio), ...antes.espacios, ...(despues?.areas.map((a) => a.espacio) ?? []), ...(despues?.espacios ?? [])]);
  for (const espacio of espacios) {
    // un permiso de crear áreas puede quedar en un espacio que la persona ya dejó: ahí no hay libro que ver
    if (!(await tx.query("select app.is_member($1) as miembro", [espacio])).rows[0].miembro) continue;
    await tx.query(
      "insert into ledger (workspace_id, actor_user_id, action, target_type, target_id, before, after, reason) values ($1, app.user_id(), $2, 'key', $3, $4, $5, $6)",
      [espacio, accion, llave, JSON.stringify(vista(antes, espacio)), despues ? JSON.stringify(vista(despues, espacio)) : null, razon],
    );
  }
}

const nombreDeArea = (a: { area: string; nombre: string | null }): string => `«${a.nombre ?? "un área que ya no ves"}»`;

function describir(antes: Ficha, despues: Ficha): string[] {
  const cambios: string[] = [];
  if (antes.nombre !== despues.nombre) cambios.push(`nombre «${antes.nombre}» a «${despues.nombre}»`);
  const viejas = new Map(antes.areas.map((a) => [a.area, a]));
  const nuevas = new Map(despues.areas.map((a) => [a.area, a]));
  for (const a of despues.areas) {
    const antigua = viejas.get(a.area);
    if (!antigua) cambios.push(`da ${NIVEL[a.nivel]} en ${nombreDeArea(a)}`);
    else if (antigua.nivel !== a.nivel) cambios.push(`${nombreDeArea(a)} de ${NIVEL[antigua.nivel]} a ${NIVEL[a.nivel]}`);
  }
  for (const a of antes.areas) if (!nuevas.has(a.area)) cambios.push(`quita ${nombreDeArea(a)}`);
  if (antes.espacios.length !== despues.espacios.length || antes.espacios.some((s) => !despues.espacios.includes(s))) cambios.push("permiso de crear áreas");
  const conexionesAntes = antes.conexiones.map((c) => c.conexion);
  const conexionesAhora = despues.conexiones.map((c) => c.conexion);
  if (conexionesAntes.length !== conexionesAhora.length || conexionesAntes.some((c) => !conexionesAhora.includes(c))) cambios.push("conexiones que puede usar");
  if (antes.caduca !== despues.caduca) cambios.push(despues.caduca ? `caduca el ${despues.caduca.slice(0, 10)}` : "ya no caduca");
  return cambios;
}

export const llavesEditar: ActionDef[] = [
  defineAction({
    id: "nucleo.editar_llave",
    descripcion:
      "Cambia una llave o conexión de agente sin crear otra: nombre, áreas y nivel de cada una (añadir, quitar, subir o bajar; nunca más de lo que tienes), el permiso de crear áreas por espacio, qué conexiones a servicios puede usar y su caducidad. Las listas se mandan completas: lo que no aparece se quita. El secreto no cambia. Surte efecto en su siguiente petición y queda en el libro.",
    permiso: "datos",
    agentes: false,
    sesionReciente: 10,
    entrada: z.strictObject({
      llave: id,
      nombre: z.string().trim().min(1, "falta el nombre").max(40).optional(),
      areas: z.array(z.strictObject({ area: id, nivel })).min(1, "indica al menos un área").max(100).optional().describe("Todas las áreas que debe tener, con su nivel. Un área que ya tenía y no aparece se quita, con sus topes."),
      crear_areas: z.array(id).max(20).optional().describe("Todos los espacios donde puede crear áreas; solo los que administras."),
      conexiones: z.array(id).max(50).optional().describe("Todas las conexiones con servicios que puede usar."),
      dias: z.number().int().min(1).max(3650).nullable().optional().describe("Días que vale desde hoy; null le quita la caducidad."),
    }),
    salida: z.object({ llave: id, nombre: z.string(), cambios: z.array(z.string()) }),
    ejemplo: (e) => ({ llave: e.invitacion, nombre: "otro nombre" }),
    async ejecutar({ tx }, e) {
      const antes = await ficha(tx, e.llave, true);
      if (!antes) throw new DomainError("no_existe", "esa llave no existe, ya está revocada o eliminada");
      let hechos = 0;

      if (e.areas) {
        if (new Set(e.areas.map((a) => a.area)).size !== e.areas.length) throw new DomainError("invalido", "hay un área repetida");
        const actuales = new Map(antes.areas.map((a) => [a.area, a.nivel]));
        const quiero = new Map(e.areas.map((a) => [a.area, NIVEL_BASE[a.nivel]]));
        const nuevas = e.areas.filter((a) => !actuales.has(a.area));
        const cambian = e.areas.filter((a) => actuales.has(a.area) && actuales.get(a.area) !== NIVEL_BASE[a.nivel]);
        const suben = cambian.filter((a) => ORDEN.indexOf(NIVEL_BASE[a.nivel]) > ORDEN.indexOf(actuales.get(a.area)!));
        // solo lo que se da o se sube se compara con la persona; bajar o quitar nunca da más
        const espacios = nuevas.length + suben.length ? await validarTopes(tx, [...nuevas, ...suben]) : new Map<string, string>();
        for (const a of antes.areas) {
          if (quiero.has(a.area)) continue;
          if ((await tx.query("delete from key_grants where key_id = $1 and area_id = $2", [e.llave, a.area])).rowCount !== 1) throw new DomainError("no_existe", "no se pudo quitar un área");
          hechos++;
        }
        for (const a of cambian) {
          if ((await tx.query("update key_grants set level = $3 where key_id = $1 and area_id = $2", [e.llave, a.area, NIVEL_BASE[a.nivel]])).rowCount !== 1) throw new DomainError("sin_permiso", "no puedes dar a una llave más permiso del que tienes");
          hechos++;
        }
        await guardarTopes(tx, e.llave, nuevas, espacios);
        hechos += nuevas.length;
      }

      if (e.crear_areas) {
        const hoy = new Set(antes.espacios);
        const quiero = new Set(e.crear_areas);
        for (const espacio of quiero) {
          if (hoy.has(espacio)) continue;
          const { rows } = await tx.query("select app.is_member($1) as miembro, app.is_admin($1) as admin", [espacio]);
          if (!rows[0].miembro) throw new DomainError("no_existe", "alguno de los espacios no existe o no lo puedes ver");
          if (!rows[0].admin) throw new DomainError("sin_permiso", "solo quien administra un espacio puede dejar que una llave cree áreas en él");
          await tx.query("insert into key_space_grants (key_id, workspace_id) values ($1, $2)", [e.llave, espacio]);
          hechos++;
        }
        for (const espacio of hoy) {
          if (quiero.has(espacio)) continue;
          await tx.query("delete from key_space_grants where key_id = $1 and workspace_id = $2", [e.llave, espacio]);
          hechos++;
        }
      }

      if (e.conexiones) {
        const hoy = new Set(antes.conexiones.map((c) => c.conexion));
        const quiero = new Set(e.conexiones);
        for (const conexion of hoy) {
          if (quiero.has(conexion)) continue;
          await tx.query("delete from key_connections where key_id = $1 and connection_id = $2", [e.llave, conexion]);
          hechos++;
        }
        const nuevas = [...quiero].filter((c) => !hoy.has(c));
        if (nuevas.length && !(await tx.query("select 1 from key_grants where key_id = $1 and level >= 'write'", [e.llave])).rowCount) {
          throw new DomainError("invalido", "esa llave solo lee: dale permiso de «datos» en algún área antes de dejarla usar una conexión");
        }
        for (const conexion of nuevas) {
          const { rowCount } = await tx.query(
            "insert into key_connections (key_id, connection_id, user_id) select $1, c.id, c.user_id from connections c where c.id = $2 and c.status <> 'desconectada'",
            [e.llave, conexion],
          );
          if (rowCount !== 1) throw new DomainError("no_existe", "alguna de las conexiones no existe o está desconectada");
          hechos++;
        }
      }

      const nombre = e.nombre !== undefined && e.nombre !== antes.nombre ? e.nombre : null;
      const tocaCaducidad = e.dias !== undefined && !(e.dias === null && antes.caduca === null);
      if (nombre !== null || tocaCaducidad) {
        try {
          const { rows } = await tx.query(
            "select app.update_key($1, $2, $3, case when $4::int is null then null else now() + make_interval(days => $4::int) end) as ok",
            [e.llave, nombre, tocaCaducidad, e.dias ?? null],
          );
          if (!rows[0].ok) throw new DomainError("no_existe", "esa llave no existe o ya está revocada");
        } catch (error) {
          if (unica(error)) throw new DomainError("repetido", "ya tienes una llave vigente con ese nombre");
          throw error;
        }
        hechos++;
      }
      if (hechos === 0) throw new DomainError("invalido", "no hay nada que cambiar");

      const despues = (await ficha(tx, e.llave, true))!;
      const cambios = describir(antes, despues);
      await anotar(tx, e.llave, "update", antes, despues, `se cambia la llave «${antes.nombre}»: ${cambios.join("; ") || "sin cambios visibles"}`);
      return { llave: e.llave, nombre: despues.nombre, cambios };
    },
  }),

  defineAction({
    id: "nucleo.rotar_llave",
    descripcion: "Genera un secreto nuevo para una llave y deja de valer el anterior al instante. Conserva nombre, permisos e historial. El secreto nuevo se muestra una sola vez.",
    permiso: "datos",
    agentes: false,
    sesionReciente: 10,
    entrada: z.strictObject({ llave: id }),
    salida: z.object({ llave: id, nombre: z.string(), token: z.string().describe("Se muestra una sola vez."), prefijo: z.string() }),
    ejemplo: (e) => ({ llave: e.invitacion }),
    async ejecutar({ tx }, e) {
      const antes = await ficha(tx, e.llave, true);
      const nueva = newKeyToken();
      const ok = antes?.tipo === "llave" && (await tx.query("select app.rotate_key($1, $2, $3) as ok", [e.llave, nueva.hash, nueva.prefix])).rows[0].ok;
      if (!antes || !ok) throw new DomainError("no_existe", "esa llave no existe, ya está revocada o es una conexión que inició sesión (no tiene secreto que rotar)");
      await anotar(tx, e.llave, "rotate", antes, antes, `se rota el secreto de la llave «${antes.nombre}»`);
      return { llave: e.llave, nombre: antes.nombre, token: nueva.token, prefijo: nueva.prefix };
    },
  }),

  defineAction({
    id: "nucleo.eliminar_llave",
    descripcion:
      "Elimina del todo una llave o conexión de agente, revocada o no: borra su secreto, sus topes y sus permisos y la quita de la lista. Lo que hizo sigue en el libro con su nombre y se puede deshacer. No tiene vuelta atrás.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ llave: id }),
    salida: z.object({
      llave: id,
      nombre: z.string(),
      cliente_oauth: z.string().nullable().describe("El client_id si era una conexión OAuth: la API le borra sus tokens."),
      cliente_sin_conexiones: z.boolean().describe("true si a ese cliente no le queda ninguna conexión y su registro también se borra."),
    }),
    ejemplo: (e) => ({ llave: e.invitacion }),
    async ejecutar({ tx }, e) {
      const antes = await ficha(tx, e.llave, false);
      if (!antes) throw new DomainError("no_existe", "esa llave no existe o ya estaba eliminada");
      await anotar(tx, e.llave, "delete", antes, null, `se elimina la llave «${antes.nombre}»; lo que hizo sigue en el libro`);
      const { rows } = await tx.query("select * from app.delete_key($1)", [e.llave]);
      if (!rows[0]) throw new DomainError("no_existe", "esa llave no existe o ya estaba eliminada");
      return { llave: e.llave, nombre: antes.nombre, cliente_oauth: rows[0].out_client, cliente_sin_conexiones: rows[0].out_last_client };
    },
  }),
];
