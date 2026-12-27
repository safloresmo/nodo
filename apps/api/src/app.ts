import { DomainError, type ErrorCode, FOTO_MAX_BYTES } from "@nodo/core";
import { type Actor, type Pool, findKeyByToken, findOAuthKey, looksLikeKey } from "@nodo/db";
import { requireMcpAuth } from "@better-auth/mcp";
import { conActor, crearServidorMcp } from "@nodo/mcp";
import { guiaAuto } from "@nodo/auto";
import { guiaViajes } from "@nodo/viajes";
import { guiaEstudio } from "@nodo/estudio";
import { guiaMascotas } from "@nodo/mascotas";
import { guiaPersonas } from "@nodo/personas";
import { guiaRecuerdos } from "@nodo/recuerdos";
import { guiaVer } from "@nodo/ver";
import { guiaCasa } from "@nodo/casa";
import { guiaDeseados } from "@nodo/deseados";
import { guiaRecetario } from "@nodo/recetario";
import { guiaImpuestos } from "@nodo/impuestos";
import { guiaProyectos } from "@nodo/proyectos";
import { guiaFinanzas } from "@nodo/finanzas";
import { finanzasDeInicio } from "./finanzas-de-inicio.ts";
import { guiaSalud } from "@nodo/salud";
import { guiaTrabajo } from "@nodo/trabajo";
import { instrucciones, temas } from "@nodo/nucleo";
import { type ActionDef, type Registry, runAction } from "@nodo/plugin-sdk";
import type { AlmacenDeExportaciones } from "@nodo/worker";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { csrf } from "hono/csrf";
import { secureHeaders } from "hono/secure-headers";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { type Auth, RUTA_CONSENTIMIENTO, RUTA_ENTRAR, recursoMcp } from "./auth.ts";
import { montarCambios } from "./cambios.ts";
import { montarAmigos } from "./amigos.ts";
import { montarEnlaces } from "./enlaces.ts";
import { montarConexiones } from "./conexiones.ts";
import { guardiaDeCuenta, montarDescargas } from "./cuenta.ts";
import { montarImagenes } from "./imagenes.ts";
import { montarConsultas } from "./consultas.ts";
import { montarLogos } from "./logos.ts";
import { montarPerfil } from "./perfil.ts";
import { montarRecetas } from "./recetas.ts";
import { montarRegalosFotos } from "./regalos-fotos.ts";
import { montarTickets } from "./tickets.ts";
import { montarSolicitudes } from "./solicitudes.ts";
import { politicaDeContenido } from "./politica.ts";
import { openapi } from "./openapi.ts";
import { decirDeError, esRutaDeVoz } from "./voz.ts";
import { montarWidgets } from "./widgets.ts";

export interface AppConfig {
  pool: Pool;
  auth: Auth;
  registry: Registry;
  /** Origen de la web. Lo que llegue de otro origen con cuerpo de formulario se rechaza. */
  origin: string;
  /** Acciones por minuto, por cuenta y por llave. */
  /** Apaga el área de Finanzas que toda cuenta trae de inicio (las pruebas que cuentan áreas). */
  sinFinanzasDeInicio?: boolean;
  maxPerMinute?: number;
  /** Cada cuánto se manda un latido en /api/v1/cambios y cuántas pantallas abiertas admite por persona (pruebas). */
  cambiosLatidoMs?: number;
  cambiosPorPersona?: number;
  /** El reloj de las acciones y de los topes por minuto; las pruebas lo fijan o lo adelantan. */
  ahora?: () => Date;
  /** Cabecera con la IP real del cliente (la del proxy de delante); sin ella, los intentos con llave mala cuentan todos juntos. */
  ipHeader?: string;
  /** Escribe una línea por petición (método, ruta sin parámetros, estado, ms). */
  registro?: boolean;
  /** Cuántos trabajos en segundo plano esperan y cuántos fallaron; sale en /estado, sin datos de nadie. */
  trabajos?: () => Promise<{ pendientes: number; fallidos: number }>;
  /** Horas desde el último respaldo (el latido que deja respaldo.sh); null si no hay latido. Más de 13 h vuelve /estado «ok: false». */
  respaldo?: () => Promise<number | null>;
  /** Horas desde la última copia fuera del servidor; null si no se exige (no hay configuración remota o aún no pasa un respaldo). */
  respaldoRemoto?: () => Promise<number | null>;
  /** Dónde están los archivos de exportación; sin esto no se pueden bajar. */
  exportaciones?: AlmacenDeExportaciones;
  /** Quién responde por esta instancia, para el aviso de privacidad; sin él, la página dice que aún no se configuró. */
  responsable?: { nombre: string; correo: string } | null;
  /** Al eliminar una conexión OAuth: quita sus tokens y consentimiento, y el cliente registrado si ya no le queda ninguna (viven en el esquema auth). */
  olvidarCliente?: (usuario: string, cliente: string, borrarCliente: boolean) => Promise<void>;
}

