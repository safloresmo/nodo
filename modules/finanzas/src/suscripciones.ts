import { cargoVigente, cobraEn, mesDe, siguienteFecha } from "./calculos.ts";
import { VECES_POR_ANIO } from "./costo-de-fijos.ts";
import type { Datos } from "./leer.ts";
import { logoDe } from "./resumen.ts";

// Los cargos fijos vigentes vistos como suscripciones: cuánto es cada uno al mes y al año, cuántas veces cae en cada uno de los próximos
// doce meses y si ya subió de precio. Solo lee los cargos fijos que ya existen. Estimado: el banco puede cobrar otro día.

/** Lo que dice el nombre de un cargo de la casa o de una deuda; todo lo demás se cuenta como suscripción: sin más dato, no se adivina. */
const DE_LA_CASA = /\b(renta|luz|cfe|agua|gas|predial|hipoteca|pr[eé]stamo|credito|cr[eé]dito|seguro|internet|tel[eé]fono|colegiatura|mantenimiento)\b/i;
/** Lo mismo, dicho por la categoría que la persona le puso. */
const CATEGORIA_DE_LA_CASA = /vivienda|hogar|servicios|deuda|pr[eé]stamo|impuesto/i;

export interface Suscripcion {
  registro: string;
  version: number;
  nombre: string;
  monto: number | null;
  moneda: string;
  frecuencia: string;
  siguiente_fecha: string;
  termina: string | null;
  categoria: string | null;
  logo: string | null;
  /** Falso si su nombre o su categoría dicen que es de la casa (luz, renta, préstamo); sin más dato, verdadero. */
  es_suscripcion: boolean;
  /** Centavos al año (monto por las veces que cae: la semana cuenta 52, la quincena 24) y al mes (el año entre 12, redondeado al centavo). */
  al_anio: number;
  al_mes: number;
  /** Cuántas veces cae en cada uno de los próximos 12 meses; el primero es el mes de hoy. */
  cobros: number[];
  /** Los días exactos de esos cobros; uno atrasado de un mes anterior cuenta como de hoy, porque sigue por pagar. */
  fechas: string[];
  /** Lo que de verdad se cobrará en esos doce meses: el monto por cada cobro que cae (un cargo que termina antes suma menos que un año). */
  en_12_meses: number;
  subio: { antes: number; ahora: number } | null;
}

export function suscripciones(datos: Pick<Datos, "recurrentes" | "categorias">, hoy: string, subieron: { recurrente: string; antes: number; ahora: number }[]): Suscripcion[] {
  const inicio = `${mesDe(hoy)}-01`;
  const meses = Array.from({ length: 12 }, (_, i) => {
    const [y, m] = mesDe(hoy).split("-").map(Number) as [number, number];
    const t = y * 12 + (m - 1) + i;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  });
  const categorias = new Map(datos.categorias.map((c) => [c.id, c.d.nombre]));
  return datos.recurrentes
    .filter((r) => cargoVigente(r.d))
    .map((r) => {
      const d = r.d;
      const frecuencia = d.frecuencia ?? "mensual";
      const cobros = Array<number>(12).fill(0);
      const fechas: string[] = [];
      let fecha = d.siguiente_fecha;
      // la siguiente fecha puede estar atrasada: el primer cobro que cuenta es el de este mes en adelante
      for (let i = 0; i < 400 && fecha <= `${meses[11]}-31` && cobraEn(d.termina, fecha); i++) {
        // un cobro atrasado sigue pendiente: cae en este mes
        cobros[fecha >= inicio ? meses.indexOf(mesDe(fecha)) : 0]!++;
        fechas.push(fecha >= inicio ? fecha : hoy);
        fecha = siguienteFecha(fecha, frecuencia, d.dia);
      }
      const al_anio = d.monto ? d.monto * VECES_POR_ANIO[frecuencia] : 0;
      const marca = logoDe(d.marca, d.nombre);
      const categoria = d.categoria ? (categorias.get(d.categoria) ?? null) : null;
      const sube = subieron.find((s) => s.recurrente === r.id);
      return {
        registro: r.id,
        version: r.version,
        nombre: d.nombre,
        monto: d.monto ?? null,
        moneda: d.moneda ?? "MXN",
        frecuencia,
        siguiente_fecha: d.siguiente_fecha,
        termina: d.termina ?? null,
        categoria,
        logo: marca.logo,
        es_suscripcion: !DE_LA_CASA.test(d.nombre) && !CATEGORIA_DE_LA_CASA.test(categoria ?? ""),
        al_anio,
        al_mes: Math.round(al_anio / 12),
        cobros,
        fechas,
        en_12_meses: (d.monto ?? 0) * cobros.reduce((a, x) => a + x, 0),
        subio: sube ? { antes: sube.antes, ahora: sube.ahora } : null,
      };
    })
    .sort((a, b) => b.al_anio - a.al_anio || (a.nombre < b.nombre ? -1 : 1));
}
