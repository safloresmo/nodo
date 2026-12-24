import { CUARTOS, TIPOS_DE_CUARTO } from "./esquema.ts";

export { CUARTOS, TIPOS_DE_CUARTO };

export type TipoDeCuarto = (typeof TIPOS_DE_CUARTO)[number];
export interface Cuarto {
  nombre: string;
  tipo: TipoDeCuarto;
}
export const TOPE_DE_CUARTOS = 20;
export const LARGO_DE_NOMBRE = 40;
/** Siempre existen: no se renombran ni se quitan. */
export const CUARTOS_FIJOS = ["Toda la casa", "Otro"] as const;
export const ETIQUETA_DE_TIPO: Record<TipoDeCuarto, string> = { cocina: "Cocina", bano: "Baño", recamara: "Recámara", sala: "Sala", comedor: "Comedor", sala_comedor: "Sala y comedor", lavado: "Lavado", patio: "Patio", estudio: "Estudio", cochera: "Cochera", pasillo: "Pasillo", otro: "Otro" };

/** Sin mayúsculas, acentos ni espacios de más: así se comparan los nombres. */
export const clave = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** El dibujo que se sugiere por lo que dice el nombre. */
export function sugerirTipo(nombre: string): TipoDeCuarto {
  const k = clave(nombre);
  if (/sala/.test(k) && /comedor/.test(k)) return "sala_comedor";
  if (/cocina/.test(k)) return "cocina";
  if (/\bban[oi]s?\b|sanitario|\bwc\b/.test(k)) return "bano";
  if (/lavad|lavander/.test(k)) return "lavado";
  if (/recamara|dormitorio|habitacion|alcoba|cuarto de/.test(k)) return "recamara";
  if (/comedor/.test(k)) return "comedor";
  if (/sala|estancia|living/.test(k)) return "sala";
  if (/patio|jardin|terraza|azotea/.test(k)) return "patio";
  if (/estudio|oficina|biblioteca/.test(k)) return "estudio";
  if (/cochera|garage|garaje/.test(k)) return "cochera";
  if (/pasillo|recibidor|entrada|escalera/.test(k)) return "pasillo";
  return "otro";
}

/** La lista de siempre, con su dibujo. */
export const CUARTOS_DE_FABRICA: Cuarto[] = CUARTOS.map((nombre) => ({ nombre, tipo: nombre === "Toda la casa" ? "otro" : sugerirTipo(nombre) }));

/** El nombre tal como lo tiene la lista (sin importar mayúsculas ni acentos), o null si no está. */
export const cuartoDeLista = (lista: { nombre: string }[], nombre: string): string | null => lista.find((c) => clave(c.nombre) === clave(nombre))?.nombre ?? null;

export interface CuartoActual extends Cuarto {
  /** Su registro; null si todavía es de la lista de siempre. */
  id: string | null;
  version: number;
  orden: number;
}
export interface Pedido {
  nombre: string;
  tipo?: TipoDeCuarto | undefined;
  /** Cómo se llamaba, si es el mismo cuarto con otro nombre. */
  antes?: string | undefined;
}
export interface Plan {
  lista: Cuarto[];
  crear: { nombre: string; tipo: TipoDeCuarto; orden: number }[];
  cambiar: { id: string; version: number; patch: Record<string, unknown> }[];
  quitar: { id: string; version: number }[];
  /** Nombre viejo → nombre nuevo, para lo que ya guarda ese cuarto (renombrados y quitados que pasan a otro). */
  mover: Map<string, string>;
  renombrados: { de: string; a: string }[];
  quitados: string[];
}

/**
 * De la lista actual y lo que se pide, qué se escribe. Puro. Cada cuarto pedido es el que ya existe con ese nombre, o el que se
 * llamaba `antes`, o uno nuevo; lo que no se pide se quita y sus cosas pasan a donde diga `pasanA`. «Toda la casa» y «Otro» siempre quedan.
 */
