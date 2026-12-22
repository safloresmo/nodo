import { diasEntre, lunesDe, serieDeMetrica, sumarDias, unoPorDia } from "./calculos.ts";
import type { Datos } from "./leer.ts";

// «Resumen para tu cita»: lo que la persona anotó en un periodo, junto y sin juicios. Solo cuentas sobre sus registros:
// nada de rangos normales, valoraciones ni consejos.

const r1 = (n: number): number => Math.round(n * 10) / 10;

export interface HabitoDeCita {
  clave: string;
  etiqueta: string;
  /** «dias» para un hábito diario, «semanas» para uno con meta semanal. */
  por: "dias" | "semanas";
  hechos: number;
  posibles: number;
  desde: string;
  /** Días con una casilla marcada o desmarcada dentro de lo contado. */
  registros: number;
}
export interface MedidaDeCita {
  clave: "sueno_horas" | "pulso_reposo" | "pasos" | "hrv";
  etiqueta: string;
  unidad: string;
  promedio: number;
  minimo: number;
  maximo: number;
  registros: number;
}
export interface CitaDeCita {
  registro: string;
  fecha: string;
  hora: string | null;
  que: string;
  tipo: string | null;
  hecha: boolean;
}
export interface ResumenParaCita {
  hoy: string;
  dias: number;
  desde: string;
  peso: { registros: number; primero: { fecha: string; kg: number }; ultimo: { fecha: string; kg: number }; cambio_kg: number | null; puntos: { fecha: string; kg: number }[] } | null;
  entrenamientos: { total: number; semanas: number } | null;
  habitos: HabitoDeCita[];
  medidas: MedidaDeCita[];
  citas: { pasadas: CitaDeCita[]; proxima: CitaDeCita | null };
}

const MEDIDAS: { clave: MedidaDeCita["clave"]; campo: "sueno_min" | "pulso_reposo" | "pasos" | "hrv"; etiqueta: string; unidad: string; escala: number }[] = [
  { clave: "sueno_horas", campo: "sueno_min", etiqueta: "Sueño por noche", unidad: "h", escala: 60 },
  { clave: "pulso_reposo", campo: "pulso_reposo", etiqueta: "Pulso en reposo", unidad: "latidos por minuto", escala: 1 },
  { clave: "pasos", campo: "pasos", etiqueta: "Pasos por día", unidad: "pasos", escala: 1 },
  { clave: "hrv", campo: "hrv", etiqueta: "Variabilidad del pulso", unidad: "ms", escala: 1 },
];

/** Los hábitos cuentan desde el primer día en que su casilla existe en los registros; con meta semanal, por semanas completas de lunes a domingo (la en curso solo si ya cumple), como la racha. */
function habitosDeCita(datos: Datos, hoy: string, desde: string): HabitoDeCita[] {
  const filas = datos.habitos.map((h) => h.d).filter((f) => f.dia <= hoy);
  const salida: HabitoDeCita[] = [];
  for (const { clave, etiqueta, meta_semanal } of datos.habitosDefinidos) {
    const marcadas = filas.filter((f) => typeof f[clave] === "boolean");
    const inicio = marcadas.map((f) => f.dia).sort()[0];
    if (!inicio) continue;
    const arranque = inicio > desde ? inicio : desde;
    const hecho = new Set(marcadas.filter((f) => f[clave] === true).map((f) => f.dia));
    const registros = marcadas.filter((f) => f.dia >= arranque).length;
    if (!meta_semanal) {
      const hechos = [...hecho].filter((d) => d >= arranque).length;
      salida.push({ clave, etiqueta, por: "dias", hechos, posibles: diasEntre(arranque, hoy) + 1, desde: arranque, registros });
      continue;
    }
    let hechos = 0;
    let posibles = 0;
    const primero = lunesDe(arranque) === arranque ? arranque : sumarDias(lunesDe(arranque), 7);
    for (let lunes = primero; lunes <= lunesDe(hoy); lunes = sumarDias(lunes, 7)) {
      const cuenta = Array.from({ length: 7 }, (_, k) => sumarDias(lunes, k)).filter((d) => d <= hoy && hecho.has(d)).length;
      const cerrada = sumarDias(lunes, 6) < hoy;
      if (cuenta >= meta_semanal) hechos++;
      if (cerrada || cuenta >= meta_semanal) posibles++;
    }
    if (posibles) salida.push({ clave, etiqueta, por: "semanas", hechos, posibles, desde: primero, registros });
  }
  return salida;
}

export function resumenParaCita(datos: Datos, hoy: string, dias: number): ResumenParaCita {
  const desde = sumarDias(hoy, -(dias - 1));
  const en = (f: string): boolean => f >= desde && f <= hoy;

  const pesajes = datos.pesajes.filter((p) => en(p.d.fecha));
  const porDia = unoPorDia(pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })));
  const peso = porDia.length
    ? (() => {
        const primero = { fecha: porDia[0]!.fecha, kg: porDia[0]!.kilos };
        const ultimo = { fecha: porDia.at(-1)!.fecha, kg: porDia.at(-1)!.kilos };
        return { registros: pesajes.length, primero, ultimo, cambio_kg: porDia.length > 1 ? r1(ultimo.kg - primero.kg) : null, puntos: porDia.map((p) => ({ fecha: p.fecha, kg: p.kilos })) };
      })()
    : null;

  const entrenos = datos.entrenos.filter((e) => en(e.d.fecha));
  const entrenamientos = entrenos.length ? { total: entrenos.length, semanas: new Set(entrenos.map((e) => lunesDe(e.d.fecha))).size } : null;

  const metricas = datos.metricas.map((m) => ({ fecha: m.d.fecha, pasos: m.d.pasos, sueno_min: m.d.sueno_min, pulso_reposo: m.d.pulso_reposo, hrv: m.d.hrv, parcial: m.d.parcial, confirmado: m.d.confirmado }));
  const medidas: MedidaDeCita[] = [];
  for (const { clave, campo, etiqueta, unidad, escala } of MEDIDAS) {
    const v = serieDeMetrica(metricas, campo, hoy, dias).map((p) => p.valor / escala);
    if (v.length) medidas.push({ clave, etiqueta, unidad, promedio: r1(v.reduce((a, b) => a + b, 0) / v.length), minimo: r1(Math.min(...v)), maximo: r1(Math.max(...v)), registros: v.length });
  }

  // los medicamentos se repiten a diario: la hoja habla de citas, estudios y vacunas
  const citas = datos.agenda
    .filter((a) => a.d.tipo !== "Medicamento")
    .map((a): CitaDeCita => ({ registro: a.id, fecha: a.d.fecha, hora: a.d.hora, que: a.d.que, tipo: a.d.tipo, hecha: a.d.hecho === true }))
    .sort((a, b) => ((a.fecha + (a.hora ?? "")) < (b.fecha + (b.hora ?? "")) ? -1 : 1));

  return {
    hoy,
    dias,
    desde,
    peso,
    entrenamientos,
    habitos: habitosDeCita(datos, hoy, desde),
    medidas,
    citas: { pasadas: citas.filter((c) => en(c.fecha) && c.fecha < hoy), proxima: citas.find((c) => c.fecha >= hoy && !c.hecha) ?? null },
  };
}
