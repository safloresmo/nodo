import type { BlockData, Format } from "./data.ts";

// La vista pública de un bloque para widgets: datos ya calculados, sin
// identificadores de registro ni versiones (con ellos se podría escribir), y texto listo para pintar.

export const WIDGET_VERSION = 1;
export const REFRESCAR_SEG = 900;
/** Cuántos renglones de detalle sale en `lineas` y en el `.txt`. */
const RENGLONES = 5;

export interface WidgetView {
  v: typeof WIDGET_VERSION;
  nombre: string;
  area: string | null;
  tipo: string | null;
  estado: "ok" | "sin_acceso" | "error";
  actualizado: string;
  refrescar_seg: number;
  datos: Record<string, unknown> | null;
  /** Lo más importante, ya formateado: la cifra, el avance o el primer renglón. Un campo plano es lo más fácil de leer en KWGT. */
  principal: string;
  texto: string;
  lineas: string[];
  porcentaje: number | null;
  /** Ruta de la web que abre el toque en el widget (el tablero); null si el bloque no se pudo leer. */
  abrir: string | null;
}

const numero = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });
const dinero = (moneda: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: moneda });

function cifra(valor: number | null, formato: Format, moneda?: string): string {
  if (valor === null) return "—";
  return formato === "dinero" ? dinero(moneda ?? "MXN").format(valor / 100) : formato === "porcentaje" ? `${numero.format(valor)} %` : numero.format(valor);
}

const celda = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "sí" : "no") : typeof v === "number" ? numero.format(v) : String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim());
const porcentaje = (valor: number | null, meta: number | undefined): number | null => (valor === null || !meta ? null : Math.round((valor / meta) * 100));

/** Quita lo que permitiría escribir (ids de registro y versiones) y lo que ya va arriba (estado y tipo). */
function sinIdentificadores(d: Extract<BlockData, { estado: "ok" }>): Record<string, unknown> {
  const { estado: _e, tipo: _t, ...resto } = d;
  const quitar = <T extends { registro: string; version: number; autor?: string }>(xs: T[]) => xs.map(({ registro: _r, version: _v, autor: _a, ...x }) => x);
  if (d.tipo === "lista") return { ...resto, filas: quitar(d.filas) };
  if (d.tipo === "linea") return { ...resto, puntos: d.puntos.map(({ detalle: _, ...p }) => p) };
  if ("fichas" in resto) return { ...resto, fichas: quitar(resto.fichas) };
  if ("tarjetas" in resto) return { ...resto, tarjetas: quitar(resto.tarjetas) };
  if ("eventos" in resto) return { ...resto, eventos: quitar(resto.eventos) };
  return resto;
}

function detalle(d: Extract<BlockData, { estado: "ok" }>): { lineas: string[]; resumen: string; porcentaje: number | null } {
  switch (d.tipo) {
    case "cifra": {
      const v = cifra(d.valor, d.formato, d.moneda);
      const completo = d.meta !== undefined ? `${v} de ${cifra(d.meta, d.formato, d.moneda)}` : v;
      return { lineas: [completo], resumen: completo, porcentaje: porcentaje(d.valor, d.meta) };
    }
    case "progreso": {
      const p = porcentaje(d.valor, d.meta);
      return { lineas: [`${p ?? 0} %`, `${cifra(d.valor, d.formato, d.moneda)} de ${cifra(d.meta, d.formato, d.moneda)}`], resumen: `${p ?? 0} %`, porcentaje: p };
    }
    case "tira": {
      const ls = d.cifras.map((c) => `${c.titulo}: ${cifra(c.valor, c.formato, c.moneda)}`);
      return { lineas: ls, resumen: ls.join(" · "), porcentaje: null };
    }
    case "lista": {
      const ls = d.filas.slice(0, RENGLONES).map((f) => d.columnas.map((c) => celda(f.valores[c.campo])).filter(Boolean).join(" · "));
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin registros", porcentaje: null };
    }
    case "fichas": {
      const ls = d.fichas.slice(0, RENGLONES).map((f) => [f.titulo, ...f.campos.map((c) => celda(c.valor))].filter(Boolean).join(" · "));
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin registros", porcentaje: null };
    }
    case "galeria": {
      const ls = d.tarjetas.slice(0, RENGLONES).map((t) => [t.titulo, ...t.campos.map((c) => celda(c.valor))].filter(Boolean).join(" · "));
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin registros", porcentaje: null };
    }
    case "linea": {
      const u = d.puntos.at(-1);
      const ls = u ? [`${cifra(u.valor, d.formato, d.moneda)} (${u.fecha})`] : [];
      return { lineas: ls, resumen: ls[0] ?? "Sin datos", porcentaje: null };
    }
    case "barras": {
      const ls = d.barras.slice(0, RENGLONES).map((b) => `${b.etiqueta}: ${cifra(b.valor, d.formato, d.moneda)}`);
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin datos", porcentaje: null };
    }
    case "composicion": {
      const ls = d.partes.slice(0, RENGLONES).map((p) => `${p.etiqueta}: ${cifra(p.valor, d.formato, d.moneda)} (${Math.round((p.valor / d.total) * 100)} %)`);
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin datos", porcentaje: null };
    }
    case "comparacion": {
      const hoy = d.actual.at(-1) ?? 0;
      const antes = d.anterior[Math.min(d.dia, d.anterior.length) - 1] ?? 0;
      const ls = [cifra(hoy, d.formato, d.moneda), `Antes, a esta fecha: ${cifra(antes, d.formato, d.moneda)}`];
      return { lineas: ls, resumen: ls.join(" · "), porcentaje: null };
    }
    case "mapa": {
      const con = d.valores.filter((v) => v > 0).length;
      const ls = [`${con} de ${d.valores.length} días con registro`];
      return { lineas: ls, resumen: ls[0]!, porcentaje: null };
    }
    case "calendario": {
      // el periodo en curso: la cuadrícula del mes trae también días de los meses vecinos
      const ls = d.eventos.filter((e) => e.fecha <= d.hasta && (e.hasta ?? e.fecha) >= d.desde).slice(0, RENGLONES).map((e) => `${e.fecha} ${e.titulo}`);
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin eventos", porcentaje: null };
    }
  }
}

/** `datos` es null cuando el bloque ya no existe en el tablero. */
export function widgetView(nombre: string, area: string, datos: BlockData | null, ahora = new Date(), abrir: string | null = null): WidgetView {
  const base = { v: WIDGET_VERSION, nombre, actualizado: ahora.toISOString(), refrescar_seg: REFRESCAR_SEG } as const;
  if (datos?.estado === "ok") {
    const { lineas, resumen, porcentaje } = detalle(datos);
    return { ...base, area, tipo: datos.tipo, estado: "ok", datos: sinIdentificadores(datos), principal: lineas[0] ?? "", texto: `${nombre}: ${resumen}`, lineas: [nombre, ...lineas], porcentaje, abrir };
  }
  // sin el motivo: ni el mensaje de error ni el nombre del área salen cuando no hay acceso
  const sinAcceso = datos?.estado === "sin_acceso";
  const aviso = sinAcceso ? "Sin acceso" : datos ? "No disponible" : "Bloque borrado";
  return { ...base, area: null, tipo: null, estado: sinAcceso ? "sin_acceso" : "error", datos: null, principal: aviso, texto: `${nombre}: ${aviso}`, lineas: [nombre, aviso], porcentaje: null, abrir: null };
}

export const widgetTexto = (v: WidgetView): string => `${v.lineas.join("\n")}\n`;
