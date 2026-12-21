import { type Currency, centsToPesos, formatMoney, pesosToCents } from "@nodo/core";
import { PALABRA, estaOculto, taparImportes } from "./oculto.ts";

// Dar formato a lo que llega de las acciones: dinero en centavos, fechas AAAA-MM-DD, valores de campo.

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const parte = (opciones: Intl.DateTimeFormatOptions, iso: string) => new Intl.DateTimeFormat("es-MX", { ...opciones, timeZone: "UTC" }).format(utc(iso)).replace(/\./g, "");

export const esFecha = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** «mar 15»; con el mes si no es el de `hoy`, y con el año si tampoco es este año («jue 9 dic 2027»). */
export const fechaCorta = (iso: string, hoy: string = hoyLocal()) => {
  const mismoAnio = iso.slice(0, 4) === hoy.slice(0, 4);
  const mismoMes = mismoAnio && iso.slice(5, 7) === hoy.slice(5, 7);
  return `${parte({ weekday: "short" }, iso)} ${Number(iso.slice(8))}${mismoMes ? "" : ` ${parte({ month: "short" }, iso)}`}${mismoAnio ? "" : ` ${iso.slice(0, 4)}`}`;
};
/** «martes 15 de diciembre» */
export const fechaLarga = (iso: string) => parte({ weekday: "long", day: "numeric", month: "long" }, iso);
/** «diciembre de 2026» */
export const mesDe = (iso: string) => parte({ month: "long", year: "numeric" }, iso);
/** Fecha de hoy en el navegador, AAAA-MM-DD. */
export const hoyLocal = () => new Intl.DateTimeFormat("en-CA").format(new Date());
/** Suma días a una fecha AAAA-MM-DD. */
export const masDias = (iso: string, n: number) => new Date(utc(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);

// En modo oculto la cifra deja de existir: quien escucha oye «oculto» y el número no queda escrito.
const tapar = (texto: string) => (estaOculto() ? PALABRA : texto);

/** «$1,234.56», sin la moneda: para columnas donde cabe poco. */
export const pesos = (centavos: number) => tapar(formatMoney(centavos, "MXN").replace(/ MXN$/, ""));
/** «$1,235», pesos enteros: para marcas dentro de una gráfica. */
export const pesosEnteros = (centavos: number) => tapar(formatMoney(Math.round(centavos / 100) * 100, "MXN").replace(/\.00 MXN$/, ""));
/** Pesos con la moneda aparte, para poner la moneda más chica junto a una cifra grande. */
export const dinero = (centavos: number, moneda: string | undefined): { monto: string; moneda: string } => ({
  monto: pesos(centavos),
  moneda: moneda ?? "MXN",
});
export const monedaTexto = (centavos: number, moneda: string | undefined) => tapar(formatMoney(centavos, (moneda ?? "MXN") as Currency));

/** Un monto en pesos escrito como «1234.56» (no en centavos). Si no se entiende, se deja igual. */
export const montoTexto = (monto: string, moneda = "MXN") => {
  const centavos = pesosToCents(monto);
  if (centavos === null) return monto;
  return moneda === "MXN" ? pesos(centavos) : monedaTexto(centavos, moneda);
};

/** Un negativo a la vista lleva el signo menos «−», no el guion. Solo para mostrar: nunca en un campo ni en un dato. */
export const conMenos = (texto: string) => texto.replace("-", "−");

export const numero = (n: number) => conMenos(new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(n));

export type FormatoCifra = "dinero" | "numero" | "porcentaje" | "medida";

/** Una cifra de un bloque en una sola cadena: dinero con su moneda, un porcentaje, un número o una medida. */
export const cifraTexto = (valor: number, formato: FormatoCifra, moneda?: string) =>
  formato === "dinero" ? monedaTexto(valor, moneda) : formato === "porcentaje" ? `${numero(valor)} %` : formato === "medida" ? tapar(numero(valor)) : numero(valor);

/** Lo que cambió una serie, contado desde su primer punto con valor distinto de cero: un mes en cero no es una base. Sin base o sin puntos después, null. */
export function cambioDeSerie(serie: { fecha: string; valor: number }[], formato: FormatoCifra, moneda?: string): string | null {
  const i = serie.findIndex((p) => p.valor !== 0);
  if (i < 0 || i >= serie.length - 1) return null;
  const dif = serie.at(-1)!.valor - serie[i]!.valor;
  return `${dif === 0 ? "Sin cambio" : `${dif > 0 ? "Subió" : "Bajó"} ${cifraTexto(Math.abs(dif), formato, moneda)}`} desde el ${fechaCorta(serie[i]!.fecha)}`;
}

/** El valor de un campo de un registro para mostrarlo; null cuando no hay nada que decir. */
export function valorTexto(tipo: string, valor: unknown): string | null {
  if (valor === null || valor === undefined || valor === "" || tipo === "imagen") return null;
  if (tipo === "dinero" && typeof valor === "number") return pesos(valor);
  if (tipo === "fecha" && esFecha(valor)) return fechaCorta(valor);
  if (tipo === "booleano") return valor ? "Sí" : "No";
  if ((tipo === "numero" || tipo === "entero") && typeof valor === "number") return numero(valor);
  if (tipo === "medida" && typeof valor === "number") return tapar(numero(valor));
  if (Array.isArray(valor)) return taparImportes(valor.join(", "));
  return taparImportes(String(valor));
}

/** Lo que va en un campo de formulario al editar un valor existente. */
export function aCampo(tipo: string, valor: unknown): string | boolean {
  if (tipo === "booleano") return valor === true;
  if (valor === null || valor === undefined) return "";
  if (tipo === "dinero" && typeof valor === "number") return centsToPesos(valor);
  if (Array.isArray(valor)) return valor.join(", ");
  return String(valor);
}

/** «15 dic» */
export const diaMes = (iso: string) => `${Number(iso.slice(8))} ${parte({ month: "short" }, iso)}`;
/** El lunes de la semana que contiene la fecha. */
export const lunesDe = (iso: string) => masDias(iso, -((utc(iso).getUTCDay() + 6) % 7));

/** Cómo se llama cada clase de cuenta de Finanzas. */
export const NOMBRE_DE_CLASE: Record<string, string> = { efectivo: "Efectivo", corriente: "Corriente", ahorro: "Ahorro", inversion: "Inversión", retiro: "Retiro", credito: "Tarjeta", prestamo: "Préstamo" };