/** Páginas de asistentes y herramientas locales que pueden llamar a /mcp desde un navegador (con una llave o un token, nunca con cookie). */
const ORIGENES_DE_CLIENTES = new Set(["https://claude.ai", "https://claude.com", "https://chatgpt.com", "https://chat.openai.com"]);
/** Las rutas de la web que atienden una autorización de OAuth. */
const PAGINAS_DE_OAUTH = new Set([RUTA_ENTRAR, RUTA_CONSENTIMIENTO]);
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const origenDeCliente = (origen: string): boolean => ORIGENES_DE_CLIENTES.has(origen) || LOCAL.test(origen);

/** Topes del cuerpo: el de acciones y MCP deja pasar `crear_registros` (32 000 caracteres) con holgura. */
const TOPE_AUTH = 64 * 1024;
const TOPE_CUERPO = 1024 * 1024;

const STATUS: Record<ErrorCode, ContentfulStatusCode> = {
  invalido: 400,
  sin_sesion: 401,
  sin_permiso: 403,
  no_existe: 404,
  conflicto: 409,
  repetido: 409,
  limite: 429,
  no_disponible: 503,
};

interface Limitador {
  (key: string, now?: number): boolean;
  /** Segundos que faltan para que se abra la ventana de esta clave; 0 si no hay una abierta. */
  faltan(key: string, now?: number): number;
}

// Los segundos no van en `detalle`: ese campo sale en el JSON y no forma parte del contrato.
const esperaDeTope = new WeakMap<DomainError, number>();
function topeDeVentana(mensaje: string, segundos: number): DomainError {
  const error = new DomainError("limite", mensaje);
  esperaDeTope.set(error, Math.max(1, Math.ceil(segundos)));
  return error;
}

