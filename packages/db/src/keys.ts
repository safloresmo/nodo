import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import type { Pool } from "./index.ts";
import { withActor } from "./index.ts";

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `nodo_` y 40 letras o cifras (~238 bits), sin guiones: un teclado de teléfono no las estropea. */
export function newKeyToken(): { token: string; hash: string; prefix: string } {
  const token = `nodo_${Array.from({ length: 40 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("")}`;
  return { token, hash: hashKeyToken(token), prefix: token.slice(0, 10) };
}

// con esa entropía no hace falta un hash lento
export const hashKeyToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Una llave con aspecto de llave; lo demás ni se pregunta a la base. */
export const looksLikeKey = (token: string): boolean => /^nodo_[A-Za-z0-9]{40}$/.test(token);

/** La llave vigente que corresponde a ese texto, y de quién es; null si no existe, caducó o se revocó. */
export async function findKeyByToken(pool: Pool, token: string): Promise<{ keyId: string; userId: string } | null> {
  if (!looksLikeKey(token)) return null;
  const { rows } = await withActor(pool, null, (tx) => tx.query("select out_key, out_user from app.key_for_token($1)", [hashKeyToken(token)]));
  return rows[0] ? { keyId: rows[0].out_key, userId: rows[0].out_user } : null;
}

/** La conexión OAuth vigente de esa persona con ese cliente; null si no hay (nunca autorizó, caducó o se revocó). */
export async function findOAuthKey(pool: Pool, userId: string, clientId: string): Promise<{ keyId: string; userId: string } | null> {
  const { rows } = await withActor(pool, null, (tx) => tx.query("select app.oauth_key_for($1, $2) as key", [userId, clientId]));
  return rows[0]?.key ? { keyId: rows[0].key, userId } : null;
}

/** Si esa persona ya autorizó a ese cliente y la conexión sigue vigente. */
export async function isOAuthConnected(pool: Pool, userId: string, clientId: string): Promise<boolean> {
  const { rows } = await withActor(pool, null, (tx) => tx.query("select app.oauth_connected($1, $2) as ok", [userId, clientId]));
  return rows[0].ok;
}

/** `nodo_w_` y 40 letras o cifras: el guion bajo extra hace que nunca pase por una llave de API o de MCP. */
export function newWidgetToken(): { token: string; hash: string; prefix: string } {
  const token = `nodo_w_${Array.from({ length: 40 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("")}`;
  return { token, hash: hashKeyToken(token), prefix: token.slice(0, 12) };
}

export const looksLikeWidget = (token: string): boolean => /^nodo_w_[A-Za-z0-9]{40}$/.test(token);

export interface WidgetLink {
  widgetId: string;
  keyId: string;
  userId: string;
  /** Null en un widget de Nodo (tiene `clase`). */
  dashboardId: string | null;
  blockId: string | null;
  nombre: string;
  area: string;
  /** Una de la lista cerrada de widgets de Nodo, o null si es el de un bloque. */
  clase: string | null;
  areaId: string;
  conImportes: boolean;
  conMedicinas: boolean;
}

/** El widget vigente de ese enlace; null si no existe, caducó o se revocó (los tres casos son indistinguibles). */
export async function findWidgetByToken(pool: Pool, token: string): Promise<WidgetLink | null> {
  if (!looksLikeWidget(token)) return null;
  const { rows } = await withActor(pool, null, (tx) => tx.query("select * from app.widget_for_token($1)", [hashKeyToken(token)]));
  const r = rows[0];
  return r ? { widgetId: r.out_id, keyId: r.out_key, userId: r.out_user, dashboardId: r.out_dashboard, blockId: r.out_block, nombre: r.out_nombre, area: r.out_area, clase: r.out_clase, areaId: r.out_area_id, conImportes: r.out_importes, conMedicinas: r.out_medicinas } : null;
}

