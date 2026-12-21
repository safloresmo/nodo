import { normalizeConcept, pesosToCents } from "@nodo/core";
import { comercioNormalizado } from "./cargos-repetidos.ts";

// Lee una frase como «súper 350 nu» y dice lo que entendió. Sin red y sin adivinar: lo dudoso queda en null.

export interface FraseLeida {
  clase: "gasto" | "ingreso";
  /** Centavos enteros. */
  monto: number | null;
  concepto: string | null;
  /** El id de la cuenta. */
  cuenta: string | null;
  /** La frase nombra una cuenta, pero coincide con más de una. */
  cuentaDudosa: boolean;
  /** El id de la categoría que esa persona ya usó con ese comercio. */
  categoria: string | null;
  fecha: string | null;
  /** Lo que no se pudo decidir, en palabras de quien lo lee. */
  dudas: string[];
}
export interface ContextoDeFrase {
  hoy: string;
  cuentas: { cuenta: string; nombre: string }[];
  categorias: { categoria: string; nombre: string; tipo?: string | null }[];
  /** Del más nuevo al más viejo, como los lee la API. */
  movimientos: { concepto?: string | undefined; categoria?: string | null | undefined }[];
}

export { comercioNormalizado };
/** Mismo comercio: iguales, o uno empieza con el otro («oxxo» y «oxxo eleven»). */
export const mismoComercioAlInicio = (a: string, b: string): boolean => a !== "" && b !== "" && (a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `));

/** La categoría que usó con ese comercio: la de su única compra anterior, o la que repite en al menos 2 de las últimas 3. */
export function categoriaAprendida(concepto: string, movimientos: ContextoDeFrase["movimientos"]): string | null {
  const clave = comercioNormalizado(concepto);
  const de = (igual: (a: string) => boolean) => movimientos.filter((m) => m.concepto && igual(comercioNormalizado(m.concepto))).slice(0, 3);
  // «Uber» no toma lo de «Uber Eats» si ya hay compras de «Uber»
  const iguales = de((a) => a !== "" && a === clave);
  const ultimos = iguales.length ? iguales : de((a) => mismoComercioAlInicio(a, clave));
  if (ultimos.length === 1) return ultimos[0]!.categoria ?? null;
  const votos = new Map<string, number>();
  for (const m of ultimos) if (m.categoria) votos.set(m.categoria, (votos.get(m.categoria) ?? 0) + 1);
  return [...votos].find(([, n]) => n >= 2)?.[0] ?? null;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const mesDe = (n: string): number => {
  const t = n.replace(/\.$/, "");
  const i = MESES_LARGOS.indexOf(t);
  return i >= 0 ? i + 1 : t === "sept" ? 9 : MESES.indexOf(t) + 1;
};
const PALABRAS_DE_NUMERO = new Set(["mil", "cien", "ciento", "quinientos", "doscientos", "trescientos", "cuatrocientos", "seiscientos", "setecientos", "ochocientos", "novecientos", "millon"]);
const RELLENO = new Set(["gaste", "gasto", "pague", "compre", "anota", "anotar", "en", "de", "un", "una"]);
const MONTO = /^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;
const PARECE_MONTO = /^\$?\d[\d.,]*$|^\$?\d+k$/;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dia = (hoy: string, d: number) => iso(Date.parse(`${hoy}T00:00:00Z`) + d * 86_400_000);

function diaYMes(hoy: string, d: number, mes: number): string | null {
  const anio = Number(hoy.slice(0, 4));
  for (const a of [anio, anio - 1]) {
    const f = iso(Date.UTC(a, mes - 1, d));
    if (f.slice(5, 7) === String(mes).padStart(2, "0") && Number(f.slice(8)) === d && f <= hoy) return f;
  }
  return null;
}

const DOS_CUENTAS = "Dos cuentas coinciden: elige una.";
export function leerFrase(texto: string, ctx: ContextoDeFrase): FraseLeida {
  const t = texto.trim().split(/\s+/).filter(Boolean);
  const n = t.map((x) => normalizeConcept(x));
  const usado = new Set<number>();
  const libre = (i: number) => i < t.length && !usado.has(i);
  const dudas: string[] = [];
  let clase: FraseLeida["clase"] = "gasto";
  let fecha: string | null = null;

  for (let i = 0; i < t.length; i++) {
    if (n[i] === "ingreso" || n[i] === "cobre") (clase = "ingreso"), usado.add(i);
    else if (n[i] === "me" && (n[i + 1] === "pagaron" || n[i + 1] === "depositaron")) (clase = "ingreso"), usado.add(i).add(i + 1);
    else if (n[i] === "hoy" || n[i] === "ayer" || n[i] === "anteayer" || n[i] === "antier") {
      fecha = dia(ctx.hoy, n[i] === "hoy" ? 0 : n[i] === "ayer" ? -1 : -2);
      usado.add(i);
    } else if (/^\d{1,2}$/.test(n[i]!)) {
      const m = n[i + 1] === "de" ? i + 2 : i + 1;
      const mes = n[m] ? mesDe(n[m]!) : 0;
      if (mes && libre(m)) {
        fecha = diaYMes(ctx.hoy, Number(n[i]), mes);
        if (fecha) for (let k = i; k <= m; k++) usado.add(k);
        else dudas.push("No entendí la fecha.");
      }
    }
  }

  // «mil 200» o «1k»: no se adivina
  let dudoso = false;
  for (let i = 0; i < t.length; i++) {
    if (libre(i) && (PALABRAS_DE_NUMERO.has(n[i]!) || /^\d+k$/.test(n[i]!) || (PARECE_MONTO.test(t[i]!) && !MONTO.test(t[i]!)))) (dudoso = true), usado.add(i);
  }
  const candidatos = t.map((x, i) => i).filter((i) => libre(i) && MONTO.test(t[i]!));
  // «3 boletos 450» u «Oxxo 7 eleven 120»: un entero chico seguido de una palabra, con otro monto en la frase, es parte del nombre
  const parteDelNombre = (i: number) => candidatos.length > 1 && /^\d+$/.test(t[i]!) && Number(t[i]) <= 20 && libre(i + 1) && !MONTO.test(t[i + 1]!);
  const montos = candidatos.filter((i) => !parteDelNombre(i));
  let monto: number | null = null;
  if (dudoso) dudas.push("No entendí el monto: escríbelo con números, como 1200.");
  else if (montos.length > 1) dudas.push("Veo más de un monto: anota uno solo.");
  else if (montos.length === 1) {
    monto = pesosToCents(t[montos[0]!]!.replace(/^\$/, "").replace(/,/g, ""));
    if (!monto || monto <= 0) (monto = null), dudas.push("No entendí el monto.");
  } else dudas.push("No encontré el monto.");
  if (dudoso || montos.length > 1) for (const i of montos) usado.add(i);
  else if (montos.length === 1) usado.add(montos[0]!);

  // la cuenta: su nombre completo gana; si no, una palabra de su nombre, siempre que solo una cuenta la tenga
  let cuenta: string | null = null;
  const POCO = new Set(["de", "la", "el", "cuenta", "tarjeta", "banco", "debito", "credito"]);
  const enFrase = (partes: string[]): number => t.findIndex((_, i) => partes.every((p, k) => libre(i + k) && n[i + k] === p));
  const completas = ctx.cuentas.map((c) => ({ c, partes: normalizeConcept(c.nombre).split(" ") })).filter((x) => enFrase(x.partes) >= 0);
  const largo = Math.max(0, ...completas.map((x) => x.partes.length));
  const mejores = completas.filter((x) => x.partes.length === largo);
  let quitar: number[] = [];
  if (mejores.length === 1) {
    cuenta = mejores[0]!.c.cuenta;
    const i = enFrase(mejores[0]!.partes);
    quitar = mejores[0]!.partes.map((_, k) => i + k);
  } else if (mejores.length > 1) dudas.push(DOS_CUENTAS);
  else {
    const por = ctx.cuentas.filter((c) => normalizeConcept(c.nombre).split(" ").some((p) => p.length > 1 && !POCO.has(p) && t.some((_, i) => libre(i) && n[i] === p)));
    if (por.length === 1) {
      cuenta = por[0]!.cuenta;
      const nombre = normalizeConcept(por[0]!.nombre).split(" ");
      quitar = t.map((_, i) => i).filter((i) => libre(i) && nombre.includes(n[i]!) && !POCO.has(n[i]!));
    } else if (por.length > 1) dudas.push(DOS_CUENTAS);
  }
  for (const i of quitar) {
    usado.add(i);
    if (libre(i - 1) && (n[i - 1] === "con" || n[i - 1] === "en")) usado.add(i - 1);
  }

  const resto = t.filter((x, i) => libre(i) && n[i] !== "pesos" && n[i] !== "mxn");
  while (resto.length && RELLENO.has(normalizeConcept(resto[0]!))) resto.shift();
  const concepto = resto.join(" ").slice(0, 120) || null;
  const aprendida = concepto ? categoriaAprendida(concepto, ctx.movimientos) : null;
  const categoria = ctx.categorias.some((c) => c.categoria === aprendida && (clase === "ingreso" ? c.tipo !== "gasto" : c.tipo !== "ingreso")) ? aprendida : null;
  return { clase, monto, concepto, cuenta, cuentaDudosa: dudas.includes(DOS_CUENTAS), categoria, fecha, dudas };
}