// shortcut: cuenta en memoria de un solo proceso; pasar a la base cuando haya más de uno
function limiter(max: number, windowMs = 60_000): Limitador {
  const hits = new Map<string, { count: number; until: number }>();
  const fn = (key: string, now = Date.now()): boolean => {
    const hit = hits.get(key);
    if (!hit || hit.until <= now) {
      if (hits.size > 1000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
      hits.set(key, { count: 1, until: now + windowMs });
      return true;
    }
    return ++hit.count <= max;
  };
  fn.faltan = (key: string, now = Date.now()): number => {
    const hit = hits.get(key);
    if (!hit || hit.until <= now) return 0;
    return Math.max(1, Math.ceil((hit.until - now) / 1000));
  };
  return fn;
}

/** La respuesta 429 de la librería, con el cuerpo del resto de la API, `Retry-After` y un mensaje que dice cuánto esperar. */
async function limiteDeAuth(res: Response): Promise<Response> {
  const propio = (await res.clone().json().catch(() => null)) as { code?: string; message?: string } | null;
  const segundos = Number(res.headers.get("x-retry-after")) || (propio?.code === "limite" ? 3600 : 60);
  const cuando = segundos < 90 ? `${segundos} segundos` : `${Math.ceil(segundos / 60)} minutos`;
  const mensaje = propio?.code === "limite" ? propio.message : `Demasiados intentos. Espera ${cuando} y vuelve a probar.`;
  return new Response(JSON.stringify({ error: "limite", code: "limite", mensaje, message: mensaje }), {
    status: 429,
    headers: { "content-type": "application/json", "retry-after": String(segundos) },
  });
}

/** El texto de una cabecera `Authorization: Bearer …`; null si no hay. Una llave de Nodo también se acepta sin «Bearer», pegada a él o con él repetido: se copia a mano en un teléfono. */
const bearer = (header: string | undefined): string | null => header?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? header?.match(/^(?:Bearer\s*)*(nodo_[A-Za-z0-9_-]+)$/i)?.[1] ?? null;

export function createApp(config: AppConfig): Hono {
  const app = new Hono();
  const ahora = (): number => config.ahora?.().getTime() ?? Date.now();
  const allowed = limiter(config.maxPerMinute ?? 120);
  // una persona navegando hace muchas lecturas por pantalla; una llave de agente conserva el tope estricto
  const allowedSession = limiter(config.maxPerMinute ?? 600);
  // shortcut: un limitador por cada tope distinto de «porMinuto»; son pocos
  const porAccion = new Map<number, Limitador>();
  const badKeys = limiter(20);

  /** Cuota general por cuenta o llave y, si la acción lo declara, la suya propia. */
  const limitar = (actor: Actor, action: ActionDef): void => {
    const t = ahora();
    const quien = actor.keyId ? `llave:${actor.keyId}` : actor.userId;
    const general = actor.keyId ? allowed : allowedSession;
    if (!general(quien, t)) throw topeDeVentana("demasiadas acciones en un minuto: espera un momento", general.faltan(quien, t));
    if (action.porMinuto) {
      if (!porAccion.has(action.porMinuto)) porAccion.set(action.porMinuto, limiter(action.porMinuto));
      const propio = porAccion.get(action.porMinuto)!;
      const clave = `${quien}:${action.id}`;
      if (!propio(clave, t)) throw topeDeVentana(`«${action.id.split(".")[1]}» admite ${action.porMinuto} llamadas por minuto: espera un momento`, propio.faltan(clave, t));
    }
  };

  /** La llave de la cabecera, o null si no hay cabecera; una llave mala es sin_sesion y cuenta contra la IP. */
  const actorDeLlave = async (header: string | undefined, ip: string | undefined): Promise<Actor | null> => {
    const token = bearer(header);
    if (token === null) return null;
    const found = await findKeyByToken(config.pool, token);
    if (!found) {
      const t = ahora();
      const clave = ip ?? "sin-ip";
      if (!badKeys(clave, t)) throw topeDeVentana("demasiados intentos con una llave que no sirve: espera un momento", badKeys.faltan(clave, t));
      throw new DomainError("sin_sesion", "la llave no existe, caducó o se revocó");
    }
    return { userId: found.userId, keyId: found.keyId };
  };
  const ipDe = (c: { req: { header: (n: string) => string | undefined } }) => (config.ipHeader ? c.req.header(config.ipHeader) : undefined);
  const mcp = crearServidorMcp({ pool: config.pool, registry: config.registry, instrucciones, temas: { ...temas, finanzas: guiaFinanzas, salud: guiaSalud, casa: guiaCasa, trabajo: guiaTrabajo, proyectos: guiaProyectos, deseados: guiaDeseados, recetario: guiaRecetario, impuestos: guiaImpuestos, auto: guiaAuto, viajes: guiaViajes, mascotas: guiaMascotas, estudio: guiaEstudio, personas: guiaPersonas, recuerdos: guiaRecuerdos, ver: guiaVer }, limitar });

  if (config.registro) {
    app.use(async (c, next) => {
      const inicio = Date.now();
      await next();
      // el token de un widget va en la ruta (y alguien puede pegar una llave tras /mcp/): no se escribe
      const etiqueta = /^\/api\/auth\/(sign-in|sign-up|sign-out)/.test(c.req.path) ? "sesion: " : "";
      console.log(`${etiqueta}${c.req.method} ${c.req.path.startsWith("/w/") ? "/w/…" : c.req.path.startsWith("/e/") ? "/e/…" : c.req.path.startsWith("/p/") ? "/p/…" : c.req.path.startsWith("/c/") ? "/c/…" : c.req.path.startsWith("/mcp/") ? "/mcp/…" : c.req.path} ${c.res.status} ${Date.now() - inicio}ms`);
    });
  }

  // la ruta de un widget lleva su enlace: que no viaje a ninguna página a la que se salte. Va antes de
  // secureHeaders para correr después de él y quedarse con la última palabra.
  app.use("/w/*", async (c, next) => {
    await next();
    c.res.headers.set("referrer-policy", "no-referrer");
  });
  // lo mismo para los enlaces públicos y su página: el token va en la ruta, ningún buscador la guarda y no hay cookies
  for (const ruta of ["/e/*", "/p/*"])
    app.use(ruta, async (c, next) => {
      await next();
      c.res.headers.set("referrer-policy", "no-referrer");
      c.res.headers.set("x-robots-tag", "noindex, nofollow, noarchive");
    });
  // lo mismo para la página de una cuenta entre amigos, con el token en la ruta
  app.use("/c/*", async (c, next) => {
    await next();
    c.res.headers.set("referrer-policy", "no-referrer");
    c.res.headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  });
  // las páginas a las que un asistente manda a entrar y consentir se abren desde una ventana suya: con aislamiento total se
  // corta el vínculo con quien la abrió y su conexión no se entera de que terminó. Va antes de secureHeaders por lo mismo que /w/*.
  app.use(async (c, next) => {
    await next();
    if (PAGINAS_DE_OAUTH.has(c.req.path)) c.res.headers.set("cross-origin-opener-policy", "unsafe-none");
  });
  app.use(
    secureHeaders({
      strictTransportSecurity: "max-age=31536000",
      referrerPolicy: "same-origin",
      xFrameOptions: "DENY",
      // las passkeys usan publickey-credentials-*, que se deja como está
      permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [], usb: [] },
    }),
  );
  // la página pone la suya (con el hash de sus guiones en línea); el resto, la de siempre
  app.use(async (c, next) => {
    await next();
    if (!c.res.headers.has("content-security-policy")) c.res.headers.set("content-security-policy", politicaDeContenido());
  });

  // Descubrimiento y canje de OAuth: sin cookies y legibles desde cualquier página (un cliente de navegador los necesita)
  const publico = cors({ origin: "*", allowMethods: ["GET", "HEAD", "POST", "OPTIONS"], allowHeaders: ["Content-Type", "Authorization", "MCP-Protocol-Version"], maxAge: 3600 });
  app.use("/.well-known/*", publico);
  for (const ruta of ["register", "token", "revoke"]) app.use(`/api/auth/oauth2/${ruta}`, publico);
  app.use("/api/auth/jwks", publico);
  // con o sin barra final: hay quien la escribe al pegar la dirección
  const corsMcp = cors({
    origin: (origen) => (origen === config.origin || origenDeCliente(origen) ? origen : null),
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "Accept", "MCP-Protocol-Version", "Mcp-Session-Id", "Last-Event-ID"],
    exposeHeaders: ["WWW-Authenticate", "Mcp-Session-Id", "MCP-Protocol-Version"],
    maxAge: 600,
  });
  for (const ruta of ["/mcp", "/mcp/"]) app.use(ruta, corsMcp);

  const tope = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (c) => c.json({ error: "invalido", mensaje: "la petición es demasiado grande", ...(esRutaDeVoz(c.req.path) ? { decir: decirDeError("invalido") } : {}) }, 413) });
  app.use("/api/auth/*", tope(TOPE_AUTH));
  app.use("/api/v1/acciones/*", tope(TOPE_CUERPO));
  for (const ruta of ["/mcp", "/mcp/"]) app.use(ruta, tope(TOPE_CUERPO));

  // Contra CSRF: todo lo de /api/* pasa por aquí ANTES de montar cualquier ruta suya (descargas, logotipos…), porque un filtro solo
  // alcanza a lo que se registra después. Los widgets viven en /w/*, fuera de este filtro a propósito: son GET sin cookies (el enlace
  // lleva el token), no hay sesión que un sitio ajeno pueda aprovechar.
  // El canje de códigos y la revocación de OAuth los hacen clientes sin navegador (ni Origin ni cookie): se autentican con el
  // propio código y su PKCE o con sus credenciales, así que no hay sesión que proteger.
  const sinCookies = new Set(["/api/auth/oauth2/token", "/api/auth/oauth2/revoke", "/api/auth/oauth2/introspect"]);
  const contraCsrf = csrf({ origin: config.origin });
  // los avisos de los servicios (webhooks) llegan sin cookie ni Origin: se verifican por su firma
  const esAviso = (ruta: string) => /^\/api\/conexiones\/[a-z][a-z0-9_]{1,31}\/aviso$/.test(ruta);
  app.use("/api/*", (c, next) => (sinCookies.has(c.req.path) || esAviso(c.req.path) ? next() : contraCsrf(c, next)));

  const cuentas = new Map<number, ReturnType<typeof limiter>>();
  montarWidgets(app, {
    pool: config.pool,
    registry: config.registry,
    // un solo contador de un minuto por clave, con el tope que pida quien llama
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    ip: ipDe,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
  });

  montarEnlaces(app, {
    pool: config.pool,
    registry: config.registry,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    ip: ipDe,
  });

  montarAmigos(app, {
    pool: config.pool,
    origin: config.origin,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    ip: ipDe,
  });

  montarConsultas(app, {
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
  });

  montarLogos(app, {
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
  });

  const cuenta = guardiaDeCuenta(config.pool);
  app.use("/api/perfil/foto", bodyLimit({ maxSize: 200 * 1024, onError: (c) => c.json({ error: "La foto pesa más de 200 KB." }, 413) }));
  montarPerfil(app, {
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => { if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope)); return cuentas.get(tope)!(clave); },
    revisar: (userId) => cuenta.revisar({ userId }, { id: "nucleo.imagen" } as ActionDef, null),
  });
  montarImagenes(app, {
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    revisar: (userId) => cuenta.revisar({ userId }, { id: "nucleo.imagen" } as ActionDef, null),
  });
  app.use("/api/receta/:id/foto", bodyLimit({ maxSize: FOTO_MAX_BYTES, onError: (c) => c.json({ error: "La foto pesa más de 5 MB." }, 413) }));
  montarRecetas(app, {
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    revisar: (userId) => cuenta.revisar({ userId }, { id: "nucleo.imagen" } as ActionDef, null),
  });
  app.use("/api/ticket/:registro", bodyLimit({ maxSize: FOTO_MAX_BYTES, onError: (c) => c.json({ error: "La foto pesa más de 5 MB." }, 413) }));
  montarTickets(app, {
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    revisar: (userId) => cuenta.revisar({ userId }, { id: "nucleo.imagen" } as ActionDef, null),
  });
  app.use("/api/regalo-foto/:ref", bodyLimit({ maxSize: FOTO_MAX_BYTES, onError: (c) => c.json({ error: "La foto pesa más de 5 MB." }, 413) }));
  montarRegalosFotos(app, {
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    revisar: (userId) => cuenta.revisar({ userId }, { id: "nucleo.imagen" } as ActionDef, null),
  });
  app.use("/api/recuerdo-foto/:ref", bodyLimit({ maxSize: FOTO_MAX_BYTES, onError: (c) => c.json({ error: "La foto pesa más de 5 MB." }, 413) }));
  montarRegalosFotos(app, {
    que: "recuerdo",
    pool: config.pool,
    sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null,
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    revisar: (userId) => cuenta.revisar({ userId }, { id: "nucleo.imagen" } as ActionDef, null),
  });
  app.use("/api/solicitudes", tope(8 * 1024));
  const solicitudes = limiter(5, 3600_000);
  montarSolicitudes(app, { pool: config.pool, limite: (clave) => solicitudes(clave, ahora()), ip: ipDe });
  const sesionDe = (headers: Headers) => config.auth.api.getSession({ headers });
  if (config.exportaciones) montarDescargas(app, { pool: config.pool, almacen: config.exportaciones, sesion: sesionDe });

  montarCambios(app, { pool: config.pool, sesion: async (headers) => (await config.auth.api.getSession({ headers }))?.user.id ?? null, latidoMs: config.cambiosLatidoMs, topePorPersona: config.cambiosPorPersona });

  app.get("/estado", async (c) => {
    await config.pool.query("select 1");
    // si las cuentas no se pueden leer, el servicio sigue sano: lo que se vigila es la base
    // el timer respalda cada 6 h: con dos fallidos seguidos la vigilancia avisa
    const horas = config.respaldo ? await config.respaldo().catch(() => null) : null;
    const remotas = config.respaldoRemoto ? await config.respaldoRemoto().catch(() => null) : null;
    return c.json({ ok: (horas === null || horas <= 13) && (remotas === null || remotas <= 13), ...(config.trabajos ? { trabajos: await config.trabajos().catch(() => null) } : {}), ...(horas === null ? {} : { respaldo_horas: Math.round(horas * 10) / 10 }), ...(remotas === null ? {} : { respaldo_remoto_horas: Math.round(remotas * 10) / 10 }) });
  });

  // quién responde por la instancia, para /privacidad: no es secreto y no depende de ninguna cuenta
  app.get("/api/privacidad", (c) => c.json({ responsable: config.responsable ?? null }, 200, { "cache-control": "public, max-age=300" }));

  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const res = await config.auth.handler(c.req.raw);
    return res.status === 429 ? limiteDeAuth(res) : res;
  });

  montarConexiones(app, {
    pool: config.pool,
    sesion: async (headers) => {
      const s = await config.auth.api.getSession({ headers });
      return s ? { id: s.session.id, userId: s.user.id } : null;
    },
    limite: (clave, tope) => {
      if (!cuentas.has(tope)) cuentas.set(tope, limiter(tope));
      return cuentas.get(tope)!(clave);
    },
    ip: ipDe,
  });

  // Descubrimiento (RFC 9728 y RFC 8414): las rutas que buscan los clientes están en la raíz, no bajo /api/auth
  const metadatos = (c: { req: { raw: Request } }) => config.auth.handler(c.req.raw);
  for (const ruta of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server/api/auth"]) {
    app.on(["GET", "HEAD"], ruta, metadatos);
  }
  // la variante de OpenID con la ruta insertada no la sirve la librería, ni la raíz que buscan los clientes de la
  // especificación de 2025-03-26 (que no leen el recurso protegido): es el mismo documento
  for (const ruta of ["/.well-known/openid-configuration/api/auth", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
    app.on(["GET", "HEAD"], ruta, (c) =>
      config.auth.handler(new Request(new URL("/.well-known/oauth-authorization-server/api/auth", c.req.url), { method: c.req.method, headers: c.req.raw.headers })),
    );
  }

  // la app de Android: Chrome comprueba aquí que la app firmada con esta llave puede usar las passkeys y los enlaces del sitio
  app.get("/.well-known/assetlinks.json", (c) =>
    c.json([{
      relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
      target: { namespace: "android_app", package_name: "com.safloresmo.nodo", sha256_cert_fingerprints: ["0E:A4:30:0E:4E:EC:EF:D2:B0:E8:89:E5:64:8B:7B:A3:16:A4:DA:52:14:E7:88:21:40:AC:DA:BA:3D:32:F1:6D"] },
    }]),
  );

  // el esquema de las acciones para quien importa OpenAPI (público: solo describe, no da acceso a nada)
  const documento = openapi(config.registry, config.origin);
  app.use("/api/docs", publico);
  app.get("/api/docs", (c) => c.json(documento as object));

  app.post("/api/v1/acciones/:id", async (c) => {
    // solo JSON: un formulario de otro sitio no puede mandarlo sin permiso previo del navegador
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new DomainError("invalido", "el cuerpo debe ser JSON");
    // con llave vale solo la llave; sin ella, la sesión
    const header = c.req.header("authorization");
    const session = header ? null : await config.auth.api.getSession({ headers: c.req.raw.headers });
    const actor = (await actorDeLlave(header, ipDe(c))) ?? (session ? { userId: session.user.id } : null);
    const action = config.registry.get(c.req.param("id"));
    if (actor && action) limitar(actor, action);
    if (actor) await cuenta.revisar(actor, action, session);
    // solo la sesión de la persona; una llave nunca crea áreas por su cuenta
    if (actor && !actor.keyId && !config.sinFinanzasDeInicio && action?.id !== "nucleo.borrar_cuenta") await finanzasDeInicio(config.pool, config.registry, actor.userId).catch((e) => console.error("finanzas de inicio:", e instanceof Error ? e.message : e));
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      throw new DomainError("invalido", "el cuerpo no es JSON válido");
    }
    const respuesta = await runAction(config.pool, config.registry, actor, c.req.param("id"), input, config.ahora?.());
    if (actor && action?.id === "nucleo.eliminar_llave") {
      const { cliente_oauth, cliente_sin_conexiones } = respuesta as { cliente_oauth: string | null; cliente_sin_conexiones: boolean };
      if (cliente_oauth) await config.olvidarCliente?.(actor.userId, cliente_oauth, cliente_sin_conexiones);
    }
    if (actor && (action?.id === "nucleo.borrar_cuenta" || action?.id === "nucleo.cancelar_borrado_de_cuenta")) cuenta.olvidar(actor.userId);
    return c.json(respuesta as object);
  });

  // El servidor MCP vive fuera de /api: su URL es el recurso de los clientes. Solo entra con llave o con un token de OAuth,
  // nunca con la cookie de sesión, y una petición de una página de otro origen se rechaza (rebinding de DNS).
  const metadatosDelRecurso = `${config.origin}/.well-known/oauth-protected-resource/mcp`;
  const sinAcceso = (error?: string) =>
    new Response(JSON.stringify({ error: "sin_sesion", mensaje: "hace falta una llave (Authorization: Bearer nodo_…) o iniciar sesión por OAuth" }), {
      status: 401,
      headers: { "content-type": "application/json", "www-authenticate": `Bearer realm="nodo"${error ? `, error="invalid_token", error_description="${error}"` : ""}, resource_metadata="${metadatosDelRecurso}"` },
    });
  // un token de OAuth vale mientras la conexión de esa persona con ese cliente siga vigente: revocarla corta el acceso al momento
  const conOAuth = requireMcpAuth(
    config.auth,
    async (req, claims) => {
      const conexion = typeof claims.sub === "string" && typeof claims.azp === "string" ? await findOAuthKey(config.pool, claims.sub, claims.azp) : null;
      return conexion ? mcp.fetch(req, { authInfo: conActor(conexion) }) : sinAcceso("la conexión se revocó o nunca se autorizó");
    },
    { resource: recursoMcp(config.origin) },
  );
  const servirMcp = async (c: Context) => {
    const origin = c.req.header("origin");
    if (origin && origin !== config.origin && !origenDeCliente(origin)) return c.json({ error: "sin_permiso", mensaje: "origen no permitido" }, 403);
    const token = bearer(c.req.header("authorization"));
    if (token === null || !looksLikeKey(token)) return conOAuth(c.req.raw);
    try {
      const actor = await actorDeLlave(c.req.header("authorization"), ipDe(c));
      return mcp.fetch(c.req.raw, { authInfo: conActor(actor!) });
    } catch (error) {
      // una llave mala también lleva el desafío de OAuth, para que un cliente que la tenía vieja sepa por dónde volver a entrar
      if (error instanceof DomainError && error.code === "sin_sesion") return sinAcceso("la llave no existe, caducó o se revocó");
      throw error;
    }
  };
  app.all("/mcp", servirMcp);
  app.all("/mcp/", servirMcp);

  // la dirección del servidor es /mcp y nada más: una llave pegada tras ella no se acepta (iría a los registros de todos los intermediarios)
  app.all("/mcp/*", (c) => c.json({ error: "no_existe", mensaje: "la dirección del servidor MCP es /mcp, sin nada detrás. La llave va en la cabecera Authorization: Bearer, nunca en la dirección." }, 404));

  app.notFound((c) => c.json({ error: "no_existe", mensaje: "esa ruta no existe" }, 404));

  app.onError((error, c) => {
    if (error instanceof DomainError) {
      // Un `limite` que no es la ventana de un minuto (por ejemplo, 50 000 registros) no conoce los segundos: 60, como antes.
      const segundos = error.code === "limite" ? (esperaDeTope.get(error) ?? 60) : undefined;
      return c.json({ error: error.code, mensaje: error.message, ...(esRutaDeVoz(c.req.path) ? { decir: decirDeError(error.code) } : {}), ...(error.detail === undefined ? {} : { detalle: error.detail }) }, STATUS[error.code], segundos === undefined ? undefined : { "retry-after": String(segundos) });
    }
    // lo que rechaza el propio servidor web: aquí, una petición de otro origen
    if (error instanceof HTTPException) return c.json({ error: "sin_permiso", mensaje: "petición rechazada", ...(esRutaDeVoz(c.req.path) ? { decir: decirDeError(error.status === 413 ? "invalido" : "sin_permiso") } : {}) }, error.status);
    // el detalle se queda en el registro del servidor: puede traer datos internos
    console.error(error);
    return c.json({ error: "no_disponible", mensaje: "algo falló de nuestro lado", ...(esRutaDeVoz(c.req.path) ? { decir: decirDeError("no_disponible") } : {}) }, 500);
  });

  return app;
}
