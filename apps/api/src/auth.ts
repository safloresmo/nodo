import { createHash } from "node:crypto";
import { mcp } from "@better-auth/mcp";
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { type Pool, isOAuthConnected, keepAlive, withActor } from "@nodo/db";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { jwt, twoFactor } from "better-auth/plugins";
import pg from "pg";

export interface AuthConfig {
  /** Conexiones como nodo_auth, con el esquema auth por delante. */
  authDb: pg.Pool;
  appDb: Pool;
  /** Dirección pública, sin ruta. Las passkeys quedan atadas a su nombre de host exacto. */
  baseURL: string;
  secret: string;
  /** Código que debe traer quien se registra. null abre el registro a cualquiera. */
  invitation: string | null;
  rateLimit: boolean;
  /** Escribe una línea por cada sesión abierta o cuenta creada (solo el id de usuario). */
  registro?: boolean;
  /**
   * Cabecera donde el proxy de delante pone la IP real del cliente (con Cloudflare, `cf-connecting-ip`).
   * Sin ella, el límite de intentos es uno solo para todos. Solo se debe fijar si el servidor
   * no es alcanzable más que a través de ese proxy: cualquiera puede escribir una cabecera.
   */
  ipHeader?: string;
  /** Fallos seguidos desde un mismo origen contra una misma cuenta antes de que empiece la espera (5 por omisión). */
  intentosLibres?: number;
}

export const INVITATION_HEADER = "x-nodo-invitacion";
/** Token de una invitación abierta: vale en lugar del código general. */
export const LINK_HEADER = "x-nodo-enlace";
const USERNAME = /^[a-z0-9_]{3,30}$/;
/** Las rutas de la web a donde la librería manda a la persona durante la autorización de un cliente MCP. */
export const RUTA_ENTRAR = "/entrar";
export const RUTA_CONSENTIMIENTO = "/integraciones/autorizar";
/** El recurso protegido de OAuth: la URL de /mcp. Los tokens que se emiten se atan a ella. */
export const recursoMcp = (baseURL: string): string => new URL("/mcp", baseURL).href;

// El freno al inicio con contraseña es por cuenta y dirección de origen, cuenta solo fallos y crece con cada uno:
// quien no conoce la contraseña solo se frena a sí mismo, y la dueña desde su propia conexión no se entera.
// shortcut: cuenta en memoria de un proceso; pasar a la base si el servidor llega a tener más de uno
const HORA_MS = 60 * 60_000;
const ESPERA_BASE_S = 30;
const ESPERA_MAXIMA_S = 3600;
export function frenoDeAcceso(libres = 5) {
  const pares = new Map<string, { fallos: number; hasta: number; visto: number }>();
  const clave = (correo: string, ip: string) => `${correo}|${ip}`;
  return {
    /** Segundos que faltan para poder volver a intentar; 0 si puede. */
    espera(correo: string, ip: string, ahora = Date.now()): number {
      const p = pares.get(clave(correo, ip));
      return p && p.hasta > ahora ? Math.ceil((p.hasta - ahora) / 1000) : 0;
    },
    fallo(correo: string, ip: string, ahora = Date.now()): void {
      if (pares.size > 5000) for (const [k, v] of pares) if (Math.max(v.hasta, v.visto + HORA_MS) <= ahora) pares.delete(k);
      const k = clave(correo, ip);
      const p = pares.get(k);
      const n = (p && p.visto + HORA_MS > ahora ? p.fallos : 0) + 1;
      const espera = n >= libres ? Math.min(ESPERA_BASE_S * 2 ** (n - libres), ESPERA_MAXIMA_S) : 0;
      pares.set(k, { fallos: n, hasta: espera ? ahora + espera * 1000 : 0, visto: ahora });
    },
    acierto(correo: string, ip: string): void {
      pares.delete(clave(correo, ip));
    },
  };
}
export const authPool = (url: string, max = 5): pg.Pool => keepAlive(new pg.Pool({ connectionString: url, max, options: "-c search_path=auth" }));

