import type { SummarySource } from "@nodo/blocks";
import { type ConfigDeFondo, type LecturaDeEstado, type LecturaDeFondo, centsToPesos, estadoDeFondo, leerFondo, recibosDeFondo } from "@nodo/core";
import type { Empleo } from "./calculos.ts";
import { columna, tabla } from "./bloques-comun.ts";
import type { Datos, FondoD, Reg } from "./leer.ts";

// El fondo de ahorro de un empleo: lo que llevas aportado según tus recibos, lo que pone la empresa (del recibo, o estimado con la
// configuración que regía) y lo ya entregado. La cuenta está en @nodo/core porque Finanzas la repite con los mismos datos.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export const configuraciones = (datos: Datos, empleo: string): Reg<FondoD>[] => datos.fondos.filter((f) => f.d.empleo === empleo).sort((a, b) => (a.d.desde < b.d.desde ? -1 : 1));

export const enConfig = (f: FondoD): ConfigDeFondo => ({ desde: f.desde, hasta: f.hasta, porcentaje_trabajador: f.porcentaje_trabajador, empresa_iguala: f.empresa_iguala, porcentaje_empresa: f.porcentaje_empresa, tope_anual: f.tope_anual, entrega_mes: f.entrega_mes, entrega_dia: f.entrega_dia });

/** Lo que la cuenta del fondo necesita de un empleo: su configuración, sus recibos con ahorro y sus entregas. */
export function entradaDeFondo(datos: Datos, empleo: string, hoy: string) {
  const recibos = datos.recibos.filter((r) => r.d.empleo === empleo);
  const vivos = new Set(recibos.map((r) => r.id));
  return {
    configs: configuraciones(datos, empleo).map((f) => enConfig(f.d)),
    recibos: recibosDeFondo(recibos.map((r) => ({ id: r.id, fecha_pago: r.d.fecha_pago })), datos.conceptos.filter((c) => vivos.has(c.d.recibo)).map((c) => ({ recibo: c.d.recibo, clase: c.d.clase, tipo: c.d.tipo, grupo: c.d.grupo, importe: c.d.importe })), datos.tipos.map((t) => ({ clase: t.d.clase, clave: t.d.clave, grupo: t.d.grupo }))),
    entregas: datos.entregas.filter((e) => e.d.empleo === empleo).map((e) => ({ fecha: e.d.fecha, monto: e.d.monto })),
    hoy,
  };
}

/** La cuenta del fondo de un empleo con los datos del área. */
export const fondoDe = (datos: Datos, empleo: string, hoy: string): LecturaDeFondo => leerFondo(entradaDeFondo(datos, empleo, hoy));

const describirEmpresa = (c: ConfigDeFondo | FondoD): string => (c.empresa_iguala ? "iguala lo tuyo" : c.porcentaje_empresa === 0 ? "no pone nada" : c.porcentaje_empresa !== null ? `pone ${c.porcentaje_empresa} %` : "no se sabe si pone algo");

export function describirConfig(f: Reg<FondoD>) {
  return {
    fondo: f.id,
    version: f.version,
    desde: f.d.desde,
    hasta: f.d.hasta,
    porcentaje_trabajador: f.d.porcentaje_trabajador,
    empresa: describirEmpresa(f.d),
    empresa_iguala: f.d.empresa_iguala,
    porcentaje_empresa: f.d.porcentaje_empresa,
    base: f.d.base,
    tope_anual: f.d.tope_anual,
    entrega_mes: f.d.entrega_mes,
    entrega_dia: f.d.entrega_dia,
    nota: f.d.nota,
  };
}

/** En qué punto va el fondo de un empleo: sin configurar, preparado (sin fecha y sin recibos con ahorro), por empezar, en marcha, pausado o entregado. */
export function estadoDe(datos: Datos, empleo: string, hoy: string, lectura: LecturaDeFondo = fondoDe(datos, empleo, hoy)): LecturaDeEstado {
  return estadoDeFondo({ configs: configuraciones(datos, empleo).map((f) => enConfig(f.d)), recibos_con_ahorro: lectura.aportes.length, recibos_sin_entregar: lectura.pendiente.recibos, entregas: lectura.entregas, hoy });
}

