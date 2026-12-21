import { normalizeConcept } from "@nodo/core";
import { sumarDias } from "./calculos.ts";

// Lo que «yo» guardaba de la casa compartida, traducido a lo de Casa. Puro: recibe lo leído y dice qué escribir. En «yo» las
// personas eran nombres de texto y el reparto de un gasto se calculaba al mirar; aquí cada gasto lleva sus partes y cada
// persona es alguien con acceso al área. Sigue las reglas de yo/public/casa.js, para que los saldos de hoy sean los de siempre.

export interface MiembroYo {
  nombre: string;
  mostrar?: string | null;
  desde?: string | null;
  hasta?: string | null;
  parte?: number | null;
}
export interface GastoYo {
  id: string;
  version: number;
  concepto: string;
  monto: number;
  pago: string;
  fecha: string | null;
  moneda: string | null;
  entre?: string[] | null;
  partes?: string[] | null;
  renglones?: string[] | null;
  tipo?: string | null;
  a?: string | null;
}
export interface QuehacerYo {
  id: string;
  version: number;
  tarea: string;
  cada?: number | null;
  ultima?: string | null;
  hecho_por?: string | null;
  personas?: string[] | null;
  pausada?: boolean | null;
}

const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** «concepto:monto:personas» (personas con «+», o «todos»): los renglones de un ticket. null si alguno no cumple el formato. */
function renglones(g: GastoYo): { centavos: number; quienes: string[] | null }[] | null {
  const filas = lista(g.renglones).map((t) => {
    const m = /^(.*\S)\s*:\s*(\d+(?:[.,]\d{1,2})?)\s*:\s*(\S.*)$/.exec(t.trim());
    if (!m) return null;
    const quienes = m[3]!.split("+").map((s) => s.trim()).filter(Boolean);
    if (!quienes.length) return null;
    return { centavos: Math.round(Number(m[2]!.replace(",", ".")) * 100), quienes: quienes.length === 1 && /^todos$/i.test(quienes[0]!) ? null : quienes };
  });
  return filas.length && filas.every(Boolean) ? (filas as { centavos: number; quienes: string[] | null }[]) : null;
}

/** Cuánto le toca a cada nombre de un gasto; el resto de centavos va a quien pagó si participa, o al primero. Suma siempre el monto. */
export function repartoYo(g: Pick<GastoYo, "monto" | "pago" | "fecha" | "entre" | "partes" | "renglones">, miembros: MiembroYo[]): [string, number][] {
  const ren = renglones(g as GastoYo);
  if (ren && ren.reduce((t, r) => t + r.centavos, 0) === g.monto) {
    const suma = new Map<string, number>();
    for (const r of ren) for (const [n, c] of repartoYo({ ...g, renglones: null, partes: null, monto: r.centavos, entre: r.quienes }, miembros)) suma.set(n, (suma.get(n) ?? 0) + c);
    return [...suma];
  }
  const parte = (n: string) => Math.max(0, Number(miembros.find((m) => m.nombre === n)?.parte) || 0);
  const vigente = (m: MiembroYo) => !g.fecha || ((!m.desde || m.desde <= g.fecha) && (!m.hasta || g.fecha <= m.hasta));
  let pesos: [string, number][];
  const partes = lista(g.partes);
  if (partes.length) {
    pesos = partes.map((s): [string, number] => [s.slice(0, s.lastIndexOf(":")).trim(), Number(s.slice(s.lastIndexOf(":") + 1))]).filter(([n, p]) => n && p > 0);
  } else {
    const entre = lista(g.entre);
    pesos = (entre.length ? entre : miembros.filter(vigente).map((m) => m.nombre)).map((n): [string, number] => [n, parte(n)]);
  }
  if (!pesos.length) pesos = [[g.pago, 1]];
  // sin pesos útiles (nadie con parte), a partes iguales
  if (!pesos.some(([, p]) => p > 0)) pesos = pesos.map(([n]): [string, number] => [n, 1]);
  const total = pesos.reduce((t, [, p]) => t + p, 0);
  const toca = pesos.map(([n, p]): [string, number] => [n, Math.floor((g.monto * p) / total)]);
  const sobra = g.monto - toca.reduce((t, [, c]) => t + c, 0);
  toca[Math.max(0, toca.findIndex(([n]) => n === g.pago))]![1] += sobra;
  return toca;
}

/** Los nombres de personas que aparecen en lo que se va a convertir. */
export function nombresDeYo(gastos: GastoYo[], quehaceres: QuehacerYo[], miembros: MiembroYo[]): string[] {
  const n = new Set<string>();
  for (const m of miembros) if (m.nombre) n.add(m.nombre);
  for (const g of gastos) {
    if (g.pago) n.add(g.pago);
    if (g.a) n.add(g.a);
    lista(g.entre).forEach((x) => n.add(x));
    lista(g.partes).forEach((s) => n.add(s.slice(0, s.lastIndexOf(":")).trim()));
    renglones(g)?.forEach((r) => r.quienes?.forEach((x) => n.add(x)));
  }
  for (const q of quehaceres) {
    if (q.hecho_por) n.add(q.hecho_por);
    lista(q.personas).forEach((x) => n.add(x));
  }
  n.delete("");
  return [...n];
}

