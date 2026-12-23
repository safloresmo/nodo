import { pesosToCents } from "@nodo/core";

/** Lo que se pudo leer de la notificación de un pago (Google Wallet o el banco, en Android). */
export interface AvisoLeido {
  monto: string | null;
  moneda: "MXN" | "USD";
  comercio: string | null;
  terminacion: string | null;
}

const DINERO = /(US\$|USD|MX\$|MXN|\$)\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?:\s?(USD|MXN))?/i;
const TERMINACION = /(?:•+|\*{2,}|x{2,}|terminaci[oó]n|terminada en|ending in)\s*(\d{4})\b/i;
const EN_COMERCIO = /\ben\s+(.+?)(?:\s+con\b|\s+el\b|[.,;\n]|$)/i;

/** Saca monto, moneda, comercio y terminación del título y el texto de una notificación. Lo que no se entiende queda en null: nunca se adivina un monto. */
export function leerAvisoDeTelefono(titulo: string | undefined, texto: string | undefined): AvisoLeido {
  const todo = [titulo, texto].filter(Boolean).join("\n");
  const d = DINERO.exec(todo);
  const monto = d && pesosToCents(d[2]) ? d[2]!.replace(/,/g, "") : null;
  const usd = !!d && (/US/i.test(d[1]!) || /USD/i.test(d[3] ?? ""));
  const terminacion = TERMINACION.exec(todo)?.[1] ?? null;
  const enTexto = texto ? EN_COMERCIO.exec(texto)?.[1]?.trim() : undefined;
  // sin «en …» en el texto, el título suele ser el comercio, salvo que solo traiga el monto
  const tituloLimpio = titulo?.trim() && !DINERO.test(titulo) ? titulo.trim() : undefined;
  const comercio = (enTexto && !DINERO.test(enTexto) ? enTexto : tituloLimpio)?.slice(0, 200) ?? null;
  return { monto, moneda: usd ? "USD" : "MXN", comercio, terminacion };
}

/** El nombre de la tarjeta que guardó el aviso en su nota. */
export const tarjetaDeNota = (nota: string | null | undefined): string | undefined => /^Tarjeta: (.+)$/.exec(nota ?? "")?.[1];

/** La cuenta cuyo nombre coincide con el nombre de la tarjeta que da la Cartera del iPhone («Nu», «BBVA Azul»), si es una sola. */
export function cuentaPorNombreDeTarjeta<C extends { d: { nombre: string } }>(cuentas: C[], tarjeta: string | null | undefined): C | null {
  const t = tarjeta?.trim().toLowerCase();
  if (!t) return null;
  const hay = cuentas.filter((c) => {
    const n = c.d.nombre.toLowerCase();
    return n === t || t.includes(n) || n.includes(t);
  });
  return hay.length === 1 ? hay[0]! : null;
}
