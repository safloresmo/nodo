import { CUARTOS } from "./esquema.ts";

export { CUARTOS };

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
