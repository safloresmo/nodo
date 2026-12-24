// La energía de la casa (luz, agua y gas) en cálculos puros, sin base ni reloj: la fecha de hoy llega como argumento.
// Solo dice lo que sale de los recibos de la persona: sube o baja contra el periodo anterior y contra el mismo del año pasado.
// Nada de tarifas ni consejos: no hay una fuente que los respalde.
// shortcut: el inversor solar no tiene lectura todavía; cuando la tenga, entra aquí como otro servicio con su propia unidad.

import { diasEntre } from "@nodo/core";

export const SERVICIOS = ["Luz", "Agua", "Gas"] as const;
export type Servicio = (typeof SERVICIOS)[number];
export const UNIDADES_DE: Record<Servicio, readonly string[]> = { Luz: ["kWh"], Agua: ["m³"], Gas: ["litros", "m³"] };
export const UNIDADES = ["kWh", "m³", "litros"] as const;
/** La unidad con que se empieza; la persona la cambia solo donde hay más de una (el gas). */
export const unidadPorOmision = (s: Servicio): string => UNIDADES_DE[s][0]!;
export const esServicio = (v: unknown): v is Servicio => typeof v === "string" && (SERVICIOS as readonly string[]).includes(v);

/** Cuánto cambia un recibo contra otro dentro de este margen, en días, para llamarlo «el mismo del año pasado». */
const MARGEN_DEL_ANIO = 45;
const MAXIMO_DE_PERIODOS = 24;

