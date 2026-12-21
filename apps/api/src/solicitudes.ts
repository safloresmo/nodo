import type { Pool } from "@nodo/db";
import type { Context, Hono } from "hono";
import { z } from "zod";

const Solicitud = z.strictObject({
  nombre: z.string().trim().min(1).max(80),
  correo: z.string().trim().max(254).pipe(z.email()),
  mensaje: z.string().trim().max(500).optional(),
});

/** La única escritura sin cuenta: pedir acceso. Responde igual si ese correo ya lo había pedido. */
export function montarSolicitudes(app: Hono, o: { pool: Pool; limite: (clave: string) => boolean; ip: (c: Context) => string | undefined }): void {
  app.post("/api/solicitudes", async (c) => {
    const e = Solicitud.safeParse(await c.req.json().catch(() => null));
    if (!e.success) return c.json({ error: "invalido", mensaje: "Revisa tu nombre y tu correo." }, 400);
    if (!o.limite(o.ip(c) ?? "sin-ip")) return c.json({ error: "limite", mensaje: "Ya mandaste varias solicitudes. Inténtalo dentro de una hora." }, 429);
    const { rows } = await o.pool.query("select app.request_access($1, $2, $3) as ok", [e.data.nombre, e.data.correo, e.data.mensaje || null]);
    if (!rows[0].ok) return c.json({ error: "limite", mensaje: "Hay muchas solicitudes sin responder. Inténtalo otro día." }, 429);
    return c.body(null, 204);
  });
}