/** Un nombre de «yo» → el id de una persona del área, por el mapa dicho o por nombre, nombre para mostrar o usuario. */
export function resolverNombres(nombres: string[], personas: { id: string; nombre: string; usuario: string }[], mapa: Record<string, string> = {}, miembros: MiembroYo[] = []): { ids: Map<string, string>; sin: string[] } {
  const ids = new Map<string, string>();
  const sin: string[] = [];
  const mostrar = new Map(miembros.filter((m) => m.mostrar).map((m) => [m.nombre, m.mostrar!]));
  for (const nombre of nombres) {
    const buscado = normalizeConcept(mapa[nombre] ?? nombre);
    const alternativa = normalizeConcept(mostrar.get(nombre) ?? "");
    const p = personas.find((x) => x.id === (mapa[nombre] ?? "") || normalizeConcept(x.usuario) === buscado || normalizeConcept(x.nombre) === buscado) ?? (alternativa ? personas.find((x) => normalizeConcept(x.nombre) === alternativa || normalizeConcept(x.usuario) === alternativa) : undefined);
    if (p) ids.set(nombre, p.id);
    else sin.push(nombre);
  }
  return { ids, sin };
}

export interface PlanDeGastos {
  /** Un gasto que se queda: su pagador, su moneda y su fecha, con sus partes en centavos. */
  gastos: { id: string; version: number; pago: string; moneda: string; fecha: string; partes: { persona: string; monto: number }[] }[];
  /** Un pago entre dos personas de «yo»: pasa a ser una liquidación y el gasto se archiva. */
  liquidaciones: { gasto: string; version: number; fecha: string; de: string; a: string; monto: number; moneda: string }[];
  /** Los que no se pueden pasar (monto que no es positivo, moneda que Casa no maneja, pago sin destino). */
  omitidos: { gasto: string; motivo: string }[];
}

export function planDeGastos(gastos: GastoYo[], miembros: MiembroYo[], ids: Map<string, string>, hoy: string): PlanDeGastos {
  const plan: PlanDeGastos = { gastos: [], liquidaciones: [], omitidos: [] };
  for (const g of gastos) {
    const moneda = g.moneda ?? "MXN";
    if (!Number.isSafeInteger(g.monto) || g.monto <= 0) plan.omitidos.push({ gasto: g.id, motivo: "monto" });
    else if (!["MXN", "USD"].includes(moneda)) plan.omitidos.push({ gasto: g.id, motivo: "moneda" });
    else if (String(g.tipo ?? "").trim().toLowerCase() === "pago") {
      const de = ids.get(g.pago);
      const a = g.a ? ids.get(g.a) : undefined;
      // un pago sin destinatario no mueve el saldo de nadie en «yo»: no hay a quién liquidar
      if (de && a && de !== a) plan.liquidaciones.push({ gasto: g.id, version: g.version, fecha: g.fecha ?? hoy, de, a, monto: g.monto, moneda });
      else plan.omitidos.push({ gasto: g.id, motivo: "pago_sin_destino" });
    } else {
      const partes = repartoYo(g, miembros).map(([n, monto]) => ({ persona: ids.get(n)!, monto })).filter((p) => p.monto > 0);
      plan.gastos.push({ id: g.id, version: g.version, pago: ids.get(g.pago)!, moneda, fecha: g.fecha ?? hoy, partes });
    }
  }
  return plan;
}

/** Un quehacer de «yo» en lo de Casa: cada «cada» días desde la «ultima» vez, y sigue quien va después de quien lo hizo. */
export function quehacerDeYo(q: QuehacerYo, ids: Map<string, string>, hoy: string): Record<string, unknown> | null {
  const personas = lista(q.personas);
  if (q.cada == null && !personas.length && !q.ultima) return null;
  const rotacion = [...new Set(personas.map((n) => ids.get(n)).filter((x): x is string => Boolean(x)))];
  const quien = q.hecho_por ? ids.get(q.hecho_por) : undefined;
  const i = quien ? rotacion.indexOf(quien) : -1;
  const siguiente = rotacion.length ? rotacion[(i + 1) % rotacion.length]! : null;
  const cada = q.cada && q.cada > 0 ? q.cada : null;
  return {
    cada_dias: cada,
    rotacion: rotacion.length ? rotacion : null,
    responsable_id: siguiente,
    ultima_vez: q.ultima ?? null,
    ultimo_por: quien ?? null,
    proxima: cada ? (q.ultima ? sumarDias(q.ultima, cada) : hoy) : null,
    pausada: q.pausada === true,
  };
}
