import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";

// Las fotos de los registros (campo «imagen», migración 0035, docs/adr/0014-imagenes.md), siempre desde este servidor: la web
// nunca pide nada a un tercero y su política de contenido no se abre a otros dominios. La ruta lleva el registro y el campo, no
// la huella: la base entrega los bytes solo a quien puede leer ese registro (app.can), así que una foto de un área ajena no se
// adivina ni conociendo su contenido. Lo que se baja y se comprueba lo hace el proceso de trabajos; aquí solo se lee.
//   GET  /api/imagen/:registro/:campo             los bytes (404 con «x-imagen» si no está lista)
//   GET  /api/imagen/:registro/:campo/estado      { estado, motivo, ancho, alto }
//   POST /api/imagen/:registro/:campo/reintentar  vuelve a pedirla (hace falta poder escribir en el registro)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAMPO = /^[a-z][a-z0-9_]{0,59}$/;
const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };

export interface OpcionesImagenes {
  pool: Pool;
  /** El id de la persona con sesión, o null. Una llave de agente no baja fotos: eso es de la web. */
  sesion: (headers: Headers) => Promise<string | null>;
  /** Cuenta de peticiones por clave y minuto: true si aún cabe. */
  limite: (clave: string, tope: number) => boolean;
  /** Lanza si la cuenta no puede usar nada más que lo suyo (el borrado pedido). */
  revisar?: (userId: string) => Promise<void>;
}

/** Las cabeceras de toda imagen servida: sin cookies que sirvan a otro, sin que ejecute nada aunque se abra suelta y solo para este origen; privada: depende de quien mira. */
export function cabecerasDeImagen(tipo: string, etag: string): Record<string, string> {
  return {
    "content-type": tipo,
    "cache-control": "private, max-age=300",
    etag,
    vary: "Cookie",
    "content-security-policy": "default-src 'none'; style-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "content-disposition": `inline; filename="imagen.${EXTENSION[tipo] ?? "bin"}"`,
  };
}

export function montarImagenes(app: Hono, { pool, sesion, limite, revisar }: OpcionesImagenes): void {
  const nada = (estado: number, extra: Record<string, string> = {}) => new Response(null, { status: estado, headers: { "cache-control": "no-store", ...extra } });
  const json = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

  /** La persona, o la respuesta con la que se corta. */
  const quien = async (c: { req: { raw: Request; param: (n: string) => string } }, tope: number): Promise<{ persona: string; registro: string; campo: string } | Response> => {
    const registro = c.req.param("registro");
    const campo = c.req.param("campo");
    if (!UUID.test(registro) || !CAMPO.test(campo)) return nada(404);
    const persona = await sesion(c.req.raw.headers);
    if (!persona) return nada(401);
    await revisar?.(persona);
    if (!limite(`imagen:${persona}`, tope)) return nada(429, { "retry-after": "60" });
    return { persona, registro, campo };
  };

  app.get("/api/imagen/:registro/:campo", async (c) => {
    const q = await quien(c, 900);
    if (q instanceof Response) return q;
    const actor = { userId: q.persona };
    // primero lo barato: el estado y la huella; los bytes solo si la copia del navegador ya no vale
    const e = (await withActor(pool, actor, (tx) => tx.query("select * from app.imagen_estado($1, $2)", [q.registro, q.campo]))).rows[0];
    // lo que no existe y lo que no se puede ver se dicen igual
    if (!e) return nada(404, { "x-imagen": "ninguna" });
    if (e.estado !== "lista") return nada(404, { "x-imagen": e.estado });
    const etag = `"${e.huella}"`;
    const cabeceras = cabecerasDeImagen(e.tipo, etag);
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    const f = (await withActor(pool, actor, (tx) => tx.query("select * from app.imagen_de($1, $2)", [q.registro, q.campo]))).rows[0];
    if (!f) return nada(404, { "x-imagen": "ninguna" });
    return new Response(f.datos as Buffer<ArrayBuffer>, { headers: { ...cabeceras, "content-type": f.tipo, etag: `"${f.huella}"`, "content-length": String((f.datos as Buffer).length) } });
  });

  app.get("/api/imagen/:registro/:campo/estado", async (c) => {
    const q = await quien(c, 600);
    if (q instanceof Response) return q;
    const e = (await withActor(pool, { userId: q.persona }, (tx) => tx.query("select * from app.imagen_estado($1, $2)", [q.registro, q.campo]))).rows[0];
    if (!e) return json({ estado: "ninguna", motivo: null, ancho: null, alto: null });
    return json({ estado: e.estado, motivo: e.motivo, ancho: e.ancho, alto: e.alto });
  });

  // Vista previa de un enlace (migración 0044): mismas reglas de acceso y mismas cabeceras que la foto
  app.get("/api/vista/:registro/:campo", async (c) => {
    const q = await quien(c, 900);
    if (q instanceof Response) return q;
    const e = (await withActor(pool, { userId: q.persona }, (tx) => tx.query("select * from app.vista_estado($1, $2)", [q.registro, q.campo]))).rows[0];
    if (!e) return json({ estado: "ninguna", titulo: null, sitio: null, imagen: false });
    return json({ estado: e.estado, titulo: e.titulo, sitio: e.sitio, imagen: e.huella !== null });
  });

  app.get("/api/vista/:registro/:campo/imagen", async (c) => {
    const q = await quien(c, 900);
    if (q instanceof Response) return q;
    const actor = { userId: q.persona };
    const e = (await withActor(pool, actor, (tx) => tx.query("select * from app.vista_estado($1, $2)", [q.registro, q.campo]))).rows[0];
    if (!e || e.estado !== "lista" || !e.huella) return nada(404, { "x-imagen": e?.estado ?? "ninguna" });
    const etag = `"${e.huella}"`;
    const cabeceras = cabecerasDeImagen(e.tipo, etag);
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: cabeceras });
    const f = (await withActor(pool, actor, (tx) => tx.query("select * from app.vista_imagen($1, $2)", [q.registro, q.campo]))).rows[0];
    if (!f) return nada(404, { "x-imagen": "ninguna" });
    return new Response(f.datos as Buffer<ArrayBuffer>, { headers: { ...cabeceras, "content-type": f.tipo, etag: `"${f.huella}"`, "content-length": String((f.datos as Buffer).length) } });
  });

  app.post("/api/imagen/:registro/:campo/reintentar", async (c) => {
    const q = await quien(c, 60);
    if (q instanceof Response) return q;
    const estado = (await withActor(pool, { userId: q.persona }, (tx) => tx.query("select app.imagen_reintentar($1, $2) as estado", [q.registro, q.campo]))).rows[0].estado as string;
    return json({ estado }, estado === "nada" ? 404 : 200);
  });
}
