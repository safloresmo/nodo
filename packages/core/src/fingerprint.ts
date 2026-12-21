import { isCents } from "./money.ts";
import { isCalendarDate } from "./dates.ts";

/** Minúsculas, sin acentos ni espacios dobles; la barra se vuelve espacio porque separa las partes de la huella. */
export const normalizeConcept = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[|\s]+/g, " ")
    .trim()
    .slice(0, 80);

/** `mov|AAAA-MM-DD|centavos|concepto`, o null si falta algo para armarla. */
export function movementFingerprint(movement: { date: unknown; cents: unknown; concept: unknown }): string | null {
  const { date, cents, concept } = movement;
  if (!isCalendarDate(date) || !isCents(cents) || typeof concept !== "string") return null;
  const normalized = normalizeConcept(concept);
  return normalized ? `mov|${date}|${cents}|${normalized}` : null;
}

/** Un prefijo repetido ("mov|mov|…") es un descuido de quien la arma: queda uno solo. */
export const collapseRepeatedPrefix = (fingerprint: string): string => fingerprint.replace(/^([a-z0-9_-]+)\|(?:\1\|)+/i, "$1|");