/** `nodo_e_` y 40 letras o cifras: un enlace público tampoco pasa nunca por una llave de API, de MCP o de widget. */
export function newPublicLinkToken(): { token: string; hash: string; prefix: string } {
  const token = `nodo_e_${Array.from({ length: 40 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("")}`;
  return { token, hash: hashKeyToken(token), prefix: token.slice(0, 12) };
}

export const looksLikePublicLink = (token: string): boolean => /^nodo_e_[A-Za-z0-9]{40}$/.test(token);

export interface PublicLink {
  linkId: string;
  keyId: string;
  userId: string;
  dashboardId: string;
  titulo: string;
  bloques: string[];
  montos: boolean;
  autores: boolean;
  /** El scrypt de la contraseña, si el enlace la pide. */
  clave: string | null;
}

/** El enlace público vigente de ese texto; null si no existe, caducó, se revocó o su persona ya no define el área (indistinguibles). */
export async function findPublicLinkByToken(pool: Pool, token: string): Promise<PublicLink | null> {
  if (!looksLikePublicLink(token)) return null;
  const { rows } = await withActor(pool, null, (tx) => tx.query("select * from app.public_link_for_token($1)", [hashKeyToken(token)]));
  const r = rows[0];
  return r ? { linkId: r.out_id, keyId: r.out_key, userId: r.out_user, dashboardId: r.out_dashboard, titulo: r.out_titulo, bloques: r.out_blocks, montos: r.out_montos, autores: r.out_autores, clave: r.out_pass } : null;
}

/** Anota una apertura del enlace (solo una cuenta por día, sin nada de quien lo abre). */
export async function openPublicLink(pool: Pool, linkId: string): Promise<void> {
  await withActor(pool, null, (tx) => tx.query("select app.public_link_open($1)", [linkId]));
}

const derivar = (clave: string, sal: Buffer): Promise<Buffer> => new Promise((ok, no) => scrypt(clave.normalize("NFC"), sal, 32, (e, k) => (e ? no(e) : ok(k))));

/** La contraseña corta de un enlace público, guardada con scrypt y sal propia; nunca en claro. */
export async function hashClaveDeEnlace(clave: string): Promise<string> {
  const sal = randomBytes(16);
  return `scrypt$${sal.toString("base64url")}$${(await derivar(clave, sal)).toString("base64url")}`;
}

export async function claveDeEnlaceValida(clave: string, guardado: string): Promise<boolean> {
  const [esquema, sal, hash] = guardado.split("$");
  if (esquema !== "scrypt" || !sal || !hash) return false;
  const esperado = Buffer.from(hash, "base64url");
  const calculado = await derivar(clave, Buffer.from(sal, "base64url"));
  return esperado.length === calculado.length && timingSafeEqual(esperado, calculado);
}

/** `nodo_p_` y 40 letras o cifras: el enlace a una plantilla compartida. No es una llave: solo abre su propia página. */
export function newPlantillaLinkToken(): { token: string; hash: string; prefix: string } {
  const token = `nodo_p_${Array.from({ length: 40 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("")}`;
  return { token, hash: hashKeyToken(token), prefix: token.slice(0, 12) };
}

export const looksLikePlantillaLink = (token: string): boolean => /^nodo_p_[A-Za-z0-9]{40}$/.test(token);

export interface PlantillaEnlazada {
  id: string;
  titulo: string;
  definicion: Record<string, unknown>;
  vista: unknown;
  instalaciones: number;
  creado: string;
}

/** La plantilla compartida de ese texto; null si no existe o se revocó. `abierta` anota una apertura. */
export async function findPlantillaByToken(pool: Pool, token: string, abierta = false): Promise<PlantillaEnlazada | null> {
  if (!looksLikePlantillaLink(token)) return null;
  const { rows } = await withActor(pool, null, (tx) => tx.query("select * from app.plantilla_enlace_por_token($1, $2)", [hashKeyToken(token), abierta]));
  const r = rows[0];
  return r ? { id: r.out_id, titulo: r.out_titulo, definicion: r.out_definicion, vista: r.out_vista, instalaciones: r.out_instalaciones, creado: r.out_creado.toISOString() } : null;
}
