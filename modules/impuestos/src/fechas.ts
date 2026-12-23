import { normalizeConcept } from "@nodo/core";
import type { Parametro, Perfil, Reg } from "./leer.ts";

// El calendario fiscal de una persona, puro: recibe su perfil, las reglas anuales cargadas y «hoy» (el de la persona) y no lee nada.
// Las fechas que fija la ley de forma estable (31 de diciembre, 15 de febrero, abril, el reparto de utilidades) son funciones con su
// artículo; las que publica el SAT cada año (corrección de recibos, devolución automática) son reglas con fuente y aprobación: sin la
// del ejercicio, el hito dice «por publicarse» y nunca se usa en silencio la fecha de otro año.

export type EstadoDeHito = "firme" | "por_publicarse" | "pasada";
export interface Hito {
  clave: string;
  titulo: string;
  detalle: string;
  /** Inicio (o único día); null mientras la regla del ejercicio no se publique. */
  fecha: string | null;
  /** Último día de un periodo (abril entero); null si es un solo día. */
  hasta: string | null;
  estado: EstadoDeHito;
  /** Días de hoy a la fecha (0 es hoy). null si no hay fecha o ya pasó. Con periodo, hasta el inicio mientras no abre y hasta el cierre cuando ya abrió. */
  en_dias: number | null;
  /** «abre» si aún no empieza, «abierto» si corre, «hoy» si es el día. */
  fase: "falta" | "abre" | "abierto" | "hoy" | null;
  /** Lo que se supo del ejercicio anterior, solo como referencia mientras falta la regla. */
  referencia: { ejercicio: number; fecha: string } | null;
  fundamento: string;
}

const DIA = 86_400_000;
const ms = (f: string) => Date.parse(`${f}T00:00:00Z`);
export const diasEntre = (desde: string, hasta: string): number => Math.round((ms(hasta) - ms(desde)) / DIA);
const mismoDiaEn = (f: string, anios: number) => `${Number(f.slice(0, 4)) + anios}${f.slice(4)}`;

export const esSueldos = (r: string) => normalizeConcept(r).includes("sueldos");
const regimenesDe = (perfil: Reg<Perfil> | null) => perfil?.d.regimenes ?? [];
/** Solo sueldos (o sin nada más que intereses): no lleva pagos cada mes. */
export const soloSueldo = (perfil: Reg<Perfil> | null): boolean => regimenesDe(perfil).length > 0 && regimenesDe(perfil).every((r) => esSueldos(r) || normalizeConcept(r).includes("intereses"));

function hito(base: Pick<Hito, "clave" | "titulo" | "detalle" | "fundamento">, hoy: string, fecha: string | null, hasta: string | null = null, referencia: Hito["referencia"] = null): Hito {
  if (!fecha) return { ...base, fecha: null, hasta: null, estado: "por_publicarse", en_dias: null, fase: "falta", referencia };
  const fin = hasta ?? fecha;
  if (fin < hoy) return { ...base, fecha, hasta, estado: "pasada", en_dias: null, fase: null, referencia: null };
  if (fecha > hoy) return { ...base, fecha, hasta, estado: "firme", en_dias: diasEntre(hoy, fecha), fase: "abre", referencia: null };
  // hoy cae dentro del periodo (o es el único día)
  return { ...base, fecha, hasta, estado: "firme", en_dias: diasEntre(hoy, fin), fase: hasta ? "abierto" : "hoy", referencia: null };
}

/** Las reglas anuales de un ejercicio, por clave. Nunca las de otro año. */
export function reglasAnuales(parametros: Reg<Parametro>[], ejercicio: number): Map<string, Reg<Parametro>> {
  return new Map(parametros.filter((p) => p.d.clase === "regla_anual" && p.d.ejercicio === ejercicio && p.d.regla).map((p) => [p.d.regla!, p]));
}

