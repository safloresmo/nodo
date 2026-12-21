import { createHmac, randomBytes } from "node:crypto";
import { type ConnectorDef, ErrorDeToken } from "./conectores.ts";
import { ErrorDeRed, type OpcionesRed, llamarServicio } from "./llamadas.ts";

// OAuth 1.0a (RFC 5849) con HMAC-SHA1 y nada más que `node:crypto`: lo usa FatSecret para el diario de comidas de una
// persona (https://platform.fatsecret.com/docs/guides/authentication/oauth1 y .../three-legged). Tres pasos: pedir un
// token de petición, mandar a la persona a autorizarlo y canjear el token autorizado (con el `oauth_verifier` que vuelve)
// por el de acceso; después cada petición a la API se firma.

/** Codificación porcentual de RFC 3986: la de `encodeURIComponent` más `! ' ( ) *`. */
export const codificar = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Esquema y servidor en minúsculas, sin el puerto por omisión, sin consulta ni fragmento. */
export function urlBase(url: URL): string {
  const puerto = url.port && !((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) ? `:${url.port}` : "";
  return `${url.protocol}//${url.hostname.toLowerCase()}${puerto}${url.pathname}`;
}

/** La cadena que se firma: método, dirección y parámetros ordenados por nombre y luego por valor, todo codificado. */
export function cadenaBase(metodo: string, url: string, parametros: [string, string][]): string {
  const normalizados = parametros.map(([k, v]) => [codificar(k), codificar(v)] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return `${metodo.toUpperCase()}&${codificar(url)}&${codificar(normalizados.map(([k, v]) => `${k}=${v}`).join("&"))}`;
}

/** HMAC-SHA1 en base64; la clave es `secretoDelConsumidor&secretoDelToken` (el `&` va aunque el segundo esté vacío). */
export const firmarOAuth1 = (base: string, secretoDelConsumidor: string, secretoDelToken = ""): string =>
  createHmac("sha1", `${codificar(secretoDelConsumidor)}&${codificar(secretoDelToken)}`).update(base).digest("base64");

export interface CredencialOAuth1 {
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
}

/** Los parámetros `oauth_*` de una petición (con la firma ya calculada) sobre `extra`, los parámetros de la propia petición. */
export function firmarPeticion(metodo: string, url: URL, extra: [string, string][], c: CredencialOAuth1, opciones: { callback?: string; verificador?: string; nonce?: string; marca?: number } = {}): [string, string][] {
  const oauth: [string, string][] = [
    ["oauth_consumer_key", c.consumerKey],
    ["oauth_nonce", opciones.nonce ?? randomBytes(12).toString("hex")],
    ["oauth_signature_method", "HMAC-SHA1"],
    ["oauth_timestamp", String(opciones.marca ?? Math.floor(Date.now() / 1000))],
    ["oauth_version", "1.0"],
  ];
  if (c.token) oauth.push(["oauth_token", c.token]);
  if (opciones.callback) oauth.push(["oauth_callback", opciones.callback]);
  if (opciones.verificador) oauth.push(["oauth_verifier", opciones.verificador]);
  // los parámetros de la consulta de la dirección también entran en la firma
  const deLaUrl = [...url.searchParams.entries()];
  const firma = firmarOAuth1(cadenaBase(metodo, urlBase(url), [...deLaUrl, ...extra, ...oauth]), c.consumerSecret, c.tokenSecret);
  return [...oauth, ["oauth_signature", firma]];
}

export interface TokensOAuth1 {
  token: string;
  secret: string;
}

/** Un paso del flujo: pide el token de petición o el de acceso, con la firma en el cuerpo (POST) o en la consulta (GET). */
async function pedirPaso(def: ConnectorDef, paso: "peticion" | "acceso", c: CredencialOAuth1, opciones: { callback?: string; verificador?: string }, red?: OpcionesRed): Promise<TokensOAuth1> {
  const o = def.oauth1!;
  const url = new URL(paso === "peticion" ? o.tokenDePeticion : o.tokenDeAcceso);
  const metodo = paso === "peticion" ? "POST" : (o.metodo ?? "GET");
  const parametros = firmarPeticion(metodo, url, [], c, opciones);
  const cabeceras: Record<string, string> = { accept: "*/*", "user-agent": "Nodo/1", "accept-encoding": "identity" };
  let cuerpo: string | undefined;
  if (metodo === "POST") {
    cuerpo = new URLSearchParams(parametros).toString();
    cabeceras["content-type"] = "application/x-www-form-urlencoded";
  } else for (const [k, v] of parametros) url.searchParams.append(k, v);
  let r: Awaited<ReturnType<typeof llamarServicio>>;
  try {
    r = await llamarServicio({ metodo, url, cuerpo, cabeceras, autenticar: (u) => u, dominios: [url.hostname] }, red);
  } catch (error) {
    throw new ErrorDeToken("temporal", error instanceof ErrorDeRed ? `no se pudo llegar al servicio: ${error.codigo}` : "no se pudo llegar al servicio");
  }
  const q = new URLSearchParams(r.cuerpo);
  const token = q.get("oauth_token");
  const secret = q.get("oauth_token_secret");
  if (r.estado < 200 || r.estado >= 300 || !token || secret === null) {
    throw new ErrorDeToken(r.estado === 429 || r.estado >= 500 ? "temporal" : "definitivo", `el servicio rechazó la autorización (${r.estado})`);
  }
  return { token, secret };
}

/** Paso 1: el token de petición. `callback` es la dirección de retorno de la instancia. */
export const pedirTokenDePeticion = (def: ConnectorDef, c: Pick<CredencialOAuth1, "consumerKey" | "consumerSecret">, callback: string, red?: OpcionesRed) => pedirPaso(def, "peticion", c, { callback }, red);

/** Paso 3: el token de acceso, con el de petición ya autorizado y el `oauth_verifier` que volvió. */
export const canjearTokenDePeticion = (def: ConnectorDef, c: CredencialOAuth1, verificador: string, red?: OpcionesRed) => pedirPaso(def, "acceso", c, { verificador }, red);

/** La dirección a la que se manda a la persona (paso 2). */
export function urlDeAutorizacionOAuth1(def: ConnectorDef, token: string): string {
  const url = new URL(def.oauth1!.autorizar);
  url.searchParams.set("oauth_token", token);
  return url.href;
}
