import { type BlockData, type DashboardDef, type VistaPublica, vistaPublica } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Pool, type PublicLink, claveDeEnlaceValida, findPlantillaByToken, findPublicLinkByToken, looksLikePlantillaLink, openPublicLink, withActor } from "@nodo/db";
import { type Registry, runAction } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

// El punto público de los enlaces a un tablero: POST /e/<token>/datos da, sin sesión ni cookies, los bloques que su persona
// eligió, ya calculados. La página que los pinta es de la web (/e/<token>). Está fuera de /api/v1 y de /mcp, y el token
// no sirve en ninguno. Se calcula con la llave del enlace (solo lectura en esa área); lo que sale lo recorta
// `vistaPublica`, así que nada más que lo elegido puede salir (docs/adr/0013).

const VIDA_CACHE_MS = 30_000;
const TOPE_CACHE = 200;
const POR_MINUTO_Y_ENLACE = 60;
const POR_MINUTO_E_IP = 120;
const FALLOS_POR_MINUTO = 20;
const CLAVES_POR_MINUTO = 8;
const TOKEN = /^nodo_e_[A-Za-z0-9]{40}$/;

const CABECERAS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive", "referrer-policy": "no-referrer" };
const json = (cuerpo: object, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json; charset=utf-8", ...CABECERAS, ...extra } });
/** Un enlace falso, uno revocado, uno caducado y uno cuya persona ya no puede publicar dan exactamente esto. */
const noExiste = () => json({ error: "no_existe", mensaje: "ese enlace no existe" }, 404);

export interface OpcionesEnlaces {
  pool: Pool;
  registry: Registry;
  /** Cuenta de peticiones por clave y minuto: true si aún cabe. */
  limite: (clave: string, tope: number) => boolean;
  ip: (c: { req: { header: (n: string) => string | undefined } }) => string | undefined;
}

export function montarEnlaces(app: Hono, { pool, registry, limite, ip }: OpcionesEnlaces): void {
  // shortcut: caché en memoria de un solo proceso (≤200 vistas de pocos KB); pasar a la base si hay más de uno
  const cache = new Map<string, { hasta: number; vista: VistaPublica }>();

  async function calcular(l: PublicLink): Promise<VistaPublica | null> {
    const actor = { userId: l.userId, keyId: l.keyId };
    try {
      const modulo = (await withActor(pool, actor, (tx) => tx.query("select a.module from dashboards d join areas a on a.id = d.area_id where d.id = $1", [l.dashboardId]))).rows[0]?.module as string | undefined;
      if (!modulo) return null;
      const propia = `${modulo}.ver_tablero_${modulo}`;
      const accion = registry.has(propia) ? propia : "nucleo.ver_tablero";
      // el tablero se calcula con el mismo código que la web, pero como la llave del enlace: lee lo que ella alcanza
      const r = (await runAction(pool, registry, actor, accion, { tablero: l.dashboardId })) as { definicion: DashboardDef; datos: Record<string, BlockData> };
      return vistaPublica(l.titulo, r.definicion, r.datos, l.bloques, { montos: l.montos, autores: l.autores });
    } catch (error) {
      // la persona perdió el área o el tablero: el enlace se comporta como uno que no existe
      if (error instanceof DomainError && (error.code === "no_existe" || error.code === "sin_permiso")) return null;
      throw error;
    }
  }

  app.post("/e/:token/datos", bodyLimit({ maxSize: 2048, onError: () => noExiste() }), async (c) => {
    const quien = ip(c);
    const token = c.req.param("token");
    const l = TOKEN.test(token) ? await findPublicLinkByToken(pool, token) : null;
    if (!l) {
      // adivinar sale caro: pasados 20 intentos fallidos por minuto desde una dirección, ni siquiera se contesta lo de siempre
      if (!limite(`e-falla:${quien ?? "sin-ip"}`, FALLOS_POR_MINUTO)) return json({ error: "limite", mensaje: "demasiados intentos: espera un momento" }, 429, { "retry-after": "60" });
      return noExiste();
    }
    if (!limite(`e:${l.linkId}`, POR_MINUTO_Y_ENLACE) || (quien && !limite(`e-ip:${quien}`, POR_MINUTO_E_IP))) {
      return json({ error: "limite", mensaje: "este enlace admite pocas lecturas por minuto: espera un momento" }, 429, { "retry-after": "60" });
    }
    const cuerpo = (await c.req.json().catch(() => ({}))) as { clave?: unknown; abierta?: unknown };
    if (l.clave) {
      const clave = typeof cuerpo.clave === "string" ? cuerpo.clave.slice(0, 64) : "";
      if (!clave) return json({ error: "clave", mensaje: "este enlace pide una contraseña" }, 401);
      if (!limite(`e-clave:${l.linkId}:${quien ?? "sin-ip"}`, CLAVES_POR_MINUTO)) return json({ error: "limite", mensaje: "demasiados intentos con la contraseña: espera un momento" }, 429, { "retry-after": "60" });
      if (!(await claveDeEnlaceValida(clave, l.clave))) return json({ error: "clave", mensaje: "la contraseña no es correcta" }, 401);
    }
    let e = cache.get(l.linkId);
    if (!e || e.hasta <= Date.now()) {
      const vista = await calcular(l);
      if (!vista) return noExiste();
      if (cache.size >= TOPE_CACHE) for (const [k, v] of cache) if (v.hasta <= Date.now() || cache.size >= TOPE_CACHE) cache.delete(k);
      e = { hasta: Date.now() + VIDA_CACHE_MS, vista };
      cache.set(l.linkId, e);
    }
    if (cuerpo.abierta === true) await openPublicLink(pool, l.linkId);
    return json(e.vista);
  });

  // La vista previa de una plantilla compartida (/p/<token>): solo nombres y tipos de la estructura, congelada al crear el
  // enlace. Sin llave, sin sesión y sin leer el área; la fila trae la vista ya recortada.
  app.post("/p/:token/datos", bodyLimit({ maxSize: 512, onError: () => noExiste() }), async (c) => {
    const quien = ip(c);
    const token = c.req.param("token");
    if (!limite(`p-ip:${quien ?? "sin-ip"}`, POR_MINUTO_E_IP)) return json({ error: "limite", mensaje: "demasiadas lecturas: espera un momento" }, 429, { "retry-after": "60" });
    const cuerpo = (await c.req.json().catch(() => ({}))) as { abierta?: unknown };
    const p = looksLikePlantillaLink(token) ? await findPlantillaByToken(pool, token, cuerpo.abierta === true) : null;
    if (!p) {
      if (!limite(`p-falla:${quien ?? "sin-ip"}`, FALLOS_POR_MINUTO)) return json({ error: "limite", mensaje: "demasiados intentos: espera un momento" }, 429, { "retry-after": "60" });
      return noExiste();
    }
    return json({ titulo: p.titulo, vista: p.vista, instalaciones: p.instalaciones, creado: p.creado });
  });
}