/** El calendario del ejercicio de esta persona, de lo más cercano a lo más lejano (lo que ya pasó, al final). */
export function calendario(e: { perfil: Reg<Perfil> | null; parametros: Reg<Parametro>[]; ejercicio: number; hoy: string }): Hito[] {
  const { ejercicio: ej, hoy } = e;
  const sig = ej + 1;
  const reglas = reglasAnuales(e.parametros, ej);
  const previas = reglasAnuales(e.parametros, ej - 1);
  const conSueldo = e.perfil === null || regimenesDe(e.perfil).some(esSueldos);
  const deRegla = (clave: string, base: Pick<Hito, "clave" | "titulo" | "detalle" | "fundamento">): Hito => {
    const r = reglas.get(clave);
    if (r?.d.fecha) return hito({ ...base, fundamento: r.d.fundamento ?? r.d.fuente ?? base.fundamento }, hoy, r.d.fecha);
    const antes = previas.get(clave)?.d.fecha;
    return hito(base, hoy, null, null, antes ? { ejercicio: ej - 1, fecha: antes } : null);
  };
  const lista: Hito[] = [
    hito({ clave: "cierre", titulo: `Último día para ${ej}`, detalle: `Lo que pagues después cuenta para ${sig}`, fundamento: "Ley del ISR, artículo 151" }, hoy, `${ej}-12-31`),
    hito({ clave: "constancia_de_intereses", titulo: "Constancia de intereses", detalle: "Pídela a tu banco si tienes ahorro o inversión", fundamento: "Ley del ISR, artículo 55, fracción II" }, hoy, `${sig}-02-15`),
  ];
  if (conSueldo) lista.push(deRegla("correccion_de_recibos", { clave: "correccion_de_recibos", titulo: "Corregir recibos", detalle: "Si un recibo de nómina trae un error, se corrige con tu patrón", fundamento: "Resolución Miscelánea Fiscal" }));
  if (e.perfil?.d.presenta_anual !== "no") lista.push(hito({ clave: "declaracion_anual", titulo: "Tu declaración anual", detalle: "La envías tú en el portal del SAT", fundamento: "Ley del ISR, artículo 150" }, hoy, `${sig}-04-01`, `${sig}-04-30`));
  if (conSueldo) lista.push(hito({ clave: "reparto_de_utilidades", titulo: "Reparto de utilidades", detalle: "Es el límite si tu patrón es una empresa; si es persona física, el 29 de junio", fundamento: "Ley Federal del Trabajo, artículo 122" }, hoy, `${sig}-05-30`));
  lista.push(deRegla("devolucion_automatica", { clave: "devolucion_automatica", titulo: "Devolución automática", detalle: "Si te sale saldo a favor, hasta cuándo el SAT lo devuelve sin trámite", fundamento: "Resolución Miscelánea Fiscal" }));
  const orden = (h: Hito) => (h.estado === "pasada" ? 2 : 0) * 1e12 + ms(h.fecha ?? (h.referencia ? mismoDiaEn(h.referencia.fecha, 1) : `${sig}-12-31`));
  return lista.sort((a, b) => orden(a) - orden(b));
}

export interface Renglon {
  clave: string;
  titulo: string;
  detalle: string;
  /** Lo que va a la derecha («Abril», «31 de diciembre», «Solo sueldo»). */
  valor: string;
  fundamento: string | null;
}

/** Lo que toca y lo que no, según el perfil. Sin perfil no se afirma nada: la pantalla pide el régimen. */
export function loQueToca(perfil: Reg<Perfil> | null): { te_toca: Renglon[]; no_te_toca: Renglon[]; nota: string } | null {
  if (!perfil || !regimenesDe(perfil).length) return null;
  const te: Renglon[] = [];
  const no: Renglon[] = [];
  if (perfil.d.presenta_anual !== "no") te.push({ clave: "declaracion", titulo: "Declaración anual", detalle: perfil.d.presenta_anual === "sí" ? "Dijiste que la presentas" : "Revisa si te toca: depende de cuánto ganaste y de cuántos patrones tuviste", valor: "Abril", fundamento: "Ley del ISR, artículos 98 y 150" });
  if (regimenesDe(perfil).some(esSueldos)) te.push({ clave: "aviso_al_patron", titulo: "Avisarle a tu patrón", detalle: "Que presentarás tú la declaración. Es un escrito", valor: "31 de diciembre", fundamento: "Reglamento de la Ley del ISR, artículo 181" });
  if (soloSueldo(perfil)) {
    no.push({ clave: "pagos_cada_mes", titulo: "Pagos cada mes", detalle: "Son de quien cobra honorarios, renta o tiene negocio", valor: "Solo sueldo", fundamento: "Ley del ISR, artículos 106 y 116" });
    no.push({ clave: "iva", titulo: "IVA", detalle: "Tu sueldo no lo lleva", valor: "No aplica", fundamento: "Ley del IVA, artículo 14" });
  } else te.push({ clave: "pagos_cada_mes", titulo: "Pagos cada mes", detalle: "Si tu régimen los pide (honorarios, renta, negocio), los haces tú", valor: "Revisa", fundamento: "Ley del ISR, artículos 106 y 116" });
  return { te_toca: te, no_te_toca: no, nota: `Sale de tu perfil: ${perfil.d.regimenes.join(", ")}.` };
}
