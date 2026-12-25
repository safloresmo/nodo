import { randomUUID } from "node:crypto";
import { DomainError, type Schema } from "@nodo/core";
import { type Applied, type Tx, applyChange, undo, undoBatch } from "@nodo/db";
import { type ActionContext, type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { NIVEL, coleccionRef, id, motivo, nivel } from "./comun.ts";
import { deshacerDefinicion } from "./deshacer-definicion.ts";

// Leer y escribir registros, y las dos acciones de cuenta.

const unidad = z.enum(["pesos", "centavos"]).optional().describe("Unidad de los campos de dinero que mandas. Obligatoria si mandas alguno.");
const campos = z.record(z.string(), z.unknown());

const registro = z.object({
  registro: id,
  version: z.number().int(),
  archivado: z.boolean(),
  datos: campos,
  renglon: id.nullable().describe("Renglón del libro que dejó este cambio; null si no se escribió nada."),
  repetido: z.boolean().describe("true si el alta ya existía por su huella."),
});

const salida = (hecho: Applied): z.input<typeof registro> => ({
  registro: hecho.recordId,
  version: hecho.record.version,
  archivado: hecho.record.archived,
  datos: hecho.record.data,
  renglon: hecho.ledgerId,
  repetido: hecho.repeated,
});

const areaDeColeccion = async ({ tx }: ActionContext, entrada: { coleccion: string }): Promise<string | null> =>
  (await tx.query("select area_id from collections where id = $1", [entrada.coleccion])).rows[0]?.area_id ?? null;


/** Las áreas que se ven, con el nivel efectivo (el de la persona recortado por la llave, si la hay). */
async function areasVisibles(tx: Tx) {
  const { rows } = await tx.query(`
    select a.id, a.name, a.module, a.version,
           case when app.can(a.id, 'define') then 'define' when app.can(a.id, 'write') then 'write' else 'read' end as level,
           case when w.kind = 'personal' and w.owner_id <> app.user_id() then 'Personal de ' || o.name else w.name end as workspace, w.id as workspace_id,
           w.kind = 'personal' and w.owner_id = app.user_id() as own_personal, app.is_admin(w.id) as admin, app.area_shared(a.id) as shared,
           coalesce(json_agg(json_build_object('coleccion', c.id, 'clave', c.key, 'nombre', c.name, 'a_mano', not c.module_writes_only) order by c.key)
                    filter (where c.id is not null), '[]') as collections
    from areas a
    join workspaces w on w.id = a.workspace_id
    left join profiles o on o.user_id = w.owner_id
    left join collections c on c.area_id = a.id and not c.archived
    where not a.archived
    group by a.id, w.id, o.name
    order by w.name, a.position, a.name`);
  return rows.map((r) => ({ area: r.id as string, nombre: r.name as string, modulo: r.module as string, version: r.version as number, nivel: NIVEL[r.level as keyof typeof NIVEL], espacio: r.workspace as string, espacio_id: r.workspace_id as string, personal: r.own_personal as boolean, administras: r.admin as boolean, compartida: r.shared as boolean, colecciones: r.collections as { coleccion: string; clave: string; nombre: string; a_mano: boolean }[] }));
}

/** Sin orden propio: primero las del espacio personal, luego las de módulo (por su importancia) antes que las libres, y por fecha de alta. */
const PRIORIDAD = ["finanzas", "casa", "trabajo", "salud", "auto", "estudio", "proyectos", "viajes", "deseados"];
const rango = (modulo: string) => (PRIORIDAD.includes(modulo) ? PRIORIDAD.indexOf(modulo) : modulo === "libre" ? PRIORIDAD.length + 1 : PRIORIDAD.length);
type AreaVista = Awaited<ReturnType<typeof areasVisibles>>[number];
const porOmision = (a: AreaVista, b: AreaVista) => Number(b.personal) - Number(a.personal) || rango(a.modulo) - rango(b.modulo) || a.area.localeCompare(b.area);

/** El orden de la persona; lo que no mueve (áreas nuevas o recién compartidas) va al final, en el orden por omisión. */
export async function enOrden(tx: Tx): Promise<AreaVista[]> {
  const guardado: string[] = (await tx.query("select area_ids from area_order")).rows[0]?.area_ids ?? [];
  const lugar = new Map(guardado.map((x, i) => [x, i]));
  return (await areasVisibles(tx)).sort((a, b) => (lugar.get(a.area) ?? Infinity) - (lugar.get(b.area) ?? Infinity) || porOmision(a, b));
}

export const registros: ActionDef[] = [
  defineAction({
    id: "nucleo.quien_soy",
    descripcion: "Quién eres en Nodo. Con una llave, también cuál es y qué puede en cada área.",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({
      usuario: id,
      nombre_de_usuario: z.string(),
      nombre: z.string(),
      zona_horaria: z.string(),
      operador: z.boolean().describe("true si administras esta instancia."),
      invitaciones_pendientes: z.number().int().describe("Invitaciones de otras cuentas que aún no contestas; la web las avisa sin pedir la lista en cada pantalla."),
      llave: z.object({ nombre: z.string(), tipo: z.enum(["llave", "oauth"]), caduca: z.string().nullable() }).nullable().describe("La llave con la que entraste; null si eres tú."),
      areas: z.array(z.object({ area: id, nombre: z.string(), espacio: z.string(), nivel })).optional().describe("Solo con llave: sus áreas y el nivel efectivo en cada una."),
      crear_areas: z.array(z.object({ espacio: id, nombre: z.string().nullable() })).optional().describe("Solo con llave: los espacios donde puede crear áreas con «armar_area»; vacío si su persona no le dio ese permiso."),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, keyId }) {
      const { rows } = await tx.query("select user_id, username, name, timezone, app.is_operator() as operator, (select count(*)::int from app.my_invitations()) as pending from profiles where user_id = app.user_id()");
      const llave = keyId ? (await tx.query("select name, kind, expires_at from app.key_info()")).rows[0] : null;
      return {
        usuario: rows[0].user_id,
        nombre_de_usuario: rows[0].username,
        nombre: rows[0].name,
        zona_horaria: rows[0].timezone,
        operador: rows[0].operator,
        invitaciones_pendientes: rows[0].pending,
        llave: llave ? { nombre: llave.name, tipo: llave.kind, caduca: llave.expires_at?.toISOString() ?? null } : null,
        ...(keyId ? { areas: (await areasVisibles(tx)).map((a) => ({ area: a.area, nombre: a.nombre, espacio: a.espacio, nivel: a.nivel })) } : {}),
        ...(keyId ? { crear_areas: (await tx.query("select s.workspace_id as espacio, w.name as nombre from app.key_space_permissions() s left join workspaces w on w.id = s.workspace_id order by w.name")).rows as { espacio: string; nombre: string | null }[] } : {}),
      };
    },
  }),

  defineAction({
    id: "nucleo.listar_areas",
    descripcion: "Las áreas que puedes ver, con su espacio y sus colecciones, en el orden de la persona (si nunca las ordenó: las de módulo antes que las libres, por importancia y fecha de alta).",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({
      areas: z.array(z.object({ area: id, nombre: z.string(), modulo: z.string(), version: z.number().int(), nivel: z.enum(["leer", "datos", "definicion"]).describe("Lo más que puedes hacer en esta área."), espacio: z.string().describe("Nombre del espacio."), espacio_id: id, personal: z.boolean().describe("true si es tu espacio personal."), administras: z.boolean().describe("true si administras el espacio del área: puedes compartirla y moverla."), compartida: z.boolean().describe("true si más de una persona tiene acceso."), colecciones: z.array(z.object({ coleccion: id, clave: z.string(), nombre: z.string(), a_mano: z.boolean().describe("false si solo la escribe el módulo (cálculos, números, partes): una persona no las llena a mano.") })) })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      return { areas: await enOrden(tx) };
    },
  }),

  defineAction({
    id: "nucleo.ordenar_areas",
    descripcion: "Guarda el orden en que ves tus áreas, en todos tus dispositivos. Manda los ids en el orden que quieres; los que no ves se ignoran y las que no menciones quedan al final. Repetirlo con la misma lista no cambia nada. Con una llave, solo si la persona le dio el permiso de crear áreas en algún espacio.",
    permiso: "leer",
    entrada: z.strictObject({ areas: z.array(id).max(500) }),
    salida: z.object({ areas: z.array(id).describe("El orden que quedó guardado.") }),
    ejemplo: (e) => ({ areas: [e.area] }),
    async ejecutar({ tx, userId }, e) {
      const visibles = new Set((await areasVisibles(tx)).map((a) => a.area));
      const lista = [...new Set(e.areas)].filter((x) => visibles.has(x));
      await tx.query(
        `insert into area_order as o (user_id, area_ids) values ($1, $2::uuid[])
         on conflict (user_id) do update set area_ids = $2::uuid[], updated_at = now() where o.area_ids is distinct from $2::uuid[]`,
        [userId, lista],
      );
      return { areas: lista };
    },
  }),

  defineAction({
    id: "nucleo.leer_registros",
    descripcion: "Registros de una colección, del más nuevo al más viejo, de 100 en 100. El dinero de «datos» va en centavos. Con «campos», solo esas claves; «huella» pide también la huella del registro, y una clave que la colección no tiene se avisa en «aviso» en vez de omitirse en silencio.",
    permiso: "leer",
    entrada: z.strictObject({
      coleccion: coleccionRef,
      limite: z.number().int().min(1).max(100).default(100),
      archivados: z.boolean().default(false).describe("Incluir también los archivados."),
      siguiente: id.optional().describe("El valor de «siguiente» de la página anterior."),
      campos: z.array(z.string()).optional().describe("Traer solo estas claves de cada registro: cuesta menos. «huella» no es un campo del esquema: pídela aquí para recibirla junto al registro."),
    }),
    salida: z.object({
      aviso: z.string().optional().describe("Las claves de «campos» que esta colección no tiene, con las que sí tiene."),
      registros: z.array(z.object({
        registro: id,
        version: z.number().int(),
        archivado: z.boolean(),
        huella: z.string().nullable().optional().describe("Solo si pediste «huella» en «campos»."),
        datos: campos,
        creado: z.string(),
        creado_por: z.string().nullable().describe("Quién lo creó; null si ya no lo ves."),
        cambiado_por: z.string().nullable().describe("Quién hizo el último cambio, si lo hubo."),
      })),
      siguiente: id.nullable(),
    }),
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, limite: 10 }),
    async ejecutar({ tx }, entrada) {
      // los ids son UUID versión 7: ordenar por id es ordenar por fecha de alta
      const pedidos = entrada.campos;
      const esquema: Schema = (await tx.query("select schema from collections where id = $1", [entrada.coleccion])).rows[0].schema;
      const desconocidos = pedidos?.filter((k) => k !== "huella" && !(k in esquema.campos)) ?? [];
      const { rows } = await tx.query(
        `select r.id, r.data, r.version, r.archived, r.created_at, r.fingerprint, pc.name as created_by_name, pl.name as changed_by_name
         from records r
         left join profiles pc on pc.user_id = r.created_by
         left join lateral (select l.actor_user_id, l.action, l.undoes from ledger l where l.target_id = r.id order by l.id desc limit 1) ult on true
         left join profiles pl on pl.user_id = ult.actor_user_id and (ult.action <> 'create' or ult.undoes is not null)
         where r.collection_id = $1 and ($2 or not r.archived) and ($3::uuid is null or r.id < $3)
         order by r.id desc limit $4`,
        [entrada.coleccion, entrada.archivados, entrada.siguiente ?? null, entrada.limite + 1],
      );
      const pagina = rows.slice(0, entrada.limite);
      return {
        ...(desconocidos.length ? { aviso: `esta colección no tiene ${desconocidos.map((k) => `«${k}»`).join(", ")}; sus campos son: ${(esquema.orden ?? Object.keys(esquema.campos)).join(", ")}` } : {}),
        registros: pagina.map((r) => ({ registro: r.id, version: r.version, archivado: r.archived, ...(pedidos?.includes("huella") ? { huella: r.fingerprint } : {}), datos: pedidos ? Object.fromEntries(Object.entries(r.data).filter(([k]) => pedidos.includes(k))) : r.data, creado: r.created_at.toISOString(), creado_por: r.created_by_name, cambiado_por: r.changed_by_name })),
        siguiente: rows.length > entrada.limite ? pagina.at(-1).id : null,
      };
    },
  }),

  defineAction({
    id: "nucleo.crear_registro",
    descripcion: "Crea un registro. Con «huella», repetir la llamada no lo duplica.",
    permiso: "datos",
    entrada: z.strictObject({
      coleccion: coleccionRef,
      datos: campos,
      motivo,
      unidad,
      huella: z.string().min(1).max(200).optional(),
      lote: id.optional().describe("Agrupa las altas de una carga para poder deshacerla entera."),
    }),
    salida: registro,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, datos: { concepto: "Ejemplo", monto: "10.00" }, motivo: "ejemplo", unidad: "pesos" as const }),
    async ejecutar({ tx }, e) {
      return salida(await applyChange(tx, { collectionId: e.coleccion, change: { kind: "create", data: e.datos }, reason: e.motivo, unit: e.unidad, fingerprint: e.huella, batch: e.lote }));
    },
  }),

  defineAction({
    id: "nucleo.crear_registros",
    descripcion: "Crea varios registros de una colección en una sola llamada, hasta 500. Todo o nada, y todos comparten un «lote» con el que se pueden deshacer de golpe.",
    permiso: "datos",
    porMinuto: 20,
    entrada: z.strictObject({
      coleccion: coleccionRef,
      registros: z.array(z.strictObject({ datos: campos, huella: z.string().min(1).max(200).optional() })).min(1).max(500),
      motivo,
      unidad,
      lote: id.optional().describe("Sin él, se genera uno y se devuelve."),
    }),
    salida: z.object({ lote: id, registros: z.array(registro) }),
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, registros: [{ datos: { concepto: "Ejemplo", monto: "10.00" } }, { datos: { concepto: "Otro", monto: "5.00" } }], motivo: "ejemplo", unidad: "pesos" as const }),
    async ejecutar({ tx }, e) {
      const lote = e.lote ?? randomUUID();
      const hechos: z.input<typeof registro>[] = [];
      for (const r of e.registros) {
        hechos.push(salida(await applyChange(tx, { collectionId: e.coleccion, change: { kind: "create", data: r.datos }, reason: e.motivo, unit: e.unidad, fingerprint: r.huella, batch: lote })));
      }
      return { lote, registros: hechos };
    },
  }),

  defineAction({
    id: "nucleo.cambiar_registro",
    descripcion: "Cambia solo los campos que mandas. Exige la versión que leíste.",
    permiso: "datos",
    dinero: true,
    entrada: z.strictObject({ coleccion: coleccionRef, registro: id, campos, version: z.number().int(), motivo, unidad }),
    salida: registro,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, registro: e.registro, campos: { concepto: "Ejemplo corregido" }, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return salida(await applyChange(tx, { collectionId: e.coleccion, recordId: e.registro, change: { kind: "update", patch: e.campos, version: e.version }, reason: e.motivo, unit: e.unidad }));
    },
  }),

  defineAction({
    id: "nucleo.anotar_propios",
    descripcion: "Anota solo los campos PROPIOS de la persona (los que añadió con «campo_propio», de clave «x_…») en un registro de la colección de un módulo, también de las que solo escribe el módulo (plantas, cosas…). Un campo del módulo se rechaza: esos se cambian con las acciones del módulo. Un valor null borra lo anotado. Exige la versión que leíste.",
    permiso: "datos",
    entrada: z.strictObject({ coleccion: coleccionRef, registro: id, version: z.number().int(), datos: campos.describe("Clave del campo propio y su valor."), motivo }),
    salida: registro,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, registro: e.registro, version: e.version, datos: { x_color: "Verde" }, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const fila = (await tx.query("select schema, owner_module from collections where id = $1", [e.coleccion])).rows[0];
      const propios = Object.entries((fila.schema as Schema).campos).filter(([, d]) => d.propio && !d.oculto).map(([k]) => k);
      const claves = Object.keys(e.datos);
      if (!fila.owner_module) throw new DomainError("invalido", "esta colección no es de un módulo: usa «cambiar_registro»");
      if (!claves.length) throw new DomainError("invalido", "no mandaste nada que anotar");
      const ajenas = claves.filter((k) => !propios.includes(k));
      if (ajenas.length) throw new DomainError("invalido", `«${ajenas.join("», «")}» no ${ajenas.length === 1 ? "es un campo propio" : "son campos propios"} de esta colección: ${propios.length ? `los tuyos son «${propios.join("», «")}»` : "todavía no tiene campos propios («campo_propio» los añade)"}`);
      // el módulo dueño deja pasar la escritura porque solo toca campos propios, ya comprobados arriba
      await tx.query("select set_config('nodo.module', $1, true)", [fila.owner_module]);
      // si falla, la transacción entera se deshace y el ajuste local se va con ella
      const r = salida(await applyChange(tx, { collectionId: e.coleccion, recordId: e.registro, change: { kind: "update", patch: e.datos, version: e.version }, reason: e.motivo }));
      await tx.query("select set_config('nodo.module', 'nucleo', true)");
      return r;
    },
  }),

  defineAction({
    id: "nucleo.archivar_registro",
    descripcion: "Archiva un registro. Nada se borra: se puede restaurar.",
    permiso: "datos",
    dinero: true,
    entrada: z.strictObject({ coleccion: coleccionRef, registro: id, version: z.number().int(), motivo }),
    salida: registro,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, registro: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return salida(await applyChange(tx, { collectionId: e.coleccion, recordId: e.registro, change: { kind: "archive", version: e.version }, reason: e.motivo }));
    },
  }),

  defineAction({
    id: "nucleo.restaurar_registro",
    descripcion: "Devuelve un registro archivado.",
    permiso: "datos",
    entrada: z.strictObject({ coleccion: coleccionRef, registro: id, version: z.number().int(), motivo }),
    salida: registro,
    area: areaDeColeccion,
    ejemplo: (e) => ({ coleccion: e.coleccion, registro: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return salida(await applyChange(tx, { collectionId: e.coleccion, recordId: e.registro, change: { kind: "restore", version: e.version }, reason: e.motivo }));
    },
  }),

  defineAction({
    id: "nucleo.deshacer",
    descripcion: "Deshace un renglón del libro. Solo procede si el registro sigue como lo dejó ese renglón. También deshace cambios de definición (crear o cambiar una colección o un tablero, archivar, restaurar): ahí exige permiso de «definicion», vuelve a lo de antes y un campo añadido después se oculta en vez de borrarse; «registro» es el id de la colección o el tablero y «tipo» dice cuál.",
    permiso: "datos",
    entrada: z.strictObject({ renglon: id, motivo }),
    salida: registro.extend({ tipo: z.enum(["coleccion", "tablero", "area"]).optional().describe("Solo si lo deshecho es una definición.") }),
    area: async ({ tx }, e) => (await tx.query("select area_id from ledger where id = $1", [e.renglon])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ renglon: e.renglon, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const objetivo = (await tx.query("select target_type from ledger where id = $1", [e.renglon])).rows[0]?.target_type;
      if (objetivo && objetivo !== "record") return deshacerDefinicion(tx, e.renglon, e.motivo);
      return salida(await undo(tx, e.renglon, e.motivo));
    },
  }),

  defineAction({
    id: "nucleo.deshacer_carga",
    descripcion: "Archiva todas las altas de un lote. Todo o nada.",
    permiso: "datos",
    entrada: z.strictObject({ lote: id, motivo }),
    salida: z.object({ deshechos: z.number().int() }),
    area: async ({ tx }, e) => (await tx.query("select area_id from ledger where batch = $1 limit 1", [e.lote])).rows[0]?.area_id ?? null,
    ejemplo: (e) => ({ lote: e.lote, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      return { deshechos: await undoBatch(tx, e.lote, e.motivo) };
    },
  }),
];
