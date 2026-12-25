import { createHmac } from "node:crypto";
import { todayIn } from "@nodo/core";
import { type Llavero, type Pool, datosAsociadosWebhook, withActor } from "@nodo/db";
import { type AvisosDeModulo, ErrorDeRed, type OpcionesRed, avisosRegistrados, llamarServicio } from "@nodo/plugin-sdk";
import type { ContextoTrabajo, Manejador } from "./cola.ts";

// Webhooks de salida (docs/adr/0013). Dos trabajos: `webhook_leer` mira el libro del área desde el último renglón
// mandado y deja una entrega por evento; `webhook` manda una entrega, firmada, y la cola la reintenta con su retroceso.
// Los dos actúan como la persona con la llave de lectura propia del webhook: si ella deja de leer el área, no sale nada.

export interface ConfigDeWebhooks {
  pool: Pool;
  llavero: Llavero;
  red?: OpcionesRed;
  /** Quién aporta vencimientos; por omisión, los módulos registrados. */
  avisos?: [string, AvisosDeModulo][];
  /** Cuánto se espera antes de leer un renglón del libro: una transacción lenta puede confirmarse después de otra más nueva. */
  retrasoMs?: number;
  /** Avisa a la persona (si hay con qué): un webhook se apagó. */
  avisar?: (t: ContextoTrabajo, clave: string, carga: { titulo: string; cuerpo: string; ruta: string }) => Promise<void>;
}

/** Intentos por entrega (la cola los reparte: ahora y a 1, 5, 25 y 125 minutos); lo fija app.webhook_enqueue. */
export const INTENTOS_DE_WEBHOOK = 5;
const POR_LECTURA = 50;
const UNA_HORA = 3_600_000;

type Snapshot = { data?: Record<string, unknown>; version?: number; archived?: boolean } | null;

/** Qué le pasó al registro, según el renglón del libro. */
function eventoDe(accion: string, antes: Snapshot, despues: Snapshot): "registro.creado" | "registro.cambiado" | "registro.archivado" {
  if (accion === "create") return "registro.creado";
  if (accion === "archive" || (despues?.archived && !antes?.archived)) return "registro.archivado";
  return "registro.cambiado";
}

type Datos = Record<string, unknown> | undefined;

/** Colecciones de tareas y cuándo un cambio de ellas es «hecha»: la casilla de Proyectos y la última vez de un quehacer de Casa. */
const TAREA_HECHA: Record<string, (antes: Datos, despues: Datos) => boolean> = {
  tareas: (a, d) => a?.hecha !== true && d?.hecha === true,
  quehaceres: (a, d) => Boolean(d?.ultima_vez) && d?.ultima_vez !== a?.ultima_vez,
};
/** Un cargo fijo pagado deja un gasto de origen «recurrente» en los movimientos de Finanzas. */
const esCargoPagado = (d: Datos): boolean => d?.origen === "recurrente" && d?.clase === "gasto";

const unico = (id: string | undefined, clave: string): string => {
  if (!id) throw new Error(`trabajo de webhook sin ${clave}`);
  return id;
};

