import { normalizeConcept } from "@nodo/core";
import { diasEntre, sumarDias } from "./calculos.ts";

export interface Compra {
  cosa: string;
  cantidad: string | null;
  lugar: string | null;
  comprado_el: string;
}
export interface DeSiempre {
  cosa: string;
  cantidad: string | null;
  lugar: string | null;
  dias_desde: number;
  cada_dias: number;
}

export const VENTANA_DIAS = 180;
const mediana = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Lo que la casa compra seguido y ya toca volver a comprar: 3 días de compra o más, y pasó el 80 % de su mediana entre compras. */
export function loDeSiempre(compras: Compra[], pendientes: string[], hoy: string, limite = 8): DeSiempre[] {
  const desde = sumarDias(hoy, -VENTANA_DIAS);
  const ya = new Set(pendientes.map(normalizeConcept));
  const por = new Map<string, Compra[]>();
  for (const c of compras) {
    const dia = c.comprado_el.slice(0, 10);
    if (dia < desde || dia > hoy) continue;
    const k = normalizeConcept(c.cosa);
    if (!k || ya.has(k)) continue;
    por.set(k, [...(por.get(k) ?? []), { ...c, comprado_el: dia }]);
  }
  const salida: (DeSiempre & { pasado: number })[] = [];
  for (const lista of por.values()) {
    const dias = [...new Set(lista.map((c) => c.comprado_el))].sort();
    if (dias.length < 3) continue;
    const med = mediana(dias.slice(1).map((d, i) => diasEntre(dias[i]!, d)));
    const pasados = diasEntre(dias.at(-1)!, hoy);
    if (pasados < 0.8 * med || pasados > Math.max(30, 3 * med)) continue;
    const ultima = lista.filter((c) => c.comprado_el === dias.at(-1)).at(-1)!;
    salida.push({ cosa: ultima.cosa.trim(), cantidad: ultima.cantidad, lugar: ultima.lugar, dias_desde: pasados, cada_dias: Math.max(1, Math.round(med)), pasado: pasados / med });
  }
  return salida.sort((a, b) => b.pasado - a.pasado || a.cosa.localeCompare(b.cosa, "es")).slice(0, limite).map(({ pasado: _, ...x }) => x);
}
