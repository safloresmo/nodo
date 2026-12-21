import { createHash } from "node:crypto";
import { validarFotoDePerfil } from "@nodo/core";
import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";

export function montarPerfil(app: Hono, o: { pool: Pool; sesion: (h: Headers) => Promise<string | null>; limite: (k: string, n: number) => boolean; revisar?: (id: string) => Promise<void> }) {
  const no = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });
  app.put("/api/perfil/foto", async c => {
    if (c.req.header("authorization")) return no(401);
    const id = await o.sesion(c.req.raw.headers);
    if (!id) return no(401);
    await o.revisar?.(id);
    if (!o.limite(`perfil:${id}`, 20)) return no(429);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const validacion = validarFotoDePerfil(bytes);
    if ("error" in validacion) return c.json({ error: validacion.error }, 400);
    const huella = createHash("sha256").update(bytes).digest("hex");
    const r = (await withActor(o.pool, { userId: id }, tx => tx.query("select app.foto_perfil_cambiar($1,$2,$3) as estado", [validacion.tipo, huella, Buffer.from(bytes)]))).rows[0].estado;
    return r === "limite" ? c.json({ error: "Solo puedes cambiar o quitar tu foto una vez por hora." }, 429) : c.body(null, 204);
  });
  app.delete("/api/perfil/foto", async c => {
    if (c.req.header("authorization")) return no(401);
    const id = await o.sesion(c.req.raw.headers);
    if (!id) return no(401);
    await o.revisar?.(id);
    if (!o.limite(`perfil:${id}`, 20)) return no(429);
    const r = (await withActor(o.pool, { userId: id }, tx => tx.query("select app.foto_perfil_quitar() as estado"))).rows[0].estado;
    return r === "limite" ? c.json({ error: "Solo puedes cambiar o quitar tu foto una vez por hora." }, 429) : c.body(null, 204);
  });
  app.get("/api/perfil/:usuario/foto", async c => {
    if (c.req.header("authorization")) return no(404);
    const id = await o.sesion(c.req.raw.headers);
    const usuario = c.req.param("usuario");
    if (!id || !/^[0-9a-f-]{36}$/i.test(usuario)) return no(404);
    const f = (await withActor(o.pool, { userId: id }, tx => tx.query("select * from app.foto_perfil_de($1)", [usuario]))).rows[0];
    if (!f) return no(404);
    const etag = `"${f.huella}"`;
    const headers = { "content-type": f.tipo, "cache-control": "private, max-age=60", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", "content-security-policy": "default-src 'none'; sandbox", etag, vary: "Cookie" };
    if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(f.datos as Buffer<ArrayBuffer>, { headers });
  });
}