export interface PagoDeServicio {
  fecha: string;
  /** Centavos. */
  monto: number;
  consumo: number | null;
  unidad: string | null;
}
export interface Periodo {
  fecha: string;
  etiqueta: string;
  costo: number;
  consumo: number | null;
  /** Centavos por unidad de consumo. */
  por_unidad: number | null;
}
export interface Cambio {
  /** Porcentaje entero contra el otro periodo (positivo: subió); null si no hay con qué comparar. */
  pct_costo: number | null;
  pct_consumo: number | null;
  pct_por_unidad: number | null;
}
export interface LecturaDeServicio {
  servicio: Servicio;
  unidad: string;
  cada_meses: number | null;
  /** «mes», «bimestre»… según cada cuánto se paga. */
  periodo: string;
  /** Si el último recibo es del periodo en curso. */
  en_curso: boolean;
  frase: string;
  ultimo: Periodo;
  contra_anterior: (Cambio & { fecha: string }) | null;
  contra_anio: (Cambio & { fecha: string }) | null;
  periodos: Periodo[];
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «dic 26»: el mes y el año de un recibo. */
export const etiquetaDePeriodo = (fecha: string): string => `${MESES[Number(fecha.slice(5, 7)) - 1]} ${fecha.slice(2, 4)}`;

const NOMBRE_DE_PERIODO: Record<number, string> = { 1: "mes", 2: "bimestre", 3: "trimestre", 6: "semestre" };
export const nombreDePeriodo = (cadaMeses: number | null): string => (cadaMeses ? (NOMBRE_DE_PERIODO[cadaMeses] ?? "periodo") : "periodo");

const pct = (ahora: number | null, antes: number | null): number | null => (ahora === null || antes === null || antes <= 0 ? null : Math.round(((ahora - antes) / antes) * 100));
const cambio = (a: Periodo, b: Periodo): Cambio & { fecha: string } => ({ fecha: b.fecha, pct_costo: pct(a.costo, b.costo), pct_consumo: pct(a.consumo, b.consumo), pct_por_unidad: pct(a.por_unidad, b.por_unidad) });

/** «12 % más», «5 % menos», «igual». */
export function diceElCambio(p: number): string {
  return p === 0 ? "igual" : `${Math.abs(p)} % ${p > 0 ? "más" : "menos"}`;
}

/** Un mes más o menos en AAAA-MM-DD sin salirse del mes. */
function haceUnAnio(fecha: string): string {
  const [a, m, d] = fecha.split("-").map(Number) as [number, number, number];
  const ultimo = new Date(Date.UTC(a - 1, m, 0)).getUTCDate();
  return `${a - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

/**
 * Lo que dicen los recibos de un servicio. `pagos` son todos los pagos de ese servicio, en cualquier orden; `cadaMeses` viene del
 * vencimiento que se repite. Sin pagos no hay lectura.
 */
export function lecturaDeServicio(servicio: Servicio, pagos: PagoDeServicio[], cadaMeses: number | null, hoy: string, unidadElegida?: string | null): LecturaDeServicio | null {
  if (pagos.length === 0) return null;
  const todos: Periodo[] = [...pagos]
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))
    .map((p) => ({ fecha: p.fecha, etiqueta: etiquetaDePeriodo(p.fecha), costo: p.monto, consumo: p.consumo, por_unidad: p.consumo !== null && p.consumo > 0 ? Math.round(p.monto / p.consumo) : null }));
  const ultimo = todos[todos.length - 1]!;
  const anterior = todos.length > 1 ? todos[todos.length - 2]! : null;
  const buscado = haceUnAnio(ultimo.fecha);
  const delAnio = todos
    .slice(0, -1)
    .filter((p) => Math.abs(diasEntre(p.fecha, buscado)) <= MARGEN_DEL_ANIO)
    .sort((a, b) => Math.abs(diasEntre(a.fecha, buscado)) - Math.abs(diasEntre(b.fecha, buscado)))[0];
  const periodo = nombreDePeriodo(cadaMeses);
  const en_curso = diasEntre(ultimo.fecha, hoy) <= (cadaMeses ?? 1) * 31;
  const contra_anio = delAnio ? cambio(ultimo, delAnio) : null;
  const contra_anterior = anterior ? cambio(ultimo, anterior) : null;
  const que = servicio.toLowerCase();
  const pesos = `$${(ultimo.costo / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const cuando = en_curso ? `Este ${periodo}` : `En el último ${periodo}`;
  // el año pasado solo se menciona si hay con qué comparar; si no, el periodo anterior; si tampoco, solo lo pagado
  const base = `${cuando} pagaste ${pesos} de ${que}`;
  const frase =
    contra_anio?.pct_costo != null
      ? `${base}, ${diceElCambio(contra_anio.pct_costo)} que el mismo ${periodo} del año pasado.`
      : contra_anterior?.pct_costo != null
        ? `${base}, ${diceElCambio(contra_anterior.pct_costo)} que el ${periodo} anterior.`
        : `${base}.`;
  return {
    servicio,
    unidad: unidadElegida && UNIDADES_DE[servicio].includes(unidadElegida) ? unidadElegida : unidadPorOmision(servicio),
    cada_meses: cadaMeses,
    periodo,
    en_curso,
    frase,
    ultimo,
    contra_anterior,
    contra_anio,
    periodos: todos.slice(-MAXIMO_DE_PERIODOS),
  };
}

/** Lo pagado en un año (centavos) por servicio y por mes: lo que cuenta «Tu año». */
export function pagadoEnElAnio(pagos: { servicio: Servicio; fecha: string; monto: number }[], anio: number): { porServicio: Map<Servicio, { costo: number; pagos: number }>; meses: number[]; total: number } {
  const porServicio = new Map<Servicio, { costo: number; pagos: number }>();
  const meses = Array<number>(12).fill(0);
  let total = 0;
  for (const p of pagos) {
    if (!p.fecha.startsWith(`${anio}-`)) continue;
    const s = porServicio.get(p.servicio) ?? { costo: 0, pagos: 0 };
    s.costo += p.monto;
    s.pagos += 1;
    porServicio.set(p.servicio, s);
    meses[Number(p.fecha.slice(5, 7)) - 1]! += p.monto;
    total += p.monto;
  }
  return { porServicio, meses, total };
}
