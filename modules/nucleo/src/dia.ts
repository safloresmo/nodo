import { createHash, randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { leerHoy } from "./avisos.ts";

// «Tu día»: lo que la persona elige hacer hoy y cómo cierra el día. Es solo suyo (una llave no entra). El plan guarda lo que
// se eligió con su origen; lo que cada módulo ya sabe (si una tarea está hecha, qué toca) se lee de «nucleo.hoy» y no se copia.

const MAX_COSAS = 5;
const MAX_TEXTO = 200;
const MAX_LINEA = 280;
const MAX_DIAS_ADELANTE = 366;
const DESTINOS = ["manana", "otro_dia", "ya_no"] as const;
type Destino = (typeof DESTINOS)[number];

/** Lo que no se elige: un turno o una cita con hora es parte del día, un pago que llega no es una tarea y las rachas no se cuentan aquí. */
const NO_SE_ELIGE = new Set(["trabajo_turno", "trabajo_pago", "racha"]);
/** De mañana solo entra lo que el módulo ya entrega como suyo para ir adelantando: tareas, hitos y quehaceres. */
const PROXIMOS = new Set(["proyecto_tarea", "proyecto_hito", "casa_turno"]);

interface Cosa {
  id: string;
  texto: string;
  area?: string;
  area_nombre?: string;
  modulo?: string;
  clave?: string;
  ir?: string;
  hecho_at?: string;
  destino?: Destino;
  pasa_a?: string;
  viene_de?: string;
}

interface Plan {
  dia: string;
  cosas: Cosa[];
  linea: string | null;
  planeado: Date | null;
  cerrado: Date | null;
  version: number;
}

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "debe ser AAAA-MM-DD");
const sumar = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const idDeClave = (clave: string) => (clave.length <= 80 ? clave : createHash("sha1").update(clave).digest("hex"));

