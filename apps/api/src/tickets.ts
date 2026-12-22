import { FOTO_MAX_BYTES, MOTIVOS_DE_FOTO, normalizarFoto } from "@nodo/core";
import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";
import { cabecerasDeImagen } from "./imagenes.ts";

// La foto del ticket de un movimiento de Finanzas (migración 0054, docs/adr/0014-imagenes.md), siempre desde este servidor.
//   GET    /api/ticket/:registro         los bytes (solo a quien puede leer el movimiento)
//   GET    /api/ticket/:registro/estado  { hay, huella, ancho, alto }
//   POST   /api/ticket/:registro         sube o cambia la foto (bytes crudos; pasa por normalizarFoto, que quita EXIF y ubicación)
//   DELETE /api/ticket/:registro         la quita
// Una llave de agente no entra: es cosa de la web.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** El mismo tope por persona que las demás fotos (apps/worker/src/imagenes.ts). */
const TOPE_POR_PERSONA = 100 * 1024 * 1024;

export interface OpcionesTickets {
  pool: Pool;
  sesion: (headers: Headers) => Promise<string | null>;
  limite: (clave: string, tope: number) => boolean;
  revisar?: (userId: string) => Promise<void>;
}

export function montarTickets(app: Hono, { pool, sesion, limite, revisar }: OpcionesTickets): void {
  const nada = (estado: number, extra: Record<string, string> = {}) => new Response(null, { status: estado, headers: { "cache-control": "no-store", ...extra } });
  const json = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

  /** La persona, o la respuesta con la que se corta. */
  const quien = async (c: { req: { raw: Request; param: (n: string) => string; header: (n: string) => string | undefined } }, clave: string, tope: number): Promise<{ persona: string; registro: string } | Response> => {
    const registro = c.req.param("registro");
    if (!UUID.test(registro) || c.req.header("authorization")) return nada(404);
    const persona = await sesion(c.req.raw.headers);
    if (!persona) return nada(401);
    await revisar?.(persona);
    if (!limite(`${clave}:${persona}`, tope)) return nada(429, { "retry-after": "60" });
    return { persona, registro };
  };

  app.get("/api/ticket/:registro", async (c) => {
    const q = await quien(c, "ticket", 900);
    if (q instanceof Response) return q;
    const actor = { userId: q.persona };
    // lo que no existe y lo que no se puede ver se dicen igual
    const e = (await withActor(pool, actor, (tx) => tx.query("select * from app.ticket_estado($1)", [q.registro]))).rows[0];
    if (!e) return nada(404);
    const etag = `"${e.huella}"`;
    const cabeceras = cabecerasDeImagen(e.tipo, etag);
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    const f = (await withActor(pool, actor, (tx) => tx.query("select * from app.ticket_de($1)", [q.registro]))).rows[0];
    if (!f) return nada(404);
    return new Response(f.datos as Buffer<ArrayBuffer>, { headers: { ...cabeceras, "content-type": f.tipo, etag: `"${f.huella}"`, "content-length": String((f.datos as Buffer).length) } });
  });

  app.get("/api/ticket/:registro/estado", async (c) => {
    const q = await quien(c, "ticket", 600);
    if (q instanceof Response) return q;
    const e = (await withActor(pool, { userId: q.persona }, (tx) => tx.query("select * from app.ticket_estado($1)", [q.registro]))).rows[0];
    return json(e ? { hay: true, huella: e.huella, ancho: e.ancho, alto: e.alto } : { hay: false, huella: null, ancho: null, alto: null });
  });

  app.post("/api/ticket/:registro", async (c) => {
    const q = await quien(c, "ticket-subir", 20);
    if (q instanceof Response) return q;
    const n = normalizarFoto(new Uint8Array(await c.req.arrayBuffer()));
    if ("motivo" in n) return c.json({ error: MOTIVOS_DE_FOTO[n.motivo] }, 400);
    const f = n.foto;
    const r = (await withActor(pool, { userId: q.persona }, (tx) => tx.query("select app.ticket_poner($1, $2, $3, $4, $5, $6) as estado", [q.registro, f.tipo, f.ancho, f.alto, Buffer.from(f.bytes), TOPE_POR_PERSONA]))).rows[0].estado as string;
    if (r === "ok") return c.body(null, 204);
    if (r === "cuota") return c.json({ error: "Ya usas todo el espacio de fotos que cabe por persona." }, 413);
    return nada(r === "sin_permiso" ? 403 : 404);
  });

  app.delete("/api/ticket/:registro", async (c) => {
    const q = await quien(c, "ticket-quitar", 60);
    if (q instanceof Response) return q;
    const quitado = (await withActor(pool, { userId: q.persona }, (tx) => tx.query("select app.ticket_quitar($1) as ok", [q.registro]))).rows[0].ok as boolean;
    return quitado ? c.body(null, 204) : nada(404);
  });
}
