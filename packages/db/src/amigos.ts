import { createHash, randomInt } from "node:crypto";
import type { Pool } from "./index.ts";
import { withActor } from "./index.ts";

// El enlace público de una cuenta entre amigos (migración 0063). El token no es una llave: no pasa por ninguna de las otras puertas de la API.

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `nodo_c_` y 40 letras o cifras (~238 bits); solo se guarda su hash. */
export function newFriendLinkToken(): { token: string; hash: string; prefix: string } {
  const token = `nodo_c_${Array.from({ length: 40 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("")}`;
  return { token, hash: hashFriendToken(token), prefix: token.slice(0, 12) };
}
export const hashFriendToken = (token: string): string => createHash("sha256").update(token).digest("hex");
export const looksLikeFriendLink = (token: string): boolean => /^nodo_c_[A-Za-z0-9]{40}$/.test(token);

export interface VistaDeAmigos {
  nombre: string;
  desde: string | null;
  hasta: string | null;
  nota: string | null;
  avisos: boolean;
  foto: boolean;
  a_mano: boolean;
  personas: { n: number; nombre: string; organiza: boolean }[];
  gastos: { concepto: string; monto: number; fecha: string; division: "igual" | "partes" | "consumo"; compartido: number | null; pago: number; partes: { n: number; monto: number; unidades: number | null; pedido: number | null }[] }[];
  pagos: { de: number; a: number; monto: number; fecha: string }[];
  pendientes: { de: number; a: number }[];
}

/** Lo que ve quien abre el enlace; null si no vale (falso, apagado, vencido o de un grupo que ya no está: indistinguibles). */
export async function friendPublicView(pool: Pool, token: string): Promise<VistaDeAmigos | null> {
  if (!looksLikeFriendLink(token)) return null;
  const { rows } = await withActor(pool, null, (tx) => tx.query("select app.friend_public_view($1) as v", [hashFriendToken(token)]));
  return (rows[0]?.v as VistaDeAmigos | null) ?? null;
}

export type ResultadoDeAviso = "ok" | "repetido" | "apagado" | "limite" | "invalido" | "no_existe";

export async function friendNoticeAdd(pool: Pool, token: string, de: number, a: number, monto: number): Promise<ResultadoDeAviso> {
  if (!looksLikeFriendLink(token)) return "no_existe";
  const { rows } = await withActor(pool, null, (tx) => tx.query("select app.friend_notice_add($1, $2, $3, $4) as r", [hashFriendToken(token), de, a, monto]));
  return rows[0].r as ResultadoDeAviso;
}

export async function friendLinkOpen(pool: Pool, token: string): Promise<void> {
  await withActor(pool, null, (tx) => tx.query("select app.friend_link_open($1)", [hashFriendToken(token)]));
}

export async function friendPublicPhoto(pool: Pool, token: string): Promise<{ huella: string; tipo: string; datos: Buffer } | null> {
  if (!looksLikeFriendLink(token)) return null;
  const { rows } = await withActor(pool, null, (tx) => tx.query("select * from app.friend_public_photo($1)", [hashFriendToken(token)]));
  return rows[0] ?? null;
}