function options(config: AuthConfig) {
  const freno = frenoDeAcceso(config.intentosLibres);
  /** La cuenta y la dirección de origen de un inicio de sesión con contraseña; null si no se pueden saber (sin cabecera de IP no hay freno por cuenta). */
  const origen = (ctx: { body?: unknown; headers?: Headers }): { correo: string; ip: string } | null => {
    const correo = (ctx.body as { email?: unknown } | undefined)?.email;
    const ip = config.ipHeader ? ctx.headers?.get(config.ipHeader)?.split(",")[0]?.trim() : undefined;
    return typeof correo === "string" && ip ? { correo: correo.trim().toLowerCase(), ip } : null;
  };
  return {
    appName: "Nodo",
    baseURL: config.baseURL,
    basePath: "/api/auth",
    secret: config.secret,
    database: config.authDb,
    telemetry: { enabled: false },
    // en la base y no en memoria: un reinicio o un despliegue no borra los intentos (la tabla la crea migrateAuth)
    rateLimit: { enabled: config.rateLimit, storage: "database" },
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
    // los ids de usuario son los mismos UUID que usa el resto de la base
    advanced: { database: { generateId: "uuid" }, ...(config.ipHeader ? { ipAddress: { ipAddressHeaders: [config.ipHeader] } } : {}) },
    user: { additionalFields: { username: { type: "string", required: true, input: true } } },
    plugins: [
      passkey({ rpID: new URL(config.baseURL).hostname, rpName: "Nodo" }),
      // segundo factor opcional (TOTP) para quien entra con contraseña; una passkey ya es un segundo factor
      twoFactor({ issuer: "Nodo" }),
      // firma los tokens de acceso de OAuth; el token de sesión en JWT no se ofrece (compartiría llave con ellos)
      jwt({ disableSettingJwtHeader: true, disabledPaths: ["/token"] }),
      mcp({
        resource: recursoMcp(config.baseURL),
        loginPage: RUTA_ENTRAR,
        consentPage: RUTA_CONSENTIMIENTO,
        // los clientes MCP se registran solos; sin consentimiento no obtienen nada
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        // las áreas no viajan como alcances: se eligen en el consentimiento
        scopes: ["openid", "offline_access"],
        // sin conexión vigente de esa persona con ese cliente, siempre se muestra la pantalla donde elige áreas y nivel,
        // aunque la librería ya recuerde un consentimiento anterior (por ejemplo, tras revocar)
        postLogin: {
          page: RUTA_CONSENTIMIENTO,
          consentReferenceId: () => undefined,
          shouldRedirect: async ({ user }) => {
            const cliente = new URLSearchParams((await getOAuthProviderState())?.query ?? "").get("client_id");
            return !cliente || !(await isOAuthConnected(config.appDb, user.id, cliente));
          },
        },
      }),
    ],
    hooks: {
      // cuenta los fallos (no los intentos) y olvida los de quien entra bien
      after: createAuthMiddleware(async (ctx) => {
        const quien = config.rateLimit && ctx.path === "/sign-in/email" ? origen(ctx) : null;
        if (!quien) return;
        if (ctx.context.returned instanceof APIError) freno.fallo(quien.correo, quien.ip);
        else freno.acierto(quien.correo, quien.ip);
      }),
      before: createAuthMiddleware(async (ctx) => {
        const quien = config.rateLimit && ctx.path === "/sign-in/email" ? origen(ctx) : null;
        const espera = quien ? freno.espera(quien.correo, quien.ip) : 0;
        if (espera) {
          const cuando = espera < 90 ? `${espera} segundos` : `${Math.ceil(espera / 60)} minutos`;
          throw new APIError("TOO_MANY_REQUESTS", { code: "limite", message: `Demasiados intentos fallidos con esta cuenta desde esta conexión. Espera ${cuando} o entra con tu passkey.` }, { "x-retry-after": String(espera) });
        }
        if (ctx.path !== "/sign-up/email") return;
        const porCodigo = config.invitation === null || ctx.headers?.get(INVITATION_HEADER) === config.invitation;
        const codigo = ctx.headers?.get(INVITATION_HEADER);
        const porInstancia = !porCodigo && !!codigo && (await config.appDb.query("select app.instance_invite_open($1) as ok", [codigo])).rows[0].ok;
        const enlace = ctx.headers?.get(LINK_HEADER);
        const porEnlace = !porCodigo && !!enlace && (await config.appDb.query("select app.invitation_open($1) as ok", [createHash("sha256").update(enlace).digest("hex")])).rows[0].ok;
        if (!porCodigo && !porInstancia && !porEnlace) {
          throw new APIError("FORBIDDEN", { code: "sin_permiso", message: "el registro es solo por invitación" });
        }
        const username = (ctx.body as { username?: unknown } | undefined)?.username;
        if (typeof username !== "string" || !USERNAME.test(username)) {
          throw new APIError("BAD_REQUEST", { code: "invalido", message: "el nombre de usuario lleva de 3 a 30 letras minúsculas, números o guion bajo" });
        }
        const { rows } = await config.appDb.query("select app.username_taken($1) as taken", [username]);
        if (rows[0].taken) throw new APIError("CONFLICT", { code: "repetido", message: "ese nombre de usuario ya está ocupado" });
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // el uso se gasta antes de crear la cuenta: si dos registros compiten por el último, solo uno pasa
          before: async (_user, context) => {
            const codigo = context?.headers?.get(INVITATION_HEADER);
            if (config.invitation === null || !codigo || codigo === config.invitation) return;
            try {
              await config.appDb.query("select app.consume_instance_invite($1)", [codigo]);
            } catch {
              throw new APIError("FORBIDDEN", { code: "sin_permiso", message: "el registro es solo por invitación" });
            }
          },
          // perfil, espacio personal y su membresía: la cuenta nace completa
          after: async (user) => {
            await withActor(config.appDb, null, (tx) => tx.query("select app.register_user($1, $2, $3)", [user.id, String(user.username), user.name]));
            if (config.registro) console.log(`sesion: cuenta creada usuario=${user.id}`);
          },
        },
      },
      session: {
        create: {
          after: async (sesion) => {
            if (config.registro) console.log(`sesion: abierta usuario=${sesion.userId}`);
          },
        },
      },
    },
  } satisfies BetterAuthOptions;
}

