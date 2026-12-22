import { normalizeConcept } from "@nodo/core";

/** Lo que el recetario lee de la despensa de Casa. */
export interface DespensaLeida {
  falta: { registro: string }[];
  todos: { registro: string; producto: string; cantidad: number }[];
  caduca?: { registro: string; producto: string; caduca: string; dias: number; nivel: string }[];
}

/** Los productos que hay en casa, por nombre normalizado. Lo que ya caducó no cuenta: solo coincide el nombre completo, sin suponer.
 * Lo que está por acabarse cuenta para cocinar (`paraCocinar`), pero no al comprar: ahí hace falta de todos modos. */
export function nombresEnCasa(d: DespensaLeida, paraCocinar = false): Set<string> {
  const falta = new Set(paraCocinar ? [] : d.falta.map((x) => x.registro));
  const caducados = new Set((d.caduca ?? []).filter((x) => x.nivel === "caducado" || x.dias < 0).map((x) => x.registro));
  return new Set(d.todos.filter((x) => x.cantidad > 0 && !falta.has(x.registro) && !caducados.has(x.registro)).map((x) => normalizeConcept(x.producto)));
}

export interface Cruce {
  tienes: number;
  total: number;
  /** El producto de casa que caduca pronto (en `DIAS_PRONTO` días o menos) y la receta usa; el que caduca antes, si son varios. */
  caduca: { producto: string; dias: number; fecha: string } | null;
}
export const DIAS_PRONTO = 7;

/** Cuántos ingredientes de una receta coinciden con la despensa y si usa algo que caduca pronto. Aproximado: compara nombres, no cantidades. */
export function cruzarConDespensa(ingredientes: string[], d: DespensaLeida): Cruce {
  const enCasa = nombresEnCasa(d, true);
  const nombres = new Set(ingredientes.map(normalizeConcept));
  const pronto = (d.caduca ?? [])
    .filter((x) => x.nivel !== "caducado" && x.dias >= 0 && x.dias <= DIAS_PRONTO && enCasa.has(normalizeConcept(x.producto)) && nombres.has(normalizeConcept(x.producto)))
    .sort((a, b) => a.dias - b.dias)[0];
  return { tienes: ingredientes.filter((n) => enCasa.has(normalizeConcept(n))).length, total: ingredientes.length, caduca: pronto ? { producto: pronto.producto, dias: pronto.dias, fecha: pronto.caduca } : null };
}

/** Primero las que usan algo que caduca pronto, luego la mayor proporción de lo que ya hay. No quita ninguna. */
export function ordenarPorLoQueTengo<T>(recetas: { receta: T; cruce: Cruce }[]): { receta: T; cruce: Cruce }[] {
  const parte = (c: Cruce) => (c.total ? c.tienes / c.total : 0);
  return [...recetas].sort((a, b) => Number(!!b.cruce.caduca) - Number(!!a.cruce.caduca) || (a.cruce.caduca && b.cruce.caduca ? a.cruce.caduca.dias - b.cruce.caduca.dias : 0) || parte(b.cruce) - parte(a.cruce));
}

const DIAS_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** «Usa tu leche, caduca el jueves». */
export function fraseCaduca(c: NonNullable<Cruce["caduca"]>): string {
  const cuando = c.dias === 0 ? "hoy" : c.dias === 1 ? "mañana" : `el ${DIAS_SEMANA[new Date(`${c.fecha}T12:00:00`).getDay()]}`;
  return `Usa tu ${c.producto.toLowerCase()}, caduca ${cuando}`;
}
