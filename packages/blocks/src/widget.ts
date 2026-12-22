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
  /** El bloque es de un área sensible (Salud): la pantalla de bloqueo lo oculta como al dinero. Un guion que no lo conoce solo oculta el dinero. */
  sensible: boolean;
  /** Ruta de la web que abre el toque en el widget (el tablero); null si el bloque no se pudo leer. */
  abrir: string | null;
}

const numero = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });
const dinero = (moneda: string) => new Intl.NumberFormat("es-MX", { style: "currency", currency: moneda });

function cifra(valor: number | null, formato: Format, moneda?: string): string {
  if (valor === null) return "—";
  return formato === "dinero" ? dinero(moneda ?? "MXN").format(valor / 100) : formato === "porcentaje" ? `${numero.format(valor)} %` : numero.format(valor);
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «24 dic»; con el año si no es el de `hoy`. */
const fecha = (iso: string, hoy: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${Number(iso.slice(8))} ${MESES[Number(iso.slice(5, 7)) - 1]}${iso.slice(0, 4) === hoy.slice(0, 4) ? "" : ` ${iso.slice(0, 4)}`}` : iso);
interface Campo {
  tipo?: string;
  etiqueta?: string;
  moneda?: string;
}
/**
 * Un valor de una lista, ficha o tarjeta, como lo lee una persona: el dinero (que se guarda en centavos) en su moneda, la fecha
 * corta y la casilla con su nombre si está marcada (un «no» suelto no dice de qué) o nada si no.
 */
const celda = (v: unknown, c: Campo, hoy: string, moneda?: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? (c.etiqueta ?? "") : "";
  if (typeof v === "number") return c.tipo === "dinero" ? cifra(v, "dinero", c.moneda ?? (typeof moneda === "string" ? moneda : undefined)) : numero.format(v);
  const t = String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return c.tipo === "fecha" ? fecha(t, hoy) : t;
};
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

function detalle(d: Extract<BlockData, { estado: "ok" }>, hoy: string): { lineas: string[]; resumen: string; porcentaje: number | null } {
  switch (d.tipo) {
    case "cifra": {
      const v = cifra(d.valor, d.formato, d.moneda);
      const completo = d.meta !== undefined ? `${v} de ${cifra(d.meta, d.formato, d.moneda)}` : v;
      return { lineas: [completo], resumen: completo, porcentaje: porcentaje(d.valor, d.meta) };
    }
    case "progreso": {
      // cada renglón contra un mismo total (quién se lleva tu deuda): sumar sus avances no significa nada, se lee renglón por renglón
      const metas = (d.filas ?? []).filter((f) => f.meta);
      if (metas.length > 1 && metas.every((f) => f.meta === metas[0]!.meta)) {
        const ls = metas.slice(0, RENGLONES).map((f) => `${f.etiqueta}: ${cifra(f.valor, d.formato, d.moneda)} (${porcentaje(f.valor, f.meta ?? undefined)} %)`);
        return { lineas: ls, resumen: ls.join("; "), porcentaje: null };
      }
      const p = porcentaje(d.valor, d.meta);
      return { lineas: [`${p ?? 0} %`, `${cifra(d.valor, d.formato, d.moneda)} de ${cifra(d.meta, d.formato, d.moneda)}`], resumen: `${p ?? 0} %`, porcentaje: p };
    }
    case "tira": {
      const ls = d.cifras.map((c) => `${c.titulo}: ${cifra(c.valor, c.formato, c.moneda)}`);
      return { lineas: ls, resumen: ls.join(" · "), porcentaje: null };
    }
    case "lista": {
      const ls = d.filas.slice(0, RENGLONES).map((f) => d.columnas.map((c) => celda(f.valores[c.campo], c, hoy, f.valores.moneda)).filter(Boolean).join(" · "));
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin registros", porcentaje: null };
    }
    case "fichas": {
      const ls = d.fichas.slice(0, RENGLONES).map((f) => [f.titulo, ...f.campos.map((c) => celda(c.valor, c, hoy, f.campos.find((x) => x.campo === "moneda")?.valor))].filter(Boolean).join(" · "));
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin registros", porcentaje: null };
    }
    case "galeria": {
      const ls = d.tarjetas.slice(0, RENGLONES).map((t) => [t.titulo, ...t.campos.map((c) => celda(c.valor, c, hoy, t.campos.find((x) => x.campo === "moneda")?.valor))].filter(Boolean).join(" · "));
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin registros", porcentaje: null };
    }
    case "linea": {
      // con proyección, la cifra es la de hoy y no el último valor, que es de un día que aún no llega
      const u = d.puntos.findLast((p) => p.fecha <= hoy) ?? d.puntos[0];
      const ls = u ? [`${cifra(u.valor, d.formato, d.moneda)} (${fecha(u.fecha, hoy)})`] : [];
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
      const ls = d.eventos.filter((e) => e.fecha <= d.hasta && (e.hasta ?? e.fecha) >= d.desde).slice(0, RENGLONES).map((e) => `${fecha(e.fecha, hoy)} ${e.titulo}`);
      return { lineas: ls, resumen: ls.length ? ls.join("; ") : "Sin eventos", porcentaje: null };
    }
  }
}

/** `datos` es null cuando el bloque ya no existe en el tablero. `hoy` es la fecha de quien lo ve (AAAA-MM-DD); sin ella, la de UTC. */
export function widgetView(nombre: string, area: string, datos: BlockData | null, ahora = new Date(), abrir: string | null = null, hoy = ahora.toISOString().slice(0, 10), sensible = false): WidgetView {
  const base = { v: WIDGET_VERSION, nombre, actualizado: ahora.toISOString(), refrescar_seg: REFRESCAR_SEG } as const;
  if (datos?.estado === "ok") {
    const { lineas, resumen, porcentaje } = detalle(datos, hoy);
    return { ...base, area, tipo: datos.tipo, estado: "ok", datos: sinIdentificadores(datos), principal: lineas[0] ?? "", texto: `${nombre}: ${resumen}`, lineas: [nombre, ...lineas], porcentaje, sensible, abrir };
  }
  // sin el motivo: ni el mensaje de error ni el nombre del área salen cuando no hay acceso
  const sinAcceso = datos?.estado === "sin_acceso";
  const aviso = sinAcceso ? "Sin acceso" : datos ? "No disponible" : "Bloque borrado";
  return { ...base, area: null, tipo: null, estado: sinAcceso ? "sin_acceso" : "error", datos: null, principal: aviso, texto: `${nombre}: ${aviso}`, lineas: [nombre, aviso], porcentaje: null, sensible: false, abrir: null };
}

export const widgetTexto = (v: WidgetView): string => `${v.lineas.join("\n")}\n`;
