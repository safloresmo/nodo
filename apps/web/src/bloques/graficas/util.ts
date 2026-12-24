import { type RefObject, useEffect, useState } from "react";
import { type FormatoCifra, monedaTexto, numero, pesos } from "../../lib/formato.ts";
import { PALABRA, estaOculto } from "../../lib/oculto.ts";

/** El ancho en píxeles de un elemento, al día cuando cambia el tamaño de la ventana. */
export function useAncho(ref: RefObject<HTMLElement | null>, inicial = 320): number {
  const [ancho, setAncho] = useState(inicial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setAncho(Math.round(el.getBoundingClientRect().width) || inicial);
    const o = new ResizeObserver(([e]) => e && setAncho(Math.round(e.contentRect.width) || inicial));
    o.observe(el);
    return () => o.disconnect();
  }, [ref, inicial]);
  return ancho;
}

/** Marcas «bonitas» (1, 2, 5 por potencia de diez) que cubren de `min` a `max`. */
export function marcas(min: number, max: number, cuantas = 4): { ticks: number[]; min: number; max: number } {
  if (!(max > min)) {
    const base = Math.abs(max) || 1;
    return marcas(min - base * 0.5, max + base * 0.5, cuantas);
  }
  const crudo = (max - min) / cuantas;
  const pot = 10 ** Math.floor(Math.log10(crudo));
  const paso = [1, 2, 2.5, 5, 10].map((f) => f * pot).find((p) => p >= crudo) ?? 10 * pot;
  const lo = Math.floor(min / paso) * paso;
  const hi = Math.ceil(max / paso) * paso;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + paso / 2; t += paso) ticks.push(Math.round(t * 1e6) / 1e6);
  return { ticks, min: lo, max: hi };
}

const formatoCorto = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });
/** Un valor para un eje o dentro de una marca: «$12 mil», «$1.2 M»; sin moneda ni centavos. */
export function compacto(valor: number, formato: FormatoCifra, moneda?: string): string {
  if ((formato === "dinero" || formato === "medida") && estaOculto()) return PALABRA;
  if (formato === "porcentaje") return `${numero(valor)} %`;
  const v = formato === "dinero" ? valor / 100 : valor;
  const a = Math.abs(v);
  const signo = v < 0 && Math.round(a * 10) > 0 ? "−" : ""; // nunca «-$0»
  const prefijo = formato === "dinero" ? "$" : "";
  const sufijo = formato === "dinero" && moneda && moneda !== "MXN" ? ` ${moneda}` : "";
  if (a >= 1_000_000) return `${signo}${prefijo}${formatoCorto.format(a / 1_000_000)} M${sufijo}`;
  if (a >= 10_000) return `${signo}${prefijo}${formatoCorto.format(a / 1000)} mil${sufijo}`;
  return `${signo}${prefijo}${new Intl.NumberFormat("es-MX", { maximumFractionDigits: a < 100 && formato === "numero" ? 1 : 0 }).format(a)}${sufijo}`;
}

/** Lo que se dice de una parte del total: «24 %», o «menos de 1 %». */
export const porciento = (parte: number, total: number): string => {
  if (total <= 0) return "0 %";
  const p = (parte / total) * 100;
  return p > 0 && p < 1 ? "menos de 1 %" : `${Math.round(p)} %`;
};

/** Una cifra completa para la lectura de una gráfica: pesos con centavos, y la moneda solo si no son pesos. */
export const corto = (valor: number, formato: FormatoCifra, moneda?: string): string =>
  formato === "medida" ? (estaOculto() ? PALABRA : numero(valor)) : formato === "dinero" ? (moneda && moneda !== "MXN" ? monedaTexto(valor, moneda) : pesos(valor)) : formato === "porcentaje" ? `${numero(valor)} %` : numero(valor);
