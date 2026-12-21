import { DomainError } from "@nodo/core";
import { type Pool } from "@nodo/db";
import { iniciarAutorizacion, procesarAviso, terminarAutorizacion } from "@nodo/nucleo";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

// Las dos rutas del OAuth de los conectores (la dirección de retorno es una sola para toda la instancia) y los avisos de
// los servicios. La lógica vive en `@nodo/nucleo`; aquí solo la sesión del navegador y la forma de HTTP.

export interface ConfigDeConexiones {
  pool: Pool;
  /** La sesión del navegador: su id (el `state` se ata a ella) y la persona. */
  sesion: (headers: Headers) => Promise<{ id: string; userId: string } | null>;
  /** Un contador de un minuto por clave, con su tope. */
  limite: (clave: string, tope: number) => boolean;
  ip: (c: { req: { header: (n: string) => string | undefined } }) => string | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const texto = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

function entradaDeInicio(cuerpo: unknown): { conector: string; nombre?: string; area?: string; conexion?: string; volver?: string } {
  const c = (cuerpo && typeof cuerpo === "object" ? cuerpo : {}) as Record<string, unknown>;
  const conector = texto(c.conector, 32);
  const area = texto(c.area, 36);
  const conexion = texto(c.conexion, 36);
  if (!conector || !/^[a-z][a-z0-9_]{1,31}$/.test(conector) || (area && !UUID.test(area)) || (conexion && !UUID.test(conexion))) throw new DomainError("invalido", "la petición no es válida");
  return { conector, nombre: texto(c.nombre, 40)?.trim(), area, conexion, volver: texto(c.volver, 100) };
}

export function montarConexiones(app: Hono, config: ConfigDeConexiones): void {
  // empieza la autorización: devuelve la dirección del servicio a la que la web lleva a la persona
  app.post("/api/conexiones/oauth/iniciar", async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new DomainError("invalido", "el cuerpo debe ser JSON");
    const sesion = await config.sesion(c.req.raw.headers);
    if (!sesion) throw new DomainError("sin_sesion", "hace falta iniciar sesión");
    if (!config.limite(`oauth:${sesion.userId}`, 20)) throw new DomainError("limite", "demasiados intentos: espera un momento");
    const p = entradaDeInicio(await c.req.json().catch(() => null));
    return c.json(await iniciarAutorizacion(config.pool, { userId: sesion.userId, sesion: sesion.id, ...p }));
  });

  // la vuelta del servicio: llega por una navegación del navegador, con la cookie de sesión de la persona
  app.get("/api/conexiones/oauth/retorno", async (c) => {
    const destino = (ruta: string, ok: boolean, servicio: string | null, mensaje: string) =>
      c.redirect(`${ruta}?${new URLSearchParams({ conexion: ok ? "ok" : "error", ...(servicio ? { servicio } : {}), mensaje: mensaje.slice(0, 240) })}`, 302);
    const sesion = await config.sesion(c.req.raw.headers);
    if (!sesion) return destino("/integraciones", false, null, "No hay una sesión abierta: inicia sesión en Nodo y vuelve a pulsar «Conectar».");
    if (!config.limite(`oauth-retorno:${sesion.userId}`, 20)) return destino("/integraciones", false, null, "Demasiados intentos: espera un momento.");
    const r = await terminarAutorizacion(config.pool, { userId: sesion.userId, sesion: sesion.id, consulta: new URL(c.req.url).searchParams });
    c.header("cache-control", "no-store");
    return destino(r.volver, r.ok, r.conector, r.mensaje);
  });

  // un aviso del servicio: sin cookies, se verifica por su firma; responde rápido y sin datos
  app.post("/api/conexiones/:servicio/aviso", bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: "invalido" }, 413) }), async (c) => {
    const servicio = c.req.param("servicio");
    if (!/^[a-z][a-z0-9_]{1,31}$/.test(servicio)) return c.json({ error: "no_existe" }, 404);
    // tope por dirección, antes de verificar nada: un aviso de verdad no pasa de unos cuantos por minuto, y uno falso no gasta el tope de los demás
    if (!config.limite(`aviso-ip:${servicio}:${config.ip(c) ?? "sin-ip"}`, 60)) return c.json({ error: "limite" }, 429);
    const cuerpo = await c.req.text();
    const cabeceras = Object.fromEntries([...c.req.raw.headers].map(([k, v]) => [k.toLowerCase(), v]));
    const r = await procesarAviso(config.pool, { conector: servicio, cuerpo, cabeceras });
    return c.json({ ok: r.estado === 200 }, r.estado);
  });
}
