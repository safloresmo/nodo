import type { Area } from "./areas.tsx";

type Parte = Pick<Area, "area" | "modulo" | "espacio_id">;

/** Impuestos vive dentro de Finanzas si en su espacio hay una que se ve (la primera del orden); si no, sigue como área. */
export const finanzasQueContiene = <T extends Parte>(areas: T[], a: Parte): T | undefined => (a.modulo === "impuestos" ? areas.find((x) => x.modulo === "finanzas" && x.espacio_id === a.espacio_id) : undefined);

/** Las áreas que se muestran como tales: sin las de Impuestos que ya están dentro de Finanzas. */
export const aparte = <T extends Parte>(areas: T[]): T[] => areas.filter((a) => !finanzasQueContiene(areas, a));

/** Las áreas de Impuestos que esa área de Finanzas contiene. */
export const impuestosDe = <T extends Parte>(areas: T[], finanzas: Parte): T[] => areas.filter((a) => finanzasQueContiene(areas, a)?.area === finanzas.area);

/** El orden que se guarda: el de las áreas visibles que se reordenó, con las contenidas en su lugar de siempre. */
export function ordenCompleto(todas: Parte[], ids: string[]): string[] {
  const propias = new Set(aparte(todas).map((a) => a.area));
  const cola = [...ids.filter((id) => propias.has(id)), ...[...propias].filter((id) => !ids.includes(id))];
  let i = 0;
  return todas.map((a) => (propias.has(a.area) ? cola[i++]! : a.area));
}
