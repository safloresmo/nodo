import { normalizeConcept } from "@nodo/core";
import { diasEntre, sumarMeses } from "./calculos.ts";

// Los cálculos del Inventario de Casa. Puros: la fecha de hoy llega como argumento y el dinero va en centavos enteros.
// El total es lo que COSTÓ cada cosa (y lo gastado en ella), nunca lo que vale hoy; una cosa sin precio no suma y se cuenta aparte.

export interface Cosa {
  id: string;
  version: number;
  nombre: string;
  cuarto: string | null;
  tipo: string | null;
  costo: number | null;
  compra_el: string | null;
  tienda: string | null;
  modelo: string | null;
  serie: string | null;
  garantia: string | null;
  estado: "Tengo" | "Dada" | "Vendida";
  salio_el: string | null;
  vendida_en: number | null;
  deseado: string | null;
  nota: string | null;
}
export interface Papel {
  id: string;
  version: number;
  cosa: string;
  tipo: string;
  fecha: string | null;
  texto: string | null;
  enlace: string | null;
}
export interface Arreglo {
  id: string;
  cosa: string;
  fecha: string;
  que: string;
  costo: number | null;
  quehacer: string | null;
}
export interface Garantia {
  id: string;
  concepto: string;
  fecha: string;
  hecho: boolean;
  compra_el: string | null;
  garantia_meses: number | null;
  aviso_dias: number | null;
}

/** Qué dibujo lleva una cosa sin foto: el tipo que se dijo o, si no, el que se adivina del nombre. */
export function tipoDe(nombre: string, tipo: string | null): string {
  if (tipo && tipo !== "Otro") return tipo;
  const n = normalizeConcept(nombre);
  const pistas: [RegExp, string][] = [[/refri|nevera|congelador/, "Refrigerador"], [/estufa|horno|parrilla/, "Estufa"], [/cafet/, "Cafetera"], [/licuadora|batidora/, "Licuadora"], [/tele|pantalla|monitor/, "Televisión"], [/mesa|escritorio|comedor/, "Mesa"], [/lavadora|secadora/, "Lavadora"], [/cama|colchon|litera/, "Cama"], [/sillon|sofa|silla/, "Sillón"], [/computadora|laptop|compu|tablet|impresora/, "Computadora"], [/herramienta|taladro|martillo|sierra|caja de herr/, "Herramienta"], [/bici|patineta|scooter/, "Bicicleta"]];
  return pistas.find(([re]) => re.test(n))?.[1] ?? "Otro";
}

export interface FilaDeCuarto {
  cuarto: string;
  cosas: number;
  total: number;
  sin_precio: number;
}
export interface Totales {
  cosas: number;
  total: number;
  sin_precio: number;
  cuartos: FilaDeCuarto[];
}
export const SIN_CUARTO = "Sin cuarto";

/** Lo que hay (no lo dado ni lo vendido), por cuarto: de más a menos costo, y a igualdad por nombre. Lo sin precio no suma. */
export function totales(cosas: Pick<Cosa, "cuarto" | "costo" | "estado">[], cuartosSinCosas: string[] = []): Totales {
  const por = new Map<string, FilaDeCuarto>();
  for (const c of cuartosSinCosas) por.set(c, { cuarto: c, cosas: 0, total: 0, sin_precio: 0 });
  let total = 0;
  let n = 0;
  let sin = 0;
  for (const c of cosas) {
    if (c.estado !== "Tengo") continue;
    const k = c.cuarto ?? SIN_CUARTO;
    const f = por.get(k) ?? { cuarto: k, cosas: 0, total: 0, sin_precio: 0 };
    f.cosas++;
    n++;
    if (c.costo === null) {
      f.sin_precio++;
      sin++;
    } else {
      f.total += c.costo;
      total += c.costo;
    }
    por.set(k, f);
  }
  const cuartos = [...por.values()].sort((a, b) => b.total - a.total || b.cosas - a.cosas || a.cuarto.localeCompare(b.cuarto, "es"));
  return { cosas: n, total, sin_precio: sin, cuartos };
}