export function manejadoresDeWebhooks(config: ConfigDeWebhooks): Record<string, Manejador> {
  const { pool } = config;
  const avisos = () => config.avisos ?? avisosRegistrados();

  async function leer(t: ContextoTrabajo): Promise<void> {
    const endpoint = unico(/^leer:([0-9a-f-]{36}):/.exec(t.key)?.[1], "destino");
    const llave = (await withActor(pool, null, (tx) => tx.query("select app.webhook_key($1, $2) as llave", [endpoint, t.userId]))).rows[0].llave as string | null;
    // eliminado, apagado o de una cuenta en borrado mientras esperaba: nada que hacer
    if (!llave) return;
    await withActor(pool, { userId: t.userId, keyId: llave }, async (tx) => {
      const c = (await tx.query("select * from app.webhook_cursor($1)", [endpoint])).rows[0];
      if (!c || !(await tx.query("select app.can($1, 'read') as ok", [c.out_area])).rows[0].ok) return;
      const encolar = (clave: string, evento: string, meta: object) => tx.query("select app.webhook_enqueue($1, $2, $3, $4::jsonb)", [endpoint, clave, evento, JSON.stringify(meta)]);
      const pedidos = c.out_eventos as string[];
      const deRegistro = pedidos.filter((e) => e !== "vence" && e !== "sync_fallo");

      if (deRegistro.length) {
        const hasta = new Date(t.ahora.getTime() - (config.retrasoMs ?? 15_000));
        const { rows } = await tx.query(
          `select l.id, l.action, l.target_id, l.before, l.after, l.at, r.collection_id, co.key as coleccion
           from ledger l
           left join records r on r.id = l.target_id
           left join collections co on co.id = r.collection_id
           where l.area_id = $1 and l.target_type = 'record' and l.at >= $2 and l.at <= $3 and ($4::uuid is null or l.id > $4)
           order by l.id limit ${POR_LECTURA}`,
          [c.out_area, c.out_since, hasta, c.out_ledger],
        );
        for (const r of rows) {
          const evento = eventoDe(r.action, r.before, r.after);
          const meta = { ocurrido: r.at.toISOString(), coleccion: { id: r.collection_id, clave: r.coleccion }, registro: { id: r.target_id, version: r.after?.version ?? null }, libro: r.id };
          const deLaColeccion = !c.out_colecciones || c.out_colecciones.includes(r.coleccion);
          if (deLaColeccion && deRegistro.includes(evento.slice("registro.".length))) {
            await encolar(`libro:${r.id}`, evento, meta);
          }
          // tarea hecha y cargo pagado: el mismo renglón del libro, otra clave para que no choque con «cambiado» o «creado»
          if (deLaColeccion && pedidos.includes("tarea_hecha") && r.before && !r.after?.archived && TAREA_HECHA[r.coleccion]?.(r.before.data, r.after?.data)) await encolar(`libro:${r.id}:tarea`, "tarea.hecha", meta);
          if (deLaColeccion && pedidos.includes("cargo_pagado") && r.action === "create" && r.coleccion === "movimientos" && esCargoPagado(r.after?.data)) await encolar(`libro:${r.id}:cargo`, "cargo.pagado", meta);
        }
        if (rows.length) await tx.query("select app.webhook_advance($1, $2, null)", [endpoint, rows.at(-1).id]);
      }

      if ((c.out_eventos as string[]).includes("vence") && (!c.out_checked || c.out_checked.getTime() <= t.ahora.getTime() - UNA_HORA)) {
        const modulo = (await tx.query("select module from areas where id = $1", [c.out_area])).rows[0]?.module as string | undefined;
        const aporte = avisos().find(([m]) => m === modulo)?.[1];
        if (aporte) {
          const zona = ((await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone as string | undefined) ?? "UTC";
          for (const p of await aporte.hoy({ tx, userId: t.userId, area: c.out_area, hoy: todayIn(t.ahora, zona) })) {
            // una vez por cada vencimiento, aunque siga pendiente al día siguiente
            await encolar(`vence:${p.clave}:${p.fecha}`.slice(0, 200), "vencimiento", {
              ocurrido: t.ahora.toISOString(),
              vence: { tipo: p.tipo, fecha: p.fecha, clave: p.clave },
              // el texto y el monto son contenido: solo si la persona lo pidió para este webhook
              ...(c.out_contenido ? { texto: p.texto, ...(p.monto ? { monto: p.monto } : {}) } : {}),
            });
          }
        }
        await tx.query("select app.webhook_advance($1, null, $2)", [endpoint, t.ahora]);
      }
    });
  }

  async function enviar(t: ContextoTrabajo): Promise<void> {
    const entrega = unico(/^entrega:([0-9a-f-]{36})$/.exec(t.key)?.[1], "entrega");
    const o = (await withActor(pool, null, (tx) => tx.query("select * from app.webhook_target($1, $2)", [entrega, t.userId]))).rows[0];
    if (!o || o.out_estado !== "pendiente") return;
    const actor = { userId: t.userId, keyId: o.out_key as string };
    const meta = o.out_meta as Record<string, any>;
    const evento = o.out_evento as string;

    const listo = await withActor(pool, actor, async (tx) => {
      const cancelar = async (motivo: string) => {
        await tx.query("select app.webhook_cancel($1, $2)", [entrega, motivo]);
        return null;
      };
      const u = (await tx.query("select * from app.webhook_use($1)", [o.out_endpoint])).rows[0];
      if (!u) return cancelar("el webhook ya no se puede usar");
      if (u.out_disabled && evento !== "prueba") return cancelar("el webhook está apagado");
      if (!(await tx.query("select app.can($1, 'read') as ok", [u.out_area])).rows[0].ok) return cancelar("ya no se puede leer el área");
      const datos = u.out_contenido && meta.libro ? ((await tx.query("select after from ledger where id = $1", [meta.libro])).rows[0]?.after as Snapshot)?.data : undefined;
      return { u, datos };
    });
    if (!listo) return;
    const { u, datos } = listo;

    // el cuerpo lleva lo mínimo: qué pasó, dónde y los identificadores; el contenido, solo si se pidió
    const base = { id: entrega, evento, ocurrido: meta.ocurrido ?? t.ahora.toISOString(), area: u.out_area };
    const cuerpo = JSON.stringify(
      evento === "prueba"
        ? base
        : evento === "sincronizacion.fallo"
          ? { ...base, conexion: { id: meta.conexion?.id, servicio: meta.conexion?.servicio }, fallos: meta.fallos, estado: meta.estado, ...(u.out_contenido ? { nombre: meta.conexion?.nombre, error: meta.error } : {}) }
          : evento === "vencimiento"
            ? { ...base, vence: meta.vence, ...(u.out_contenido ? { texto: meta.texto, monto: meta.monto } : {}) }
            : { ...base, coleccion: meta.coleccion, registro: meta.registro, libro: meta.libro, ...(u.out_contenido && datos ? { datos } : {}) },
    );

    const inicio = Date.now();
    let codigo: number | null = null;
    let error: string | null = null;
    try {
      const secreto = config.llavero.abrir(u.out_secret, u.out_version, datosAsociadosWebhook(t.userId, o.out_endpoint));
      const ts = Math.floor(t.ahora.getTime() / 1000);
      const url = new URL(u.out_url);
      // las defensas de red se aplican en cada envío, con la dirección con la que de verdad se conecta
      const r = await llamarServicio(
        {
          metodo: "POST",
          url,
          cuerpo,
          cabeceras: {
            "content-type": "application/json",
            "content-length": String(Buffer.byteLength(cuerpo)),
            accept: "*/*",
            "user-agent": "Nodo/1",
            "accept-encoding": "identity",
            "nodo-evento": evento,
            "nodo-entrega": entrega,
            "nodo-firma": `t=${ts},v1=${createHmac("sha256", secreto).update(`${ts}.${cuerpo}`).digest("hex")}`,
          },
          autenticar: (x) => x,
          dominios: [url.hostname.toLowerCase().replace(/\.$/, "")],
        },
        { tiempoMs: 5000, ...config.red },
      );
      codigo = r.estado;
      if (r.estado < 200 || r.estado >= 300) error = `http ${r.estado}`;
    } catch (e) {
      // sin la dirección ni el mensaje del sistema: puede traer lo que la persona escribió
      error = e instanceof ErrorDeRed ? `${e.codigo}: ${e.message}` : `red: ${(e as NodeJS.ErrnoException).code ?? "falló el envío"}`;
    }
    const ok = error === null;
    const ultimo = !ok && t.intento >= INTENTOS_DE_WEBHOOK;
    const apagado = await withActor(pool, actor, async (tx) => {
      const a = (await tx.query("select app.webhook_result($1, $2, $3, $4, $5, $6, $7) as apagado", [entrega, t.intento, ok, codigo, Date.now() - inicio, error, ultimo])).rows[0].apagado as boolean;
      if (a) await tx.query("select app.webhook_cancel($1, $2)", [entrega, "el webhook se apagó"]);
      return a;
    });
    if (apagado) {
      const nombre = await withActor(pool, { userId: t.userId }, async (tx) => ((await tx.query("select nombre from webhook_endpoints where id = $1", [o.out_endpoint])).rows[0]?.nombre as string | undefined) ?? "un webhook");
      await config.avisar?.(t, `webhook-apagado:${o.out_endpoint}`, { titulo: "Un webhook se apagó", cuerpo: `«${nombre.slice(0, 60)}» falló diez veces seguidas y dejó de mandar. Revísalo en Integraciones.`, ruta: "/integraciones" }).catch(() => {});
    }
    // un fallo no final se reintenta con el retroceso de la cola; uno final queda a la vista en las entregas
    if (!ok && !ultimo && !apagado) throw new Error(error!);
  }

  return { webhook_leer: leer, webhook: enviar };
}
