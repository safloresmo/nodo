import type { Tx } from "@nodo/db";
import { type AvisosDeModulo, type Pendiente, type TipoDeAviso, TIPO_RESUMEN, avisosPersonalesRegistrados, avisosRegistrados } from "@nodo/plugin-sdk";
import type { ContextoTrabajo, Manejador } from "./cola.ts";
import { type Resultado, type Suscripcion, type Vapid, enviarPush } from "./push.ts";

/** Cinco rechazos permanentes seguidos y el dispositivo deja de recibir hasta que se suscriba otra vez. */
const MAX_FALLOS = 5;

export interface Mensaje {
  /** Lo que se ve en la pantalla bloqueada: solo conteos y categorías; los nombres y las cifras, solo si la persona lo pide. */
  titulo: string;
  cuerpo: string;
  /** Lo mismo con las cifras, para mostrarlo al abrir la aplicación. Viaja cifrado como todo el aviso. */
  detalle: string;
}

const mas1 = (dia: string): string => new Date(Date.parse(`${dia}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
const recorta = (t: string, n: number): string => {
  const c = [...t];
  return c.length > n ? `${c.slice(0, n - 1).join("")}…` : t;
};
/** Un nombre ajeno sin caracteres de control ni saltos: en JSON ocuparían 6 bytes cada uno y harían pasar el aviso de su límite. */
const limpia = (t: string): string => t.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();

/** «2 pagos y 1 tarea». */
function contar(items: Pendiente[], tipos: Map<string, TipoDeAviso>): string {
  const por = new Map<string, number>();
  for (const i of items) por.set(i.tipo, (por.get(i.tipo) ?? 0) + 1);
  const partes = [...por].map(([tipo, n]) => `${n} ${tipos.get(tipo)?.cosa[n === 1 ? 0 : 1] ?? TIPO_RESUMEN.cosa[n === 1 ? 0 : 1]}`);
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}` : partes[0]!;
}

/**
 * El resumen de la mañana: lo de hoy, lo que ya venció y lo de mañana, de todos los módulos. Sin nada que decir,
 * null: no se avisa. El título y el cuerpo, que se ven con el teléfono bloqueado, solo dicen cuántos y de qué categoría («Hoy vencen
 * 2 citas»): los nombres van con `conNombres` y las cifras con `conMontos`. El detalle, cifrado como todo el aviso, lo lleva todo.
 */
export function componerResumen(pendientes: Pendiente[], tipos: Map<string, TipoDeAviso>, hoy: string, conMontos: boolean, conNombres = false): Mensaje | null {
  const manana = mas1(hoy);
  const grupos = [
    { items: pendientes.filter((p) => p.fecha === hoy), dia: "Hoy", verbo: ["vence", "vencen"] },
    { items: pendientes.filter((p) => p.fecha < hoy), dia: "Ya", verbo: ["venció", "vencieron"] },
    { items: pendientes.filter((p) => p.fecha === manana), dia: "Mañana", verbo: ["vence", "vencen"] },
  ].filter((g) => g.items.length);
  if (!grupos.length) return null;
  const frases = grupos.map((g) => `${g.dia} ${g.verbo[g.items.length === 1 ? 0 : 1]} ${contar(g.items, tipos)}`);
  const todos = grupos.flatMap((g) => g.items);
  const nombres = (n: number, quienes: boolean, montos: boolean) => {
    const partes = todos.slice(0, n).map((p) => limpia([quienes ? p.texto : "", montos ? (p.monto ?? "") : ""].filter(Boolean).join(" "))).filter(Boolean);
    const parte = partes.join(", ");
    return quienes && todos.length > n ? `${parte} y ${todos.length - n} más` : parte;
  };
  return {
    titulo: recorta(frases[0]!, 80),
    cuerpo: recorta([...frases.slice(1).map((f) => f.replace(/^./, (c) => c.toLowerCase())), nombres(3, conNombres, conMontos)].filter(Boolean).join(" · ") || "Abre Nodo para ver el detalle", 200),
    detalle: recorta(nombres(8, true, true), 400),
  };
}

export interface AjustesDeAvisos {
  hora: string;
  apagados: string[];
  conMontos: boolean;
  conNombres: boolean;
}

export async function ajustesDe(tx: Tx): Promise<AjustesDeAvisos> {
  const { rows } = await tx.query("select to_char(hora, 'HH24:MI') as hora, apagados, con_montos, con_nombres from notification_settings");
  return rows[0] ? { hora: rows[0].hora, apagados: rows[0].apagados, conMontos: rows[0].con_montos, conNombres: rows[0].con_nombres } : { hora: "07:00", apagados: [], conMontos: false, conNombres: false };
}

/**
 * Lo que toca o vence en cada área de la persona, de cada módulo que aporta avisos. Un área que falla no calla a las demás. Los avisos de un
 * área le llegan a quien administra su espacio; a quien solo la comparte, solo los tipos que el módulo declara en `compartidos`.
 */
export async function pendientesDe(tx: Tx, userId: string, hoy: string, avisos: [string, AvisosDeModulo][], apagados: string[], ahora = new Date()): Promise<Pendiente[]> {
  const porModulo = new Map(avisos);
  const vistos = new Map<string, Pendiente>();
  // la seguridad por filas deja ver solo las áreas que la persona puede leer
  const { rows: areas } = porModulo.size ? await tx.query("select id, module, app.is_admin(workspace_id) as duena from areas where not archived and module = any($1::text[]) order by workspace_id, position, name", [[...porModulo.keys()]]) : { rows: [] };
  for (const area of areas) {
    await tx.query("savepoint area");
    try {
      const modulo = porModulo.get(area.module)!;
      const verlos = (tipo: string) => area.duena || (modulo.compartidos ?? []).includes(tipo);
      for (const p of await modulo.hoy({ tx, userId, area: area.id, hoy, ahora })) if (verlos(p.tipo) && !apagados.includes(p.tipo) && !vistos.has(p.clave)) vistos.set(p.clave, p);
      await tx.query("release savepoint area");
    } catch (error) {
      await tx.query("rollback to savepoint area");
      console.error(`avisos: un área de «${area.module}» no se pudo leer (${error instanceof Error ? error.name : "error"})`);
    }
  }
  // lo que es de la persona y no de un área (sus documentos)
  for (const [nombre, personal] of avisosPersonalesRegistrados()) {
    await tx.query("savepoint personal");
    try {
      for (const p of await personal.hoy({ tx, userId, hoy, ahora })) if (!apagados.includes(p.tipo) && !vistos.has(p.clave)) vistos.set(p.clave, p);
      await tx.query("release savepoint personal");
    } catch (error) {
      await tx.query("rollback to savepoint personal");
      console.error(`avisos: lo personal «${nombre}» no se pudo leer (${error instanceof Error ? error.name : "error"})`);
    }
  }
  return [...vistos.values()];
}

export interface ConfigDeAvisos {
  vapid: Vapid;
  /** Quién aporta avisos; por omisión, los módulos registrados. */
  avisos?: [string, AvisosDeModulo][];
  fetch?: typeof fetch;
}

/** Manda a los dispositivos que aún no lo tienen y anota cada resultado. Reintenta (lanza) solo si alguno no contestó. */
async function entregar(config: Pick<ConfigDeAvisos, "vapid" | "fetch">, t: ContextoTrabajo, subs: (Suscripcion & { id: string })[], clave: string, dia: string, carga: object): Promise<void> {
  const resultados: [string, Resultado][] = [];
  for (const s of subs) resultados.push([s.id, await enviarPush({ vapid: config.vapid, sub: s, carga, fetch: config.fetch, ahora: () => t.ahora.getTime() })]);
  await t.actuar(async (tx) => {
    for (const [id, r] of resultados) {
      if (r === "ok") {
        await tx.query("insert into push_sent (subscription_id, clave, dia) values ($1, $2, $3) on conflict do nothing", [id, clave, dia]);
        await tx.query("update push_subscriptions set last_ok_at = $2, failures = 0 where id = $1", [id, t.ahora]);
      } else if (r === "muerta") await tx.query("delete from push_subscriptions where id = $1", [id]);
      else if (r === "rechazada") await tx.query("update push_subscriptions set failures = failures + 1 where id = $1", [id]);
    }
  });
  const sinRespuesta = resultados.filter(([, r]) => r === "reintentar").length;
  if (sinRespuesta) throw new Error(`${sinRespuesta} dispositivos sin respuesta`);
}

/** Los dispositivos vivos de la persona que aún no recibieron `clave`. */
const pendientesDeAviso = async (tx: Tx, clave: string): Promise<(Suscripcion & { id: string })[]> =>
  (await tx.query(
    `select id, endpoint, p256dh, auth from push_subscriptions s
     where failures < ${MAX_FALLOS} and not exists (select 1 from push_sent x where x.subscription_id = s.id and x.clave = $1) order by created_at`,
    [clave],
  )).rows;

/** Un aviso suelto a los dispositivos de la persona (por ejemplo, que un webhook se apagó); una vez por `clave`. */
export async function avisarPersona(config: Pick<ConfigDeAvisos, "vapid" | "fetch">, t: ContextoTrabajo, clave: string, carga: { titulo: string; cuerpo: string; ruta: string }): Promise<void> {
  const subs = await t.actuar((tx) => pendientesDeAviso(tx, clave));
  if (subs.length) await entregar(config, t, subs, clave, t.ahora.toISOString().slice(0, 10), { ...carga, detalle: "", tag: clave });
}

/** Lo que se espera desde la primera alta para juntar todo en un solo aviso. */
export const ESPERA_DE_ALTAS_MS = 300_000;

/** Hora local de la persona como «HH:MM»; una zona que no existe cuenta como la de México. */
function horaLocal(ahora: Date, zona: string): string {
  const formato = (timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ahora);
  try {
    return formato(zona);
  } catch {
    return formato("America/Mexico_City");
  }
}

export function manejadoresDeAvisos(config: ConfigDeAvisos): Record<string, Manejador> {
  const avisos = () => config.avisos ?? avisosRegistrados();

  return {
    // `key` es «resumen:<día de la persona>», puesto por app.due_notifications
    async resumen(t) {
      const dia = t.key.slice("resumen:".length);
      const plan = await t.actuar(async (tx) => {
        const ajustes = await ajustesDe(tx);
        if (ajustes.apagados.includes(TIPO_RESUMEN.id)) return null;
        const subs = await pendientesDeAviso(tx, t.key);
        if (!subs.length) return null;
        const tipos = new Map([...avisos(), ...avisosPersonalesRegistrados()].flatMap(([, a]) => a.tipos.map((x) => [x.id, x] as const)));
        const mensaje = componerResumen(await pendientesDe(tx, t.userId, dia, avisos(), ajustes.apagados, t.ahora), tipos, dia, ajustes.conMontos, ajustes.conNombres);
        return mensaje && { subs, mensaje };
      });
      if (!plan) return;
      const { titulo, cuerpo, detalle } = plan.mensaje;
      // El detalle cifrado lleva la cuenta destinataria para no mostrarlo en un teléfono compartido.
      await entregar(config, t, plan.subs, t.key, dia, { titulo, cuerpo, detalle, ruta: "/", tag: t.key, persona: t.userId });
    },

    // `key` es «altas:<módulo>:<área>:<segundo de la primera alta>», una por persona y ventana de 5 minutos. Lo agregado por otras personas en esa
    // ventana va en un solo aviso; si ya se compró o se quitó, o la persona no tiene acceso, lo apagó o es antes de su hora, no se manda nada.
    async aviso_altas(t) {
      const [, modulo, area, segundo] = t.key.split(":");
      const hook = avisos().find(([m]) => m === modulo)?.[1];
      if (!hook?.agregados || !area || !/^\d{1,12}$/.test(segundo ?? "")) return;
      const desde = new Date(Number(segundo) * 1000);
      const plan = await t.actuar(async (tx) => {
        const ajustes = await ajustesDe(tx);
        if (ajustes.apagados.includes(TIPO_RESUMEN.id)) return null;
        const { rows } = await tx.query("select app.is_admin(a.workspace_id) as duena, p.timezone from areas a, profiles p where a.id = $1 and a.module = $2 and not a.archived and p.user_id = app.user_id()", [area, modulo]);
        if (!rows[0] || horaLocal(t.ahora, rows[0].timezone) < ajustes.hora) return null;
        const dicho = await hook.agregados!({ tx, userId: t.userId, area, desde, hasta: new Date(desde.getTime() + ESPERA_DE_ALTAS_MS) });
        if (!dicho || ajustes.apagados.includes(dicho.tipo) || !(rows[0].duena || (hook.compartidos ?? []).includes(dicho.tipo))) return null;
        const subs = await pendientesDeAviso(tx, t.key);
        return subs.length ? { subs, dicho, conNombres: ajustes.conNombres } : null;
      });
      if (!plan) return;
      const titulo = recorta(limpia(plan.dicho.titulo), 80);
      const lista = recorta(limpia(plan.dicho.lista), 300);
      await entregar(config, t, plan.subs, t.key, t.ahora.toISOString().slice(0, 10), { titulo, cuerpo: plan.conNombres ? lista : "Abre Nodo para ver cuáles", detalle: `${titulo}: ${lista}`, ruta: plan.dicho.ruta, tag: t.key, persona: t.userId });
    },

    // `key` es «reporte:<receta>:<quien reportó>»; la encola app.receta_reportar para cada administrador, sin nombrar la receta
    async aviso_reporte(t) {
      await avisarPersona(config, t, t.key, { titulo: "Receta reportada", cuerpo: "Alguien reportó una receta del Recetario. Revisa los reportes en Ajustes.", ruta: "/ajustes" });
    },

    // `key` es «prueba:<id>»; lo pide la persona desde «Avisos»
    async prueba(t) {
      const subs = await t.actuar((tx) => pendientesDeAviso(tx, t.key));
      if (subs.length) await entregar(config, t, subs, t.key, t.ahora.toISOString().slice(0, 10), { titulo: "Prueba de avisos", cuerpo: "Los avisos de Nodo funcionan en este dispositivo.", detalle: "", ruta: "/", tag: "prueba" });
    },
  };
}