export interface EstadoDeGarantia {
  /** «sin»: no hay garantía; «vigente»; «vencida»; «cumplida»: la persona ya la dio por hecha. */
  estado: "sin" | "vigente" | "vencida" | "cumplida";
  hasta: string | null;
  /** Días que faltan (negativo: venció hace tantos). */
  dias: number | null;
  /** De cuántos meses fue, si se sabe. */
  meses: number | null;
  /** 0 a 100 del tiempo que ya pasó, si se sabe cuándo empezó. */
  avance: number | null;
  desde: string | null;
  dias_total: number | null;
  dias_pasados: number | null;
  /** Cuándo avisa Nodo (la fecha menos los días de aviso) mientras siga vigente. */
  avisa_el: string | null;
  aviso_dias: number | null;
}
export const SIN_GARANTIA: EstadoDeGarantia = { estado: "sin", hasta: null, dias: null, meses: null, avance: null, desde: null, dias_total: null, dias_pasados: null, avisa_el: null, aviso_dias: null };

/** Cuántos meses completos hay de `a` a `b` (mes de calendario: del 31 de enero al 28 de febrero hay uno). */
export function mesesEntre(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number) as [number, number, number];
  const [yb, mb, db] = b.split("-").map(Number) as [number, number, number];
  let m = (yb - ya) * 12 + (mb - ma);
  if (db < da && sumarMeses(a, m) > b) m--;
  return Math.max(0, m);
}