async function contexto(tx: Tx, ahora: Date | undefined) {
  const zona: string = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
  const reloj = ahora ?? new Date();
  return {
    zona,
    reloj,
    hoy: new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(reloj),
    hora: new Intl.DateTimeFormat("en-GB", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(reloj),
  };
}

function aPlan(r: any): Plan {
  return { dia: r.day, cosas: r.items, linea: r.note, planeado: r.planned_at, cerrado: r.closed_at, version: r.version };
}

const SELECCION = "select to_char(day, 'YYYY-MM-DD') as day, items, note, planned_at, closed_at, version from day_plans";

async function plan(tx: Tx, d: string, bloquear = false): Promise<Plan | null> {
  const { rows } = await tx.query(`${SELECCION} where user_id = app.user_id() and day = $1${bloquear ? " for update" : ""}`, [d]);
  return rows[0] ? aPlan(rows[0]) : null;
}

async function guardar(tx: Tx, userId: string, p: { dia: string; cosas: Cosa[]; linea?: string | null; planeado?: Date | null; cerrado?: Date | null }, antes: Plan | null, ahora: Date): Promise<number> {
  if (!antes) {
    await tx.query("insert into day_plans (user_id, day, items, note, planned_at, closed_at, updated_at) values ($1, $2, $3, $4, $5, $6, $7)", [userId, p.dia, JSON.stringify(p.cosas), p.linea ?? null, p.planeado ?? null, p.cerrado ?? null, ahora]);
    return 1;
  }
  await tx.query("update day_plans set items = $3, note = $4, planned_at = $5, closed_at = $6, version = version + 1, updated_at = $7 where user_id = $1 and day = $2", [userId, p.dia, JSON.stringify(p.cosas), p.linea === undefined ? antes.linea : p.linea, p.planeado === undefined ? antes.planeado : p.planeado, p.cerrado === undefined ? antes.cerrado : p.cerrado, ahora]);
  return antes.version + 1;
}

function sinConflicto(actual: Plan | null, version: number): void {
  const va = actual?.version ?? 0;
  if (va !== version) throw new DomainError("conflicto", `tu plan va en la versión ${va} y mandaste la ${version}: se cambió en otro dispositivo, vuelve a leerlo`, { version: va });
}

type Renglon = Awaited<ReturnType<typeof leerHoy>>["renglones"][number];

/** Qué se puede elegir de lo que dicen las áreas hoy: lo de hoy y lo atrasado, y de mañana lo que ya adelanta Proyectos o la casa. */
export function candidatas(renglones: Renglon[], hoy: string): Renglon[] {
  const manana = sumar(hoy, 1);
  const vistas = new Set<string>();
  return renglones.filter((r) => {
    if (r.urgencia === "info" || NO_SE_ELIGE.has(r.tipo) || r.hora || vistas.has(r.clave)) return false;
    if (!(r.fecha <= hoy || (r.fecha === manana && PROXIMOS.has(r.tipo)))) return false;
    vistas.add(r.clave);
    return true;
  });
}

/** Turnos y citas con hora de un día: son parte del día, no algo que elegir. */
export function fijosDe(renglones: Renglon[], d: string) {
  return renglones
    .filter((r) => r.fecha === d && (r.tipo === "trabajo_turno" || r.hora))
    .map((r) => ({ hora: r.hora ?? "", texto: r.texto, area: r.nombre, ir: r.ir, turno: r.tipo === "trabajo_turno" }))
    .sort((a, b) => a.hora.localeCompare(b.hora));
}

/** Lo que el módulo ya sabe resolver con un toque, sin tocar dinero: hacer una tarea o un quehacer, cumplir un hito. */
function accionDe(r: { clave?: string | undefined; area?: string | undefined; escribe?: boolean | undefined; monto?: string | undefined; modulo?: string | undefined }) {
  if (!r.clave || !r.area || !r.escribe || r.monto || r.modulo === "finanzas") return undefined;
  const [modulo, tipo, registro] = r.clave.split(":");
  const motivo = "hecho desde «Tu día»";
  if (!registro || !new RegExp(`^${UUID.source}$`).test(registro)) return undefined;
  if (modulo === "proyectos" && tipo === "tarea") return { nombre: "proyectos.hacer_tarea", entrada: { area: r.area, tarea: registro, motivo }, deshacer: { nombre: "nucleo.deshacer_carga", entrada: { motivo: "deshecho desde «Tu día»" }, lote: true } };
  if (modulo === "proyectos" && tipo === "hito") return { nombre: "proyectos.cumplir_hito", entrada: { area: r.area, hito: registro, motivo }, deshacer: { nombre: "proyectos.cumplir_hito", entrada: { area: r.area, hito: registro, cumplido: false, motivo: "deshecho desde «Tu día»" }, lote: false } };
  if (modulo === "casa" && tipo === "turno") return { nombre: "casa.hacer_quehacer", entrada: { area: r.area, quehacer: registro, motivo }, deshacer: { nombre: "nucleo.deshacer_carga", entrada: { motivo: "deshecho desde «Tu día»" }, lote: true } };
  return undefined;
}

/**
 * Un renglón propio del libro que prueba que se hizo algo: dio de alta un registro, dejó algo en «hecho» (una casilla en verdadero)
 * o va en el mismo lote que un alta (pagar un cargo mueve su fecha y anota el gasto). Mover fechas, cambiar la prioridad o archivar
 * no lo prueban.
 */
const HIZO_ALGO = `not coalesce((l.after ->> 'archived')::boolean, false)
       and (l.action = 'create'
         or exists (select 1 from jsonb_each(coalesce(l.after -> 'data', '{}')) k where k.value = 'true'::jsonb and coalesce(l.before -> 'data' -> k.key, 'null'::jsonb) is distinct from 'true'::jsonb)
         or (l.batch is not null and exists (select 1 from ledger c where c.batch = l.batch and c.action = 'create' and c.actor_user_id = l.actor_user_id)))`;

/** Los ids de registro que nombra una clave (`proyectos:tarea:<id>:<fecha>`). */
const registrosDe = (clave: string | undefined): string[] => (clave ? (clave.match(UUID) ?? []) : []);

/**
 * Qué cosas del plan la persona cambió hoy en el libro (la prueba de que algo se hizo y no solo desapareció de «Hoy»: los topes por
 * área, perder el acceso o cambiar la fecha también la sacan de la lista). Un cambio que solo mueve fechas o archiva no lo prueba.
 */
async function tocadas(tx: Tx, cosas: Cosa[], desde: string, zona: string): Promise<Set<string>> {
  const porRegistro = new Map<string, string[]>();
  for (const c of cosas) for (const r of registrosDe(c.clave)) porRegistro.set(r, [...(porRegistro.get(r) ?? []), c.id]);
  if (!porRegistro.size) return new Set();
  // una clave trae el id del registro (una tarea) o el del área (pesarse): vale un renglón propio de hoy sobre cualquiera de los dos
  const { rows } = await tx.query(
    `select distinct l.target_id, l.area_id from ledger l
     where l.actor_user_id = app.user_id() and l.target_type = 'record' and (l.target_id = any($1::uuid[]) or l.area_id = any($1::uuid[])) and l.undoes is null
       and l.at >= ($2::date)::timestamp at time zone $3 and l.at < (($2::date + 1))::timestamp at time zone $3
       and not exists (select 1 from ledger u where u.undoes = l.id)
       and ${HIZO_ALGO}`,
    [[...porRegistro.keys()], desde, zona],
  );
  return new Set(rows.flatMap((r) => [...(porRegistro.get(r.target_id) ?? []), ...(porRegistro.get(r.area_id) ?? [])]));
}

const hechaEn = (c: Cosa, enHoy: Set<string>, tocada: Set<string>) => Boolean(c.hecho_at) || (Boolean(c.clave) && tocada.has(c.id) && !enHoy.has(c.clave!));

const cosaSalida = z.object({
  id: z.string(),
  texto: z.string(),
  area: z.string().optional(),
  area_nombre: z.string().optional(),
  modulo: z.string().optional(),
  clave: z.string().optional(),
  ir: z.string().optional(),
  hecho: z.boolean(),
  hecho_at: z.string().optional(),
  destino: z.enum(DESTINOS).optional(),
  pasa_a: z.string().optional(),
  viene_de: z.string().optional(),
  monto: z.string().optional(),
  detalle: z.string().optional(),
  accion: z.object({ nombre: z.string(), entrada: z.record(z.string(), z.unknown()), deshacer: z.object({ nombre: z.string(), entrada: z.record(z.string(), z.unknown()), lote: z.boolean() }) }).optional(),
});
const planSalida = z.object({ version: z.number().int(), planeado: z.string().nullable(), cerrado: z.string().nullable(), linea: z.string().nullable(), cosas: z.array(cosaSalida) });

export const dias: ActionDef[] = [
  defineAction({
    id: "nucleo.leer_dia",
    descripcion:
      "Tu día: el plan de hoy (o de un día anterior con «dia»), lo que se puede elegir para hoy, lo que ya tiene hora (turnos y citas) y, con «cierre», lo que hiciste hoy. Solo tuyo: no se ofrece a las llaves.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ dia: dia.optional().describe("Un día anterior; sin él, hoy."), cierre: z.boolean().default(false).describe("Incluye lo hecho hoy, para cerrar el día.") }),
    salida: z.object({
      fecha: z.string(),
      hora: z.string().describe("La hora de ahora en tu zona, HH:MM."),
      plan: planSalida.nullable(),
      candidatas: z.array(z.object({ clave: z.string(), area: z.string(), area_nombre: z.string(), modulo: z.string(), texto: z.string(), detalle: z.string().optional(), monto: z.string().optional(), ir: z.string(), fecha: z.string(), urgencia: z.string(), accion: cosaSalida.shape.accion })),
      fijos: z.array(z.object({ hora: z.string(), texto: z.string(), area: z.string(), ir: z.string(), turno: z.boolean() })),
      omitidos: z.number().int(),
      manana: z.object({ fecha: z.string(), fijos: z.array(z.object({ hora: z.string(), texto: z.string(), area: z.string(), ir: z.string(), turno: z.boolean() })), cosas: z.array(z.object({ texto: z.string(), area_nombre: z.string().optional() })) }),
      hechos: z.object({ otras: z.number().int(), grupos: z.array(z.object({ coleccion: z.string(), area: z.string(), n: z.number().int() })) }).optional(),
      anteriores: z.array(z.object({ dia: z.string(), linea: z.string().nullable(), hechas: z.number().int(), total: z.number().int(), cerrado: z.boolean() })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, userId, ahora }, e) {
      const c = await contexto(tx, ahora);
      const pasado = e.dia !== undefined && e.dia < c.hoy;
      const d = pasado ? e.dia! : c.hoy;
      const guardado = await plan(tx, d);
      const anteriores = (await tx.query(`${SELECCION} where user_id = app.user_id() and day < $1 and (note is not null or closed_at is not null or jsonb_array_length(items) > 0) order by day desc limit 7`, [c.hoy])).rows.map(aPlan).map((p) => ({ dia: p.dia, linea: p.linea, hechas: p.cosas.filter((x) => x.hecho_at).length, total: p.cosas.filter((x) => x.destino !== "ya_no").length, cerrado: p.cerrado !== null }));
      if (pasado) {
        const cosas = (guardado?.cosas ?? []).map((x) => ({ ...x, hecho: Boolean(x.hecho_at) }));
        return { fecha: d, hora: c.hora, plan: guardado ? { version: guardado.version, planeado: iso(guardado.planeado), cerrado: iso(guardado.cerrado), linea: guardado.linea, cosas } : null, candidatas: [], fijos: [], omitidos: 0, manana: { fecha: sumar(d, 1), fijos: [], cosas: [] }, anteriores };
      }

      const hoy = await leerHoy({ tx, userId, ahora });
      const enHoy = new Set(hoy.renglones.map((r) => r.clave));
      const porClave = new Map(hoy.renglones.map((r) => [r.clave, r]));
      const manana = sumar(c.hoy, 1);
      const tocada = guardado && !guardado.cerrado ? await tocadas(tx, guardado.cosas, c.hoy, c.zona) : new Set<string>();
      const cosas = (guardado?.cosas ?? []).map((x) => {
        const r = x.clave && !guardado!.cerrado ? porClave.get(x.clave) : undefined;
        const hecho = guardado!.cerrado ? Boolean(x.hecho_at) : hechaEn(x, enHoy, tocada);
        const accion = !hecho && !x.destino ? accionDe({ clave: x.clave, area: x.area, escribe: r?.escribe, monto: r?.monto, modulo: x.modulo }) : undefined;
        return { ...x, hecho, ...(r?.monto ? { monto: r.monto } : {}), ...(r?.detalle ? { detalle: r.detalle } : {}), ...(accion ? { accion } : {}) };
      });
      const delManana = await plan(tx, manana);
      let hechos: { otras: number; grupos: { coleccion: string; area: string; n: number }[] } | undefined;
      if (e.cierre) {
        const delPlan = new Set((guardado?.cosas ?? []).flatMap((x) => registrosDe(x.clave)));
        const { rows } = await tx.query(
          `with mios as (
             select l.target_id, l.batch, l.area_id from ledger l
             where l.actor_user_id = app.user_id() and l.target_type = 'record' and l.undoes is null
               and l.at >= ($1::date)::timestamp at time zone $2 and l.at < (($1::date + 1))::timestamp at time zone $2
               and not exists (select 1 from ledger u where u.undoes = l.id) and ${HIZO_ALGO}
           ), del_plan as (
             select distinct batch from mios where batch is not null and (target_id = any($3::uuid[]) or area_id = any($3::uuid[]))
           )
           select a.name as area, c.name as coleccion, count(distinct coalesce(m.batch::text, m.target_id::text))::int as n
           from mios m
           join records r on r.id = m.target_id
           join collections c on c.id = r.collection_id
           join areas a on a.id = m.area_id
           where not (m.target_id = any($3::uuid[]) or m.area_id = any($3::uuid[])) and not (m.batch is not null and m.batch in (select batch from del_plan))
           group by a.name, c.name order by n desc, a.name, c.name limit 8`,
          [c.hoy, c.zona, [...delPlan]],
        );
        const otras = (await tx.query(
          `select count(distinct coalesce(l.batch::text, l.target_id::text))::int as n from ledger l join records r on r.id = l.target_id
           where l.actor_user_id = app.user_id() and l.target_type = 'record' and l.undoes is null
             and l.at >= ($1::date)::timestamp at time zone $2 and l.at < (($1::date + 1))::timestamp at time zone $2
             and not exists (select 1 from ledger u where u.undoes = l.id) and ${HIZO_ALGO} and not (l.target_id = any($3::uuid[]) or l.area_id = any($3::uuid[]))
             and not (l.batch is not null and l.batch in (select batch from ledger where batch is not null and (target_id = any($3::uuid[]) or area_id = any($3::uuid[]))))`,
          [c.hoy, c.zona, [...delPlan]],
        )).rows[0].n as number;
        hechos = { otras, grupos: rows.map((r) => ({ coleccion: r.coleccion, area: r.area, n: r.n })) };
      }
      return {
        fecha: c.hoy,
        hora: c.hora,
        plan: guardado ? { version: guardado.version, planeado: iso(guardado.planeado), cerrado: iso(guardado.cerrado), linea: guardado.linea, cosas } : null,
        candidatas: candidatas(hoy.renglones, c.hoy).map((r) => {
          const accion = accionDe(r);
          return { clave: r.clave, area: r.area, area_nombre: r.nombre, modulo: r.modulo, texto: r.texto, ...(r.detalle ? { detalle: r.detalle } : {}), ...(r.monto ? { monto: r.monto } : {}), ir: r.ir, fecha: r.fecha, urgencia: r.urgencia, ...(accion ? { accion } : {}) };
        }),
        fijos: fijosDe(hoy.renglones, c.hoy),
        omitidos: hoy.omitidos,
        manana: { fecha: manana, fijos: fijosDe(hoy.renglones, manana), cosas: (delManana?.cosas ?? []).map((x) => ({ texto: x.texto, ...(x.area_nombre ? { area_nombre: x.area_nombre } : {}) })) },
        ...(hechos ? { hechos } : {}),
        anteriores,
      };
    },
  }),

  defineAction({
    id: "nucleo.estado_del_dia",
    descripcion: "Lo mínimo de tu día para el Inicio: la hora de ahora en tu zona y, si ya planeaste, qué cosas llevas y cuáles tocaste hoy en el libro. Sin plan, nada.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      fecha: z.string(),
      hora: z.string(),
      plan: z.object({ planeado: z.boolean(), cerrado: z.boolean(), cosas: z.array(z.object({ id: z.string(), clave: z.string().optional(), hecho_at: z.string().optional(), destino: z.enum(DESTINOS).optional(), tocada: z.boolean() })) }).nullable(),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, ahora }) {
      const c = await contexto(tx, ahora);
      const p = await plan(tx, c.hoy);
      if (!p) return { fecha: c.hoy, hora: c.hora, plan: null };
      const tocada = p.cerrado ? new Set<string>() : await tocadas(tx, p.cosas, c.hoy, c.zona);
      return { fecha: c.hoy, hora: c.hora, plan: { planeado: p.planeado !== null, cerrado: p.cerrado !== null, cosas: p.cosas.map((x) => ({ id: x.id, ...(x.clave ? { clave: x.clave } : {}), ...(x.hecho_at ? { hecho_at: x.hecho_at } : {}), ...(x.destino ? { destino: x.destino } : {}), tocada: tocada.has(x.id) })) } };
    },
  }),

  defineAction({
    id: "nucleo.planear_dia",
    descripcion: `Guarda el plan de hoy: hasta ${MAX_COSAS} cosas en orden, cada una de lo que hoy se puede elegir (por su «clave») o escrita a mano (con «texto»). Reemplaza la lista anterior. Manda la «version» que leíste (0 si aún no hay plan). Un día cerrado ya no se cambia.`,
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      cosas: z.array(z.strictObject({ clave: z.string().max(300).optional(), id: z.string().max(80).optional(), texto: z.string().trim().min(1).max(MAX_TEXTO).optional() }).refine((c) => c.clave || c.texto || c.id, "cada cosa lleva «clave», «texto» o «id»")).max(MAX_COSAS),
      version: z.number().int().min(0),
    }),
    salida: z.object({ dia: z.string(), version: z.number().int() }),
    ejemplo: () => ({ cosas: [{ texto: "Llamar al dentista" }], version: 0 }),
    async ejecutar({ tx, userId, ahora }, e) {
      const c = await contexto(tx, ahora);
      const previo = await plan(tx, c.hoy, true);
      sinConflicto(previo, e.version);
      if (previo?.cerrado) throw new DomainError("invalido", "ese día ya está cerrado");
      const hoy = await leerHoy({ tx, userId, ahora });
      const elegibles = new Map(candidatas(hoy.renglones, c.hoy).map((r) => [r.clave, r]));
      const cosas: Cosa[] = [];
      for (const x of e.cosas) {
        const antes = previo?.cosas.find((p) => (x.id && p.id === x.id) || (x.clave && p.clave === x.clave));
        const r = x.clave ? elegibles.get(x.clave) : undefined;
        if (x.clave && !r && !antes) throw new DomainError("no_existe", "una de las cosas ya no aparece en lo de hoy: vuelve a leer tu día");
        let cosa: Cosa;
        if (antes) {
          // lo que viene de otro día se confirma contra lo de hoy; si ya no aparece, queda como texto sin clave
          const { destino: _d, pasa_a: _p, ...resto } = antes;
          cosa = !antes.viene_de || !antes.clave ? resto : r ? { ...resto, texto: r.texto, area: r.area, area_nombre: r.nombre, modulo: r.modulo, clave: r.clave, ir: r.ir } : (({ clave: _c, ...otra }) => otra)(resto);
        } else if (r) cosa = { id: idDeClave(r.clave), texto: r.texto, area: r.area, area_nombre: r.nombre, modulo: r.modulo, clave: r.clave, ir: r.ir };
        else cosa = { id: `m-${randomUUID().slice(0, 8)}`, texto: x.texto ?? "" };
        if (!cosa.texto) throw new DomainError("invalido", "una cosa sin texto");
        if (cosas.some((y) => y.id === cosa.id)) throw new DomainError("invalido", "una cosa está repetida en el plan");
        cosas.push(cosa);
      }
      const version = await guardar(tx, userId, { dia: c.hoy, cosas, planeado: previo?.planeado ?? c.reloj }, previo, c.reloj);
      return { dia: c.hoy, version };
    },
  }),

  defineAction({
    id: "nucleo.marcar_cosa_del_dia",
    descripcion: "Marca una cosa de tu plan de hoy como hecha, o la deja sin hacer. Para lo escrito a mano; lo de un área se marca allí (o con el botón de «Tu día», que usa la acción del área) y se anota aquí la hora.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ cosa: z.string().max(80), hecho: z.boolean(), version: z.number().int().min(1) }),
    salida: z.object({ version: z.number().int(), hecho: z.boolean() }),
    ejemplo: () => ({ cosa: "m-1", hecho: true, version: 1 }),
    async ejecutar({ tx, userId, ahora }, e) {
      const c = await contexto(tx, ahora);
      const previo = await plan(tx, c.hoy, true);
      if (!previo) throw new DomainError("no_existe", "hoy no tienes plan: planéalo primero");
      sinConflicto(previo, e.version);
      if (previo.cerrado) throw new DomainError("invalido", "ese día ya está cerrado");
      if (!previo.cosas.some((x) => x.id === e.cosa)) throw new DomainError("no_existe", "esa cosa no está en tu plan de hoy");
      const cosas = previo.cosas.map((x) => {
        if (x.id !== e.cosa) return x;
        const { hecho_at: _h, ...resto } = x;
        return e.hecho ? { ...resto, hecho_at: c.reloj.toISOString() } : resto;
      });
      return { version: await guardar(tx, userId, { dia: c.hoy, cosas }, previo, c.reloj), hecho: e.hecho };
    },
  }),

  defineAction({
    id: "nucleo.cerrar_dia",
    descripcion:
      "Cierra tu día: guarda lo que se hizo, manda lo que quedó a mañana, a otro día o lo quita del plan («ya_no»), y la línea de hoy si hay. Pasar algo a otro día solo mueve tu plan: no cambia la fecha en su área. Sin decisión, lo pendiente pasa a mañana. Manda la «version» que leíste (0 si no hay plan).",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      version: z.number().int().min(0),
      linea: z.string().trim().max(MAX_LINEA).nullable().optional().describe("Una línea de hoy; vacía o null la quita."),
      decisiones: z.array(z.strictObject({ cosa: z.string().max(80), destino: z.enum(DESTINOS), dia: dia.optional().describe("Con «otro_dia»: la fecha, de mañana en adelante.") })).max(MAX_COSAS).default([]),
    }),
    salida: z.object({ dia: z.string(), version: z.number().int(), hechas: z.number().int(), total: z.number().int() }),
    ejemplo: () => ({ version: 1, decisiones: [{ cosa: "m-1", destino: "manana" as const }] }),
    async ejecutar({ tx, userId, ahora }, e) {
      const c = await contexto(tx, ahora);
      const previo = await plan(tx, c.hoy, true);
      sinConflicto(previo, e.version);
      if (previo?.cerrado) throw new DomainError("invalido", "ese día ya está cerrado");
      const base = previo?.cosas ?? [];
      const hoy = base.some((x) => x.clave) ? await leerHoy({ tx, userId, ahora }) : null;
      const enHoy = new Set(hoy?.renglones.map((r) => r.clave) ?? []);
      const tocada = await tocadas(tx, base, c.hoy, c.zona);
      const manana = sumar(c.hoy, 1);
      const limite = sumar(c.hoy, MAX_DIAS_ADELANTE);
      const aOtros = new Map<string, Cosa[]>();
      const cosas = base.map((x): Cosa => {
        if (hechaEn(x, enHoy, tocada)) return { ...x, hecho_at: x.hecho_at ?? c.reloj.toISOString() };
        const d = e.decisiones.find((y) => y.cosa === x.id) ?? { cosa: x.id, destino: "manana" as const };
        if (d.destino === "ya_no") return { ...x, destino: "ya_no" };
        const para = d.destino === "manana" ? manana : d.dia;
        if (!para || para < manana || para > limite) throw new DomainError("invalido", `«${x.texto}»: elige un día de mañana en adelante (hasta ${limite})`);
        const { hecho_at: _h, destino: _d, pasa_a: _p, ...resto } = x;
        aOtros.set(para, [...(aOtros.get(para) ?? []), { ...resto, viene_de: c.hoy }]);
        return { ...x, destino: d.destino, pasa_a: para };
      });
      for (const [para, nuevas] of aOtros) {
        const destino = await plan(tx, para, true);
        if (destino?.cerrado) throw new DomainError("invalido", `el ${para} ya está cerrado`);
        const ya = destino?.cosas ?? [];
        const suman = nuevas.filter((n) => !ya.some((y) => y.id === n.id));
        if (ya.length + suman.length > MAX_COSAS) throw new DomainError("limite", `el ${para} ya tiene ${ya.length} cosas y no caben ${suman.length} más (el máximo es ${MAX_COSAS}): elige otro día o «Ya no»`);
        await guardar(tx, userId, { dia: para, cosas: [...ya, ...suman] }, destino, c.reloj);
      }
      const linea = e.linea ? e.linea : null;
      const version = await guardar(tx, userId, { dia: c.hoy, cosas, ...(e.linea !== undefined ? { linea } : {}), cerrado: c.reloj }, previo, c.reloj);
      const cuentan = cosas.filter((x) => x.destino !== "ya_no");
      return { dia: c.hoy, version, hechas: cuentan.filter((x) => x.hecho_at).length, total: cuentan.length };
    },
  }),
];
