/** Lo que no pide pantalla: partir el texto libre de «Añadir al súper» y agrupar la lista por lugar. */

export interface Cosa {
  cosa: string;
  cantidad: string | null;
}

const UNIDAD = "kg|kilos?|gr?|gramos?|l|lt|litros?|ml|piezas?|pzas?|cajas?|paquetes?|latas?|bolsas?|botellas?|docenas?|rollos?";
const CON_NUMERO = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNIDAD})?\\b\\.?\\s*(?:de\\s+)?(.*)$`, "i");
const MAXIMO = 20;

/**
 * «2 leches, pan» son dos cosas: «leches» (2) y «pan». Una parte que solo dice una medida («Leche, 2 litros») es la cantidad
 * de la anterior. Separa por coma, punto y coma o renglón.
 */
export function analizarLista(texto: string): Cosa[] {
  const cosas: Cosa[] = [];
  for (const parte of texto.split(/[,;\n]/)) {
    const limpia = parte.replace(/^\s*[-•*]\s*/, "").trim();
    if (!limpia) continue;
    const m = CON_NUMERO.exec(limpia);
    if (!m) {
      cosas.push({ cosa: limpia, cantidad: null });
      continue;
    }
    const cantidad = [m[1], m[2]].filter(Boolean).join(" ");
    const resto = m[3]!.trim();
    if (resto) cosas.push({ cosa: resto, cantidad });
    else if (m[2] && cosas.length && !cosas[cosas.length - 1]!.cantidad) cosas[cosas.length - 1]!.cantidad = cantidad;
    // un número suelto («3») no dice qué es: se ignora
  }
  return cosas.slice(0, MAXIMO).map((c) => ({ ...c, cosa: c.cosa.slice(0, 200) }));
}

export const LUGARES: readonly string[] = ["Súper", "Mercado", "Tianguis", "Farmacia", "Otro"];

/** Con un toque el lugar pasa al siguiente de la lista (sin «Otro»); «Otro» o sin lugar empieza por el primero. */
export function siguienteLugar(actual: string | null, lugares: readonly string[] = LUGARES): string {
  const fijos = lugares.filter((l) => l !== "Otro");
  const base = fijos.length ? fijos : lugares;
  const i = actual ? base.indexOf(actual) : -1;
  return base[(i + 1) % base.length]!;
}

/** Agrupa por lugar en el orden de la lista; lo que no tiene lugar va al final, y si nada lo tiene, todo en un solo grupo. */
export function agruparPorLugar<T extends { lugar: string | null }>(filas: T[], lugares: readonly string[] = LUGARES): { lugar: string | null; filas: T[] }[] {
  const orden = (l: string | null) => (l === null ? 99 : lugares.includes(l) ? lugares.indexOf(l) : 50);
  const grupos = new Map<string | null, T[]>();
  for (const f of filas) grupos.set(f.lugar, [...(grupos.get(f.lugar) ?? []), f]);
  const lista = [...grupos.entries()].sort((a, b) => orden(a[0]) - orden(b[0]) || String(a[0]).localeCompare(String(b[0]), "es")).map(([lugar, filas]) => ({ lugar, filas }));
  return lista;
}