/** La garantía de una cosa: el vencimiento de siempre al que está ligada (la fecha de compra y los meses se leen de ahí). */
export function estadoDeGarantia(g: Garantia | null | undefined, compraDeLaCosa: string | null, hoy: string): EstadoDeGarantia {
  if (!g) return SIN_GARANTIA;
  const desde = g.compra_el ?? compraDeLaCosa;
  const meses = g.garantia_meses ?? (desde ? mesesEntre(desde, g.fecha) : null);
  const total = desde ? diasEntre(g.fecha, desde) : null;
  const pasados = desde ? Math.max(0, diasEntre(hoy, desde)) : null;
  const dias = diasEntre(g.fecha, hoy);
  const estado = g.hecho ? "cumplida" : dias < 0 ? "vencida" : "vigente";
  const aviso = g.aviso_dias ?? 7;
  return { estado, hasta: g.fecha, dias, meses, desde, dias_total: total && total > 0 ? total : null, dias_pasados: pasados, avance: total && total > 0 && pasados !== null ? Math.min(100, Math.round((pasados / total) * 1000) / 10) : null, avisa_el: estado === "vigente" ? restar(g.fecha, aviso) : null, aviso_dias: aviso };
}
const restar = (f: string, dias: number) => new Date(Date.parse(`${f}T00:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);

/** «1 año y 9 meses», «3 meses», «menos de un mes»; null si no se sabe desde cuándo. */
export function tiempoDeUso(compra: string | null, hoy: string): { meses: number; texto: string } | null {
  if (!compra || compra > hoy) return null;
  const m = mesesEntre(compra, hoy);
  const a = Math.floor(m / 12);
  const r = m % 12;
  const anios = a === 1 ? "1 año" : `${a} años`;
  const mes = r === 1 ? "1 mes" : `${r} meses`;
  const texto = m < 1 ? "menos de un mes" : a === 0 ? mes : r === 0 ? anios : `${anios} y ${mes}`;
  return { meses: m, texto };
}

/** Lo que se ha gastado en una cosa: lo que costó más cada arreglo con costo. */
export function gastadoEn(cosa: Pick<Cosa, "costo">, arreglos: Pick<Arreglo, "costo">[]): { total: number; compra: number; arreglos: number; sin_precio: boolean } {
  const a = arreglos.reduce((s, x) => s + (x.costo ?? 0), 0);
  return { total: (cosa.costo ?? 0) + a, compra: cosa.costo ?? 0, arreglos: a, sin_precio: cosa.costo === null };
}
/** Unos tantos pesos por mes de uso (centavos redondeados); null si no hay con qué. Con menos de un mes se cuenta uno. */
export const costoPorMes = (gastado: number, meses: number | null): number | null => (meses === null || gastado <= 0 ? null : Math.round(gastado / Math.max(1, meses)));

/** Los últimos cuatro caracteres de una serie, para enseñar «termina en 4060». */
export const terminaEn = (serie: string | null): string | null => (serie && serie.trim() ? serie.trim().slice(-4) : null);

export interface Propuesta {
  cosa: string;
  nombre: string;
  vencimiento: string;
  concepto: string;
  fecha: string;
}
/**
 * Garantías que ya existen como vencimiento y parecen de una cosa: el nombre de uno contiene el del otro. Solo propone, nunca
 * liga: quien decide es la persona. Un vencimiento ya ligado a una cosa no se vuelve a proponer.
 */
export function proponerLigas(cosas: Pick<Cosa, "id" | "nombre" | "garantia" | "estado">[], vencimientos: (Garantia & { tipo: string | null })[]): Propuesta[] {
  const ligados = new Set(cosas.map((c) => c.garantia).filter(Boolean));
  const salida: Propuesta[] = [];
  for (const c of cosas) {
    if (c.garantia || c.estado !== "Tengo") continue;
    const n = normalizeConcept(c.nombre);
    if (n.length < 3) continue;
    for (const v of vencimientos) {
      if (v.hecho || ligados.has(v.id) || !(v.tipo === "Garantía" || v.garantia_meses !== null)) continue;
      const k = normalizeConcept(v.concepto);
      if (k.includes(n) || n.includes(k)) salida.push({ cosa: c.id, nombre: c.nombre, vencimiento: v.id, concepto: v.concepto, fecha: v.fecha });
    }
  }
  return salida;
}

export interface Hallazgo {
  tipo: "cosa" | "papel";
  /** La cosa a la que lleva (la del papel, si es un papel). */
  cosa: string;
  papel: string | null;
  titulo: string;
  detalle: string | null;
}
/** Cada palabra buscada debe aparecer (sin importar mayúsculas ni acentos) en la cosa o en el papel. Primero las cosas. */
export function buscarEnInventario(texto: string, cosas: Cosa[], papeles: Papel[]): Hallazgo[] {
  const palabras = normalizeConcept(texto).split(" ").filter(Boolean);
  if (palabras.length === 0) return [];
  const coincide = (...partes: (string | null)[]) => {
    const h = normalizeConcept(partes.filter(Boolean).join(" "));
    return palabras.every((p) => h.includes(p));
  };
  const vivas = new Map(cosas.map((c) => [c.id, c]));
  const de: Hallazgo[] = cosas.filter((c) => coincide(c.nombre, c.tipo, c.cuarto, c.tienda, c.modelo, c.serie, c.nota)).map((c) => ({ tipo: "cosa", cosa: c.id, papel: null, titulo: c.nombre, detalle: c.cuarto }));
  const ps: Hallazgo[] = papeles
    .filter((p) => vivas.has(p.cosa) && coincide(p.tipo, p.texto, p.enlace))
    .map((p) => {
      const c = vivas.get(p.cosa)!;
      return { tipo: "papel" as const, cosa: p.cosa, papel: p.id, titulo: `${p.tipo === "Recibo" ? "Recibo" : p.tipo === "Manual" ? "Manual" : p.tipo === "Garantía" ? "Papel de garantía" : "Papel"} de ${c.nombre}`, detalle: p.texto };
    });
  return [...de, ...ps].slice(0, 60);
}
