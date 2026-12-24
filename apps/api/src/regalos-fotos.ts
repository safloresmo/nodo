import { FOTO_MAX_BYTES, MOTIVOS_DE_FOTO, normalizarFoto } from "@nodo/core";
import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";
import { cabecerasDeImagen } from "./imagenes.ts";

// La foto de una persona o de una idea de «Para regalar» (migración 0064) y la de un día de «Recuerdos» (0090), siempre desde este
// servidor y solo para quien la puso.
//   GET    /api/regalo-foto/:ref   los bytes
//   POST   /api/regalo-foto/:ref   sube o cambia la foto (bytes crudos; pasa por normalizarFoto, que quita EXIF y ubicación)
//   DELETE /api/regalo-foto/:ref   la quita
// Una llave de agente no entra: la base tampoco se lo permitiría. Lo que no existe y lo que es de otra persona se dicen igual (404).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOPE_POR_PERSONA = 100 * 1024 * 1024;

export interface OpcionesRegalosFotos {
  /** Qué foto es: «regalo» (por omisión) o «recuerdo». Fija la ruta `/api/<qué>-foto/:ref` y las funciones `app.<qué>_foto_*` de la base. */
  que?: "regalo" | "recuerdo";
  pool: Pool;
  sesion: (headers: Headers) => Promise<string | null>;
  limite: (clave: string, tope: number) => boolean;
  revisar?: (userId: string) => Promise<void>;
}

export function montarRegalosFotos(app: Hono, { que = "regalo", pool, sesion, limite, revisar }: OpcionesRegalosFotos): void {
  const ruta = que === "recuerdo" ? "/api/recuerdo-foto/:ref" : "/api/regalo-foto/:ref";
  const clave = `${que}-foto`;
  const nada = (estado: number, extra: Record<string, string> = {}) => new Response(null, { status: estado, headers: { "cache-control": "no-store", ...extra } });

  const quien = async (c: { req: { raw: Request; param: (n: string) => string; header: (n: string) => string | undefined } }, clave: string, tope: number): Promise<{ persona: string; ref: string } | Response> => {
    const ref = c.req.param("ref");
    if (!UUID.test(ref) || c.req.header("authorization")) return nada(404);
    const persona = await sesion(c.req.raw.headers);
    if (!persona) return nada(401);
    await revisar?.(persona);
    if (!limite(`${clave}:${persona}`, tope)) return nada(429, { "retry-after": "60" });
    return { persona, ref };
  };

  app.get(ruta, async (c) => {
    const q = await quien(c, clave, 900);
    if (q instanceof Response) return q;
    const f = (await withActor(pool, { userId: q.persona }, (tx) => tx.query(`select * from app.${que}_foto_de($1)`, [q.ref]))).rows[0];
    if (!f) return nada(404);
    const etag = `"${f.huella}"`;
    const cabeceras = cabecerasDeImagen(f.tipo, etag);
    // privada y corta: la foto de un regalo no debe quedar en una caché compartida
    cabeceras["cache-control"] = "private, no-cache";
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    return new Response(f.datos as Buffer<ArrayBuffer>, { headers: { ...cabeceras, "content-length": String((f.datos as Buffer).length) } });
  });

  app.post(ruta, async (c) => {
    const q = await quien(c, `${clave}-subir`, 20);
    if (q instanceof Response) return q;
    const n = normalizarFoto(new Uint8Array(await c.req.arrayBuffer()));
    if ("motivo" in n) return c.json({ error: MOTIVOS_DE_FOTO[n.motivo] }, 400);
    const f = n.foto;
    const r = (await withActor(pool, { userId: q.persona }, (tx) => tx.query(`select app.${que}_foto_poner($1, $2, $3, $4, $5, $6) as estado`, [q.ref, f.tipo, f.ancho, f.alto, Buffer.from(f.bytes), TOPE_POR_PERSONA]))).rows[0].estado as string;
    if (r === "ok") return c.body(null, 204);
    if (r === "cuota") return c.json({ error: "Ya usas todo el espacio de fotos que cabe por persona." }, 413);
    return nada(404);
  });

  app.delete(ruta, async (c) => {
    const q = await quien(c, `${clave}-quitar`, 60);
    if (q instanceof Response) return q;
    const quitado = (await withActor(pool, { userId: q.persona }, (tx) => tx.query(`select app.${que}_foto_quitar($1) as ok`, [q.ref]))).rows[0].ok as boolean;
    return quitado ? c.body(null, 204) : nada(404);
  });
}
