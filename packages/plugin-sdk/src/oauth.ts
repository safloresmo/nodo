import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DomainError } from "@nodo/core";
import { type ConnectorDef, ErrorDeToken, type OAuth2Def, type ParteDeToken, type TokensOAuth } from "./conectores.ts";
import { ErrorDeRed, type OpcionesRed, llamarServicio } from "./llamadas.ts";

// OAuth 2.0 de código de autorización (RFC 6749) y PKCE (RFC 7636), común a todos los servicios: lo propio de cada uno
// es dato en su `defineConnector`. Las llamadas al servicio de tokens pasan por `llamarServicio`, la misma salida
// protegida de las demás (solo https, solo los dominios de sus direcciones, nada de redes internas).

/** La dirección de retorno es una sola para toda la instancia y todos los servicios: el servicio se distingue por el `state`. */
export const RUTA_DE_RETORNO = "/api/conexiones/oauth/retorno";
export const direccionDeRetorno = (origen: string, ruta = RUTA_DE_RETORNO): string => new URL(ruta, origen).href;

/** Donde un servicio puede avisar de datos nuevos: `/api/conexiones/<servicio>/aviso`. */
export const direccionDeAviso = (origen: string, conector: string): string => new URL(`/api/conexiones/${conector}/aviso`, origen).href;

const b64url = (b: Buffer): string => b.toString("base64url");
export const aleatorio = (bytes = 32): string => b64url(randomBytes(bytes));
export const huella = (texto: string): string => createHash("sha256").update(texto).digest("hex");

/** Un par PKCE de método S256: el verificador se guarda cifrado hasta que vuelve la persona; al servicio solo va el desafío. */
export function crearPkce(): { verificador: string; desafio: string } {
  const verificador = aleatorio(48);
  return { verificador, desafio: b64url(createHash("sha256").update(verificador).digest()) };
}

export interface AplicacionOAuth {
  id: string;
  secreto: string;
}

export function urlDeAutorizacion(def: OAuth2Def, p: { clientId: string; retorno: string; state: string; desafio?: string }): string {
  const url = new URL(def.autorizar);
  const q = url.searchParams;
  for (const [k, v] of Object.entries(def.parametrosDeAutorizar ?? { response_type: "code" })) q.set(k, v);
  q.set("client_id", p.clientId);
  q.set("redirect_uri", p.retorno);
  q.set("state", p.state);
  if (def.enviarAlcances !== false && def.alcances?.length) q.set("scope", def.alcances.join(def.separadorDeAlcances ?? " "));
  if (def.pkce && p.desafio) {
    q.set("code_challenge", p.desafio);
    q.set("code_challenge_method", "S256");
  }
  return url.href;
}

const causa = (json: unknown): string => {
  const e = (json as { error?: unknown } | null)?.error;
  return typeof e === "string" && /^[a-z_]{1,40}$/.test(e) ? e : "";
};

/** La forma estándar de la respuesta: `access_token`, `refresh_token`, `expires_in` y, si el servicio los da, el id y el nombre de la persona. */
function leerEstandar(json: unknown, estado: number): ReturnType<NonNullable<OAuth2Def["leer"]>> {
  const j = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  if (estado < 200 || estado >= 300 || typeof j.error === "string") {
    // 400 y 401 con invalid_grant, invalid_client…: la autorización ya no vale; 429 y 5xx se reintentan
    throw new ErrorDeToken(estado === 429 || estado >= 500 ? "temporal" : "definitivo", `el servicio rechazó la autorización (${estado}${causa(json) ? `: ${causa(json)}` : ""})`);
  }
  if (typeof j.access_token !== "string" || j.access_token.length < 8) throw new ErrorDeToken("definitivo", "el servicio no devolvió un token de acceso");
  if (typeof j.token_type === "string" && j.token_type.toLowerCase() !== "bearer") throw new ErrorDeToken("definitivo", "el servicio devolvió un tipo de token que Nodo no usa");
  const id = j.user_id ?? j.userid;
  return {
    access: j.access_token,
    refresh: typeof j.refresh_token === "string" && j.refresh_token ? j.refresh_token : undefined,
    expiraEnS: typeof j.expires_in === "number" && j.expires_in > 0 ? j.expires_in : undefined,
    externo: typeof id === "string" || typeof id === "number" ? String(id).slice(0, 80) : undefined,
    cuenta: typeof j.username === "string" ? j.username.slice(0, 80) : undefined,
  };
}

export const leerRespuestaDeToken = (def: OAuth2Def, json: unknown, estado: number): ReturnType<typeof leerEstandar> => (def.leer ?? leerEstandar)(json, estado);

