import { type AvisosDeModulo, type RenglonDeSemana, contraLaAnterior, ventanasDeSemana } from "@nodo/plugin-sdk";
import type { Tarea } from "./calculos.ts";
import { leer } from "./leer.ts";

// Lo que Proyectos aporta a «Tu semana»: las tareas terminadas.

export function semanaDeProyectos(tareas: Pick<Tarea, "hecha" | "hecha_el">[], hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const entre = (a: string, b: string) => tareas.filter((t) => t.hecha && t.hecha_el && t.hecha_el >= a && t.hecha_el <= b).length;
  const ahora = entre(desde, hasta);
  if (ahora === 0) return [];
  const antes = entre(antesDesde, antesHasta);
  const nota = antes > 0 ? contraLaAnterior(ahora, antes) : undefined;
  return [{ texto: "Tareas terminadas", valor: String(ahora), ...(nota ? { nota } : {}) }];
}

export const semanaProyectos: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy }) => semanaDeProyectos((await leer(tx, area)).tareas.map((t) => t.d), hoy);