export function planear(actual: CuartoActual[], pedido: Pedido[], pasanA: Record<string, string>, usos: Map<string, number>): Plan | { error: string } {
  const lista: Pedido[] = pedido.map((p) => ({ ...p, nombre: p.nombre.replace(/\s+/g, " ").trim() }));
  for (const fijo of CUARTOS_FIJOS) if (!lista.some((p) => clave(p.nombre) === clave(fijo))) lista.push({ nombre: fijo, tipo: "otro" });
  if (lista.length > TOPE_DE_CUARTOS) return { error: `una casa tiene hasta ${TOPE_DE_CUARTOS} cuartos y pediste ${lista.length}` };
  const vistos = new Set<string>();
  for (const p of lista) {
    if (p.nombre.length < 1 || p.nombre.length > LARGO_DE_NOMBRE) return { error: `el nombre de un cuarto lleva de 1 a ${LARGO_DE_NOMBRE} letras («${p.nombre.slice(0, 20)}…»)` };
    if (vistos.has(clave(p.nombre))) return { error: `«${p.nombre}» está repetido: cada cuarto lleva un nombre distinto (sin importar mayúsculas ni acentos)` };
    vistos.add(clave(p.nombre));
  }
  const porNombre = new Map(actual.map((a) => [clave(a.nombre), a]));
  const reclamados = new Map<CuartoActual, number>();
  // primero los que ya existen con ese nombre, luego los que se renombran
  lista.forEach((p, i) => {
    const a = porNombre.get(clave(p.nombre));
    if (a && !reclamados.has(a)) reclamados.set(a, i);
  });
  for (const [i, p] of lista.entries()) {
    if (p.antes === undefined || [...reclamados.values()].includes(i)) continue;
    const a = porNombre.get(clave(p.antes));
    if (!a) return { error: `no hay un cuarto «${p.antes}» para renombrar: los que hay son ${actual.map((x) => x.nombre).join(", ")}` };
    if (reclamados.has(a)) return { error: `«${p.antes}» ya está en la lista con su nombre: no se puede renombrar a «${p.nombre}»` };
    if ((CUARTOS_FIJOS as readonly string[]).some((f) => clave(f) === clave(a.nombre))) return { error: `«${a.nombre}» siempre existe y no se renombra` };
    reclamados.set(a, i);
  }
  const plan: Plan = { lista: [], crear: [], cambiar: [], quitar: [], mover: new Map(), renombrados: [], quitados: [] };
  const queda = new Map<number, CuartoActual>();
  for (const [a, i] of reclamados) queda.set(i, a);
  lista.forEach((p, i) => {
    const a = queda.get(i);
    // sin tipo pedido: el de siempre, salvo que el nombre nuevo diga otra cosa (Sala → Sala-comedor)
    const sugerido = sugerirTipo(p.nombre);
    const tipo: TipoDeCuarto = p.tipo ?? (a && (a.nombre === p.nombre || sugerido === "otro") ? a.tipo : sugerido);
    plan.lista.push({ nombre: p.nombre, tipo });
    if (!a) return void plan.crear.push({ nombre: p.nombre, tipo, orden: i });
    if (a.nombre !== p.nombre) {
      plan.mover.set(a.nombre, p.nombre);
      plan.renombrados.push({ de: a.nombre, a: p.nombre });
    }
    // un cuarto de la lista de siempre se vuelve registro en cuanto se define la lista
    if (a.id === null) return void plan.crear.push({ nombre: p.nombre, tipo, orden: i });
    const patch: Record<string, unknown> = {};
    if (a.nombre !== p.nombre) patch.nombre = p.nombre;
    if (a.tipo !== tipo) patch.tipo = tipo;
    if (a.orden !== i) patch.orden = i;
    if (Object.keys(patch).length) plan.cambiar.push({ id: a.id, version: a.version, patch });
  });
  const destinos = new Map(Object.entries(pasanA).map(([k, v]) => [clave(k), v]));
  for (const a of actual) {
    if ([...reclamados.keys()].includes(a)) continue;
    plan.quitados.push(a.nombre);
    if (a.id !== null) plan.quitar.push({ id: a.id, version: a.version });
    const n = usos.get(a.nombre) ?? 0;
    const pedidoDestino = destinos.get(clave(a.nombre));
    if (pedidoDestino === undefined) {
      if (n > 0) return { error: `«${a.nombre}» tiene ${n} ${n === 1 ? "cosa, quehacer o planta" : "cosas, quehaceres o plantas"}: di a dónde pasan con «pasan_a» (por ejemplo { "${a.nombre}": "Toda la casa" }). Los cuartos que quedan: ${plan.lista.map((x) => x.nombre).join(", ")}` };
      continue;
    }
    const destino = plan.lista.find((x) => clave(x.nombre) === clave(pedidoDestino))?.nombre ?? lista.find((x) => clave(x.nombre) === clave(pedidoDestino))?.nombre;
    if (!destino) return { error: `«${pedidoDestino}» no está entre los cuartos que quedan: ${lista.map((x) => x.nombre).join(", ")}` };
    plan.mover.set(a.nombre, destino);
  }
  return plan;
}

/** Agrupa quehaceres por cuarto: primero el cuarto con lo más urgente y dentro de cada uno lo más urgente. Lo que no tiene cuarto va al final. Puro, para la web. */
export function agruparPorCuarto<T extends { cuarto: string | null; urgencia: number | null }>(items: T[]): { cuarto: string | null; items: T[] }[] {
  const nivel = (x: T) => x.urgencia ?? -1;
  const grupos = new Map<string | null, T[]>();
  for (const x of [...items].sort((a, b) => nivel(b) - nivel(a))) grupos.set(x.cuarto, [...(grupos.get(x.cuarto) ?? []), x]);
  const orden = (c: string | null) => (c === null ? 99 : (CUARTOS as readonly string[]).indexOf(c));
  return [...grupos]
    .map(([cuarto, lista]) => ({ cuarto, items: lista }))
    .sort((a, b) => (a.cuarto === null ? 1 : 0) - (b.cuarto === null ? 1 : 0) || nivel(b.items[0]!) - nivel(a.items[0]!) || orden(a.cuarto) - orden(b.cuarto));
}

export const hayVariosCuartos = (items: { cuarto: string | null }[]): boolean => new Set(items.map((x) => x.cuarto).filter(Boolean)).size >= 2;
