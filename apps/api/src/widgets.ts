import { createHash } from "node:crypto";
import { type BlockData, type WidgetView, widgetTexto, widgetView } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Pool, type WidgetLink, findWidgetByToken, withActor } from "@nodo/db";
import { type Registry, runAction } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { widgetIcs } from "./ics.ts";
import { guionScriptable } from "./scriptable.ts";

// El punto público de los widgets: /w/<token>.json, .txt y .ics, solo lectura y de un solo bloque, y el guion de Scriptable.
// Está fuera de /api/v1 y de /mcp, y el token del widget no sirve en ninguno de los dos.

const VIDA_CACHE_MS = 60_000;
const TOPE_CACHE = 200;
const POR_MINUTO = 30;
const NO_EXISTE = { error: "no_existe", mensaje: "ese widget no existe" };

interface Entrada {
  hasta: number;
  json: string;
  txt: string;
  /** El calendario, o el código con que se responde si el bloque no puede darlo. */
  ics: string | 400 | 503;
}

export interface OpcionesWidgets {
  pool: Pool;
  registry: Registry;
  /** Cuenta de peticiones por clave y minuto: true si aún cabe. */
  limite: (clave: string, tope: number) => boolean;
  ip: (c: { req: { header: (n: string) => string | undefined } }) => string | undefined;
}

export function montarWidgets(app: Hono, { pool, registry, limite, ip }: OpcionesWidgets): void {
  // shortcut: caché en memoria de un solo proceso (≤200 entradas de pocos KB); pasar a la base si hay más de uno
  const cache = new Map<string, Entrada>();

  async function calcular(w: WidgetLink): Promise<{ vista: WidgetView; datos: BlockData | null }> {
    const actor = { userId: w.userId, keyId: w.keyId };
    let datos: BlockData | null = null;
    let abrir: string | null = null;
    let zona: string | null = null;
    let sensible = false;
    try {
      const fila = (await withActor(pool, actor, (tx) => tx.query("select a.module, a.id as area_id, (select timezone from profiles where user_id = app.user_id()) as zona from dashboards d join areas a on a.id = d.area_id where d.id = $1", [w.dashboardId]))).rows[0];
      const modulo = fila?.module;
      zona = fila?.zona ?? null;
      // lo de Salud (medicinas, citas, hábitos, medidas) no se enseña en la pantalla de bloqueo sin que el enlace lo pida
      sensible = modulo === "salud";
      if (!modulo) datos = { estado: "sin_acceso" };
      else {
        // el tablero se calcula con el mismo código que la web, pero como la llave del widget: lee lo que ella alcanza
        // shortcut: calcula el tablero entero y se queda con un bloque; la caché de 60 s lo hace barato, afinar si un tablero pesa
        const propia = `${modulo}.ver_tablero_${modulo}`;
        // la acción propia del módulo, si la tiene: es de «leer» y del área del tablero, así que la llave no alcanza más que antes
        const accion = registry.has(propia) ? propia : "nucleo.ver_tablero";
        const r = (await runAction(pool, registry, actor, accion, { tablero: w.dashboardId })) as { datos: Record<string, BlockData> };
        datos = r.datos[w.blockId] ?? null;
        abrir = `/a/${fila.area_id}/${w.dashboardId}`;
      }
    } catch (error) {
      // la persona perdió el área o el tablero: el widget solo dice que no hay acceso
      if (!(error instanceof DomainError && (error.code === "no_existe" || error.code === "sin_permiso"))) throw error;
      datos = { estado: "sin_acceso" };
    }
    return { vista: widgetView(w.nombre, w.area, datos, new Date(), datos?.estado === "ok" ? abrir : null, new Intl.DateTimeFormat("en-CA", { timeZone: zona ?? "UTC" }).format(new Date()), sensible), datos };
  }

  const noExiste = () => new Response(JSON.stringify(NO_EXISTE), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });

  // el guion es el mismo para todos y no lleva ningún enlace: se sirve sin token, y el cargador lo revisa en cada corrida
  app.get("/w/scriptable.js", (c) => {
    const cuerpo = guionScriptable();
    const etag = `"${createHash("sha1").update(cuerpo).digest("base64url").slice(0, 20)}"`;
    const cabeceras = {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-cache",
      etag,
      // no es una página: que ningún navegador la corra ni la use de otra forma
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    return new Response(cuerpo, { headers: cabeceras });
  });

  app.get("/w/:archivo", async (c) => {
    const m = c.req.param("archivo").match(/^(nodo_w_[A-Za-z0-9]{40})\.(json|txt|ics)$/);
    const w = m ? await findWidgetByToken(pool, m[1]!) : null;
    if (!m || !w) {
      // un token falso, uno revocado y uno caducado dan la misma respuesta; adivinar sale caro
      if (!limite(`w-falla:${ip(c) ?? "sin-ip"}`, 20)) return c.json({ error: "limite", mensaje: "demasiados intentos: espera un momento" }, 429, { "retry-after": "60" });
      return noExiste();
    }
    if (!limite(`w:${w.widgetId}`, POR_MINUTO)) return c.json({ error: "limite", mensaje: "este widget admite 30 lecturas por minuto" }, 429, { "retry-after": "60" });

    let e = cache.get(w.widgetId);
    if (!e || e.hasta <= Date.now()) {
      const { vista, datos } = await calcular(w);
      if (cache.size >= TOPE_CACHE) for (const [k, v] of cache) if (v.hasta <= Date.now() || cache.size >= TOPE_CACHE) cache.delete(k);
      const ics = datos?.estado === "ok" ? (datos.tipo === "calendario" ? widgetIcs(w.nombre, w.widgetId, datos) : 400) : 503;
      e = { hasta: Date.now() + VIDA_CACHE_MS, json: JSON.stringify(vista), txt: widgetTexto(vista), ics };
      cache.set(w.widgetId, e);
    }
    // un calendario suscrito que falla una vez conserva sus eventos: por eso el error es 503 y no un calendario vacío
    if (m[2] === "ics" && typeof e.ics === "number") {
      const mensaje = e.ics === 400 ? "este widget no es un calendario" : "no se pudo leer el calendario ahora";
      return c.json({ error: e.ics === 400 ? "invalido" : "no_disponible", mensaje }, e.ics, { "cache-control": "no-store", ...(e.ics === 503 ? { "retry-after": "300" } : {}) });
    }
    const cuerpo = m[2] === "json" ? e.json : m[2] === "txt" ? e.txt : (e.ics as string);
    const etag = `"${createHash("sha1").update(cuerpo).digest("base64url").slice(0, 20)}"`;
    const cabeceras = {
      "content-type": { json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", ics: "text/calendar; charset=utf-8" }[m[2]!]!,
      // «private»: el enlace es un secreto y ninguna caché compartida debe guardarlo
      "cache-control": m[2] === "ics" ? "private, max-age=900" : "private, max-age=60",
      etag,
      "x-robots-tag": "noindex",
    };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    return new Response(cuerpo, { headers: cabeceras });
  });
}
