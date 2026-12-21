import { FOTO_MAX_BYTES, MOTIVOS_DE_FOTO, normalizarFoto } from "@nodo/core";
import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";

// La foto de cada receta del Recetario público (migración 0045, docs/adr/0015-recetario-publico.md), siempre desde este servidor.
//   GET  /api/receta/:id/foto   los bytes, solo a miembros del Recetario (con las cabeceras de las fotos de los registros)
//   POST /api/receta/:id/foto   el autor sube la foto (bytes crudos; pasa por normalizarFoto y se guarda una vez por huella)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };
/** El mismo tope por persona que las fotos de los registros (apps/worker/src/imagenes.ts). */
const TOPE_POR_PERSONA = 100 * 1024 * 1024;

export interface OpcionesRecetas {
  pool: Pool;
  sesion: (headers: Headers) => Promise<string | null>;
  limite: (clave: string, tope: number) => boolean;
  revisar?: (userId: string) => Promise<void>;
}

export function montarRecetas(app: Hono, { pool, sesion, limite, revisar }: OpcionesRecetas): void {
  const nada = (estado: number, extra: Record<string, string> = {}) => new Response(null, { status: estado, headers: { "cache-control": "no-store", ...extra } });

  app.get("/api/receta/:id/foto", async (c) => {
    const receta = c.req.param("id");
    // una llave de agente no baja fotos: eso es de la web
    if (!UUID.test(receta) || c.req.header("authorization")) return nada(404);
    const persona = await sesion(c.req.raw.headers);
    if (!persona) return nada(401);
    await revisar?.(persona);
    if (!limite(`receta-foto:${persona}`, 900)) return nada(429, { "retry-after": "60" });
    const f = (await withActor(pool, { userId: persona }, (tx) => tx.query("select * from app.receta_foto($1)", [receta]))).rows[0];
    // lo que no existe y lo que no se puede ver se dicen igual
    if (!f) return nada(404);
    const etag = `"${f.huella}"`;
    const cabeceras = {
      "content-type": f.tipo,
      "cache-control": "private, max-age=300",
      etag,
      vary: "Cookie",
      "content-security-policy": "default-src 'none'; style-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "content-disposition": `inline; filename="receta.${EXTENSION[f.tipo as string] ?? "bin"}"`,
    };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    return new Response(f.datos as Buffer<ArrayBuffer>, { headers: { ...cabeceras, "content-length": String((f.datos as Buffer).length) } });
  });

  app.post("/api/receta/:id/foto", async (c) => {
    const receta = c.req.param("id");
    if (!UUID.test(receta) || c.req.header("authorization")) return nada(404);
    const persona = await sesion(c.req.raw.headers);
    if (!persona) return nada(401);
    await revisar?.(persona);
    if (!limite(`receta-foto-subir:${persona}`, 20)) return nada(429, { "retry-after": "60" });
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const n = normalizarFoto(bytes);
    if ("motivo" in n) return c.json({ error: MOTIVOS_DE_FOTO[n.motivo] }, 400);
    const f = n.foto;
    const r = (await withActor(pool, { userId: persona }, (tx) => tx.query("select app.receta_foto_poner($1, $2, $3, $4, $5, $6) as estado", [receta, f.tipo, f.ancho, f.alto, Buffer.from(f.bytes), TOPE_POR_PERSONA]))).rows[0].estado as string;
    if (r === "ok") return c.body(null, 204);
    if (r === "cuota") return c.json({ error: "Ya usas todo el espacio de fotos que cabe por persona." }, 413);
    return nada(r === "sin_permiso" ? 403 : 404);
  });
}
