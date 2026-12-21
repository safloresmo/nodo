import type { SummarySource } from "@nodo/blocks";
import { cifra, columna, corta, tabla } from "./bloques-comun.ts";
import type { Datos } from "./leer.ts";
import { fuentesDeFondo } from "./fondo.ts";
import { type ReciboResumen, calcularNomina, resumenDeRecibo } from "./nomina.ts";

// Lo que leen los bloques del tablero «Nómina»: cifras, repartos y series de los recibos, en la moneda principal. Sin recibos las
// cifras vienen vacías (null) y la hoja principal dice cómo empezar.

const rango = (r: ReciboResumen) => `${corta(r.periodo_desde)} al ${corta(r.periodo_hasta)}`;

export function fuentesDeNomina(datos: Datos, hoy: string, ahora: number, moneda: string): Record<string, () => SummarySource> {
  const todos = (): ReciboResumen[] => datos.recibos.filter((r) => r.d.moneda === moneda).map((r) => resumenDeRecibo(datos, r, ahora)).sort((a, b) => (a.fecha_pago === b.fecha_pago ? (a.periodo_desde < b.periodo_desde ? 1 : -1) : a.fecha_pago < b.fecha_pago ? 1 : -1));
  const ultimo = () => todos()[0] ?? null;
  const delAnio = () => todos().filter((r) => r.fecha_pago.slice(0, 4) === hoy.slice(0, 4));
  const lineas = (clase: "percepcion" | "deduccion") => () => {
    const r = ultimo();
    return tabla([columna("concepto", "Concepto", "texto"), columna("monto", "Monto", "dinero")], (r?.conceptos ?? []).filter((c) => c.clase === clase && c.importe > 0).map((c, i) => ({ registro: `${r!.recibo}:${clase}:${i}`, version: 1, valores: { concepto: c.concepto, monto: c.importe, moneda } })));
  };
  return {
    ...fuentesDeFondo(datos, hoy, moneda),
    nomina_ultimo_neto: () => cifra(ultimo()?.neto ?? null, "dinero", moneda),
    nomina_ultimo_bruto: () => cifra(ultimo()?.bruto ?? null, "dinero", moneda),
    nomina_ultimo_descuentos: () => cifra(ultimo()?.descuentos ?? null, "dinero", moneda),
    nomina_ultimo_otros: () => cifra(ultimo() ? ultimo()!.otros_pagos : null, "dinero", moneda),
    nomina_percepciones: lineas("percepcion"),
    nomina_deducciones: lineas("deduccion"),
    nomina_isr_anual: () => {
      const r = delAnio();
      return cifra(r.length ? r.reduce((a, x) => a + x.isr_retenido, 0) : null, "dinero", moneda);
    },
    nomina_neto_periodo: () => ({ serie: { puntos: todos().map((r) => ({ fecha: r.fecha_pago, valor: r.neto })).reverse(), formato: "dinero", moneda, nombre: "Neto por periodo" } }),
    nomina_faltan: () => {
      const n = calcularNomina(datos, hoy, ahora).filter((e) => e.moneda === moneda);
      // sin recibos aún no hay desde dónde contar: la cifra queda vacía y no dice cero
      return cifra(datos.recibos.length || n.some((e) => e.faltan.length) ? n.reduce((a, e) => a + e.faltan.length, 0) : null, "numero");
    },
    nomina_proximo: () => {
      const n = calcularNomina(datos, hoy, ahora).filter((e) => e.moneda === moneda && e.proximo_pago);
      n.sort((a, b) => (a.proximo_pago!.fecha < b.proximo_pago!.fecha ? -1 : 1));
      const p = n[0];
      return tabla([columna("periodo", "Periodo", "texto"), columna("fecha", "Pago", "fecha")], p ? [{ registro: `${p.empleo}:${p.proximo_pago!.fecha}`, version: 1, valores: { periodo: `${corta(p.proximo_pago!.periodo_desde)} al ${corta(p.proximo_pago!.periodo_hasta)}`, fecha: p.proximo_pago!.fecha } }] : []);
    },
    nomina_recibos: () =>
      tabla(
        [columna("periodo", "Periodo", "texto"), columna("pagado", "Pagado", "fecha"), columna("bruto", "Bruto", "dinero"), columna("descuentos", "Descuentos", "dinero"), columna("neto", "Neto", "dinero")],
        todos().slice(0, 24).map((r) => ({ registro: r.recibo, version: r.version, valores: { periodo: rango(r), pagado: r.fecha_pago, bruto: r.bruto, descuentos: r.descuentos, neto: r.neto, moneda } })),
      ),
  };
}