/** Pide tokens al servicio: el canje del código, la renovación o la revocación. Lanza `ErrorDeToken` con su clase. */
export async function pedirToken(def: ConnectorDef, parte: ParteDeToken, app: AplicacionOAuth, parametros: Record<string, string>, ahora: number, red?: OpcionesRed): Promise<TokensOAuth> {
  const o = def.oauth2;
  if (!o) throw new DomainError("invalido", "este servicio no usa OAuth 2.0");
  const destino = parte === "revocar" ? o.revocar : o.token;
  if (!destino) throw new DomainError("invalido", "este servicio no tiene dirección para esa operación");
  const cuerpo = new URLSearchParams({ ...(o.extra?.[parte] ?? {}), ...parametros });
  const cabeceras: Record<string, string> = { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": "Nodo/1", "accept-encoding": "identity" };
  if ((o.cliente ?? "cuerpo") === "basica") cabeceras.authorization = `Basic ${Buffer.from(`${encodeURIComponent(app.id)}:${encodeURIComponent(app.secreto)}`).toString("base64")}`;
  else {
    cuerpo.set("client_id", app.id);
    cuerpo.set("client_secret", app.secreto);
  }
  const url = new URL(destino);
  let r: Awaited<ReturnType<typeof llamarServicio>>;
  try {
    r = await llamarServicio({ metodo: "POST", url, cuerpo: cuerpo.toString(), cabeceras, autenticar: (u) => u, dominios: [url.hostname] }, red);
  } catch (error) {
    // sin red, sin tiempo o con una dirección que no pasa la revisión: no es culpa de la autorización
    throw new ErrorDeToken("temporal", error instanceof ErrorDeRed ? `no se pudo llegar al servicio: ${error.codigo}` : "no se pudo llegar al servicio");
  }
  if (parte === "revocar") {
    if (r.estado >= 200 && r.estado < 300) return { access: "", expira: null };
    throw new ErrorDeToken(r.estado === 429 || r.estado >= 500 ? "temporal" : "definitivo", `el servicio no confirmó la revocación (${r.estado})`);
  }
  let json: unknown = null;
  try {
    json = JSON.parse(r.cuerpo);
  } catch {
    json = null;
  }
  const t = leerRespuestaDeToken(o, json, r.estado);
  const duracion = t.expiraEnS ?? o.duracionPorOmisionS ?? null;
  const { expiraEnS: _, ...resto } = t;
  return { ...resto, expira: duracion === null ? null : ahora + duracion * 1000 };
}

export const canjearCodigo = (def: ConnectorDef, app: AplicacionOAuth, p: { codigo: string; retorno: string; verificador?: string }, ahora: number, red?: OpcionesRed): Promise<TokensOAuth> =>
  pedirToken(def, "canje", app, { grant_type: "authorization_code", code: p.codigo, redirect_uri: p.retorno, ...(p.verificador ? { code_verifier: p.verificador } : {}) }, ahora, red);

/** Si el servicio no da un token de renovación nuevo, el anterior sigue valiendo. */
export async function renovarToken(def: ConnectorDef, app: AplicacionOAuth, refresh: string, ahora: number, red?: OpcionesRed): Promise<TokensOAuth> {
  const t = await pedirToken(def, "renovar", app, { grant_type: "refresh_token", refresh_token: refresh }, ahora, red);
  return { ...t, refresh: t.refresh ?? refresh };
}

export const revocarToken = (def: ConnectorDef, app: AplicacionOAuth, token: string, ahora: number, red?: OpcionesRed): Promise<TokensOAuth> =>
  pedirToken(def, "revocar", app, { token }, ahora, red);

/** Cómo se guardan los tokens dentro del secreto cifrado de una conexión. */
export const empaquetarTokens = (t: TokensOAuth): string => JSON.stringify({ v: 1, ...t });
export function desempaquetarTokens(texto: string): TokensOAuth {
  const j = JSON.parse(texto) as { v?: number } & TokensOAuth;
  if (j.v !== 1 || typeof j.access !== "string") throw new Error("credencial OAuth con formato desconocido");
  return { access: j.access, refresh: j.refresh, expira: j.expira ?? null, externo: j.externo, cuenta: j.cuenta };
}

/** `prefijo` + el HMAC-SHA256 en hexadecimal del cuerpo exacto, con el secreto de la aplicación: así firma Hevy sus avisos. Compara en tiempo constante. */
export function firmaHmacValida(secreto: string, cuerpoCrudo: string, recibida: string | undefined, prefijo = "sha256="): boolean {
  if (typeof recibida !== "string") return false;
  const esperada = prefijo + createHmac("sha256", secreto).update(cuerpoCrudo).digest("hex");
  // se comparan los resúmenes: dos cadenas del mismo largo en caracteres pueden tener distinto largo en bytes
  return timingSafeEqual(createHash("sha256").update(recibida).digest(), createHash("sha256").update(esperada).digest());
}
