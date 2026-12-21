import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import { politicaDeContenido } from "./politica.ts";

const INMUTABLE = "public, max-age=31536000, immutable";

/**
 * Sirve la web compilada: sus archivos y, para cualquier otra ruta que no sea de la API,
 * `index.html` (es una aplicación de una sola página). Devuelve false si `dir` no existe.
 * Lo de `/assets/` lleva huella en el nombre, así que se puede guardar para siempre; `index.html` no.
 */
export function serveWeb(app: Hono, dir: string): boolean {
  if (!existsSync(dir)) return false;
  // hashes de los guiones en línea de index.html, para la política de contenido
  const guiones = [...readFileSync(join(dir, "index.html"), "utf8").matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => createHash("sha256").update(m[1]!).digest("base64"));
  const archivo = serveStatic({ root: dir });
  const indice = serveStatic({ root: dir, path: "index.html" });
  const deLaApi = (ruta: string) => ruta === "/estado" || ruta === "/mcp" || ruta.startsWith("/mcp/") || ruta.startsWith("/w/") || ruta.startsWith("/api/") || ruta.startsWith("/.well-known/");

  app.use("/assets/*", async (c, next) => {
    const res = await archivo(c, next);
    if (res?.ok) res.headers.set("cache-control", INMUTABLE);
    return res;
  });
  app.get("*", async (c, next) => {
    if (deLaApi(c.req.path) || c.req.path.startsWith("/assets/")) return next();
    // sin archivo con ese nombre, la ruta es de la aplicación: index.html
    const hallado = await archivo(c, async () => {});
    // un archivo que no existe (un icono, un mapa de fuentes) es 404: devolver la página confunde a quien lo pide
    if (!hallado && /\.[a-z0-9]{2,5}$/i.test(c.req.path)) return c.notFound();
    const res = hallado ?? (await indice(c, next));
    if (res?.ok) {
      res.headers.set("cache-control", "no-cache");
      res.headers.set("content-security-policy", politicaDeContenido(guiones));
    }
    return res;
  });
  return true;
}