export const createAuth = (config: AuthConfig) => betterAuth(options(config));
export type Auth = ReturnType<typeof createAuth>;

/** Crea o actualiza las tablas de la librería dentro del esquema auth. Se corre como superusuario, después de migrate(). */
export async function migrateAuth(adminUrl: string): Promise<void> {
  const admin = authPool(adminUrl, 1);
  try {
    const config: AuthConfig = { authDb: admin, appDb: admin, baseURL: "http://localhost", secret: "x".repeat(32), invitation: null, rateLimit: false };
    const { runMigrations } = await getMigrations(options(config));
    await runMigrations();
  } finally {
    await admin.end();
  }
}

/** Marca como operadora la cuenta con ese correo, si ya existe. Se corre como superusuario, tras migrate(). */
export async function marcarOperador(adminUrl: string, correo: string): Promise<boolean> {
  const admin = authPool(adminUrl, 1);
  try {
    const { rowCount } = await admin.query(
      "update public.profiles set is_operator = true where user_id = (select id from auth.\"user\" where lower(email) = lower($1))",
      [correo],
    );
    return rowCount === 1;
  } finally {
    await admin.end();
  }
}

/**
 * Al eliminar una conexión de agente por OAuth: sus tokens y su consentimiento se quitan, y el cliente registrado también si
 * ya no le queda ninguna conexión. Los tokens ya no servían (la conexión murió en la base); esto es para no dejarlos guardados.
 */
export async function olvidarClienteOAuth(authDb: pg.Pool, userId: string, clienteId: string, borrarCliente: boolean): Promise<void> {
  const c = await authDb.connect();
  try {
    await c.query("begin");
    for (const tabla of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
      await c.query(`delete from auth."${tabla}" where "clientId" = $1 and "userId" = $2`, [clienteId, userId]);
    }
    if (borrarCliente) {
      for (const tabla of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent", "oauthClientResource"]) await c.query(`delete from auth."${tabla}" where "clientId" = $1`, [clienteId]);
      await c.query('delete from auth."oauthClient" where "clientId" = $1', [clienteId]);
    }
    await c.query("commit");
  } catch (error) {
    await c.query("rollback").catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}