/** ¿Este empleo lleva un fondo que ya cuenta? Preparado y por empezar no cuentan en ningún total ni salen en el tablero. */
export const llevaFondo = (datos: Datos, emp: Reg<Empleo>, hoy: string): boolean => {
  const l = fondoDe(datos, emp.id, hoy);
  const { estado } = estadoDe(datos, emp.id, hoy, l);
  return estado === "en_marcha" || estado === "pausado" || estado === "entregado" || l.aportes.length > 0 || l.entregas.length > 0;
};

// ---------- lo que leen los bloques del tablero «Nómina» ----------

const textoDeEntrega = (mes: number, dia: number | null) => (dia === null ? `en ${MESES[mes - 1]}` : `el ${dia} de ${MESES[mes - 1]}`);

/** Cifras, reparto y fechas del fondo, en la moneda principal. Sin fondo, todo vacío (null): la hoja dice cómo empezar y no pone ceros. */
export function fuentesDeFondo(datos: Datos, hoy: string, moneda: string): Record<string, () => SummarySource> {
  const delEmpleo = () => datos.empleos.filter((e) => e.d.moneda === moneda && llevaFondo(datos, e, hoy)).map((e) => ({ e, l: fondoDe(datos, e.id, hoy) }));
  const suma = (de: (l: LecturaDeFondo) => number) => delEmpleo().reduce((a, x) => a + de(x.l), 0);
  return {
    nomina_fondo_total: () => {
      const hay = delEmpleo();
      const estimado = hay.some((x) => x.l.pendiente.empresa_estimada > 0);
      return { cifra: { valor: hay.length ? suma((l) => l.pendiente.total) : null, formato: "dinero", moneda, nota: estimado ? "Lo de la empresa está estimado hasta que tus recibos lo traigan." : "Lo que dicen tus recibos." } };
    },
    nomina_fondo_partes: () =>
      tabla(
        [columna("concepto", "De quién", "texto"), columna("monto", "Monto", "dinero")],
        [
          { concepto: "Tuyo, según tus recibos", monto: suma((l) => l.pendiente.trabajador) },
          { concepto: "De la empresa, según tus recibos", monto: suma((l) => l.pendiente.empresa_real) },
          { concepto: "De la empresa, estimado", monto: suma((l) => l.pendiente.empresa_estimada) },
        ]
          .filter((f) => f.monto > 0)
          .map((f) => ({ registro: f.concepto, version: 1, valores: { ...f, moneda } })),
      ),
    nomina_fondo_entrega: () => {
      const filas = delEmpleo().flatMap(({ e, l }) => {
        const salida: { concepto: string; fecha: string | null; monto: number | null }[] = [];
        const p = l.proxima_entrega;
        if (p) salida.push({ concepto: p.fecha ? `Se entrega (estimado)${datos.empleos.length > 1 ? ` en ${e.d.nombre}` : ""}` : `Se entrega ${textoDeEntrega(p.mes, p.dia)}`, fecha: p.fecha, monto: l.pendiente.total });
        const ultima = l.entregas.filter((x) => x.fecha <= hoy).at(-1);
        if (ultima) salida.push({ concepto: ultima.diferencia === 0 ? "Última entrega" : `Última entrega (${ultima.diferencia > 0 ? "recibiste" : "faltaron"} ${centsToPesos(Math.abs(ultima.diferencia))} ${ultima.diferencia > 0 ? "más" : "menos"} de lo estimado)`, fecha: ultima.fecha, monto: ultima.monto });
        return salida;
      });
      return tabla([columna("concepto", "Entrega", "texto"), columna("fecha", "Fecha", "fecha"), columna("monto", "Monto", "dinero")], filas.map((f, i) => ({ registro: `fondo:${i}`, version: 1, valores: { ...f, moneda } })));
    },
  };
}
