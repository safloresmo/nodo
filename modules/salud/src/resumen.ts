import type { Summaries, SummarySource } from "@nodo/blocks";
import {
  type Alimentacion, type Habito, type Punto, type Racha, type Record1, type SemanaDeEntreno, type TendenciaDePeso,
  alimentacion, avanceDePeso, cumplimientoDeHabitos, diasDeActividad, fechasActivas, fechaEstimadaDePeso, minutosPorTipo, promedioDeMetrica,
  rachaDeFuerza, recordsPersonales, semanasDeEntreno, seriesPorGrupo, serieDeMetrica, sumarDias, tendenciaDelPeso, unoPorDia,
} from "./calculos.ts";
import { type Datos, entrenosCompletos } from "./leer.ts";

// El resumen: lo que la página y el agente leen, calculado de los registros en cada lectura. Nada se guarda: ni la
// tendencia, ni la racha, ni los totales del día. Cada cuenta está definida en calculos.ts y probada a mano.

export interface MetaAvance {
  meta: string;
  tipo: string;
  nombre: string;
  /** Lo avanzado, en la unidad de la meta (para el peso, los kg ya ganados o perdidos hacia ella). */
  avanzado: number | null;
  total: number | null;
  /** 0 a 100, sin redondear hacia arriba. */
  avance: number | null;
  actual: number | null;
  objetivo: number;
  unidad: string;
  fecha_estimada?: string | null;
  estimado: boolean;
}

export interface Resumen {
  hoy: string;
  peso: TendenciaDePeso & { meta: MetaAvance | null };
  entrenamiento: {
    esta_semana: SemanaDeEntreno;
    semanas: SemanaDeEntreno[];
    racha: Racha | null;
    records: Record1[];
    series_por_grupo: { grupo: string; series: number }[];
    minutos_por_tipo: { tipo: string; minutos: number; sesiones: number }[];
    dias_activos_7: number;
    dias_activos_28: number;
    ultimo: { fecha: string; actividad: string; tipo: string | null; minutos: number | null } | null;
  };
  habitos: Habito[];
  alimentacion: Alimentacion;
  reloj: { sueno_horas: { valor: number; dias: number } | null; pasos: { valor: number; dias: number } | null; pulso_reposo: { valor: number; dias: number } | null };
  agenda: { registro: string; version: number; fecha: string; hora: string | null; que: string; tipo: string | null; detalle: string | null; vencido: boolean }[];
  metas: MetaAvance[];
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** Las citas y tomas sin hacer: las de hace hasta 7 días (atrasadas) y las de los próximos 30. */
function agendaPendiente(datos: Datos, hoy: string): Resumen["agenda"] {
  return datos.agenda
    .filter((a) => a.d.hecho !== true && a.d.fecha >= sumarDias(hoy, -7) && a.d.fecha <= sumarDias(hoy, 30))
    .sort((a, b) => (a.d.fecha + (a.d.hora ?? "")) < (b.d.fecha + (b.d.hora ?? "")) ? -1 : 1)
    .map((a) => ({ registro: a.id, version: a.version, fecha: a.d.fecha, hora: a.d.hora, que: a.d.que, tipo: a.d.tipo, detalle: a.d.detalle, vencido: a.d.fecha < hoy }));
}

/** El punto de partida de una meta de peso: el que se escribió o, si no, el primer pesaje desde «desde» (o el primero que haya). */
function inicioDePeso(datos: Datos, meta: Datos["metas"][number]): number | null {
  if (meta.d.inicio !== null && meta.d.inicio !== undefined) return meta.d.inicio;
  const dias = unoPorDia(datos.pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })));
  return (meta.d.desde ? dias.find((p) => p.fecha >= meta.d.desde!) : dias[0])?.kilos ?? null;
}

/** La meta de cada tipo que rige hoy: la de «desde» más reciente que ya empezó. */
const vigentes = (datos: Datos, hoy: string) => {
  const por = new Map<string, Datos["metas"][number]>();
  for (const m of [...datos.metas].sort((a, b) => ((a.d.desde ?? "") < (b.d.desde ?? "") ? -1 : 1))) if (!m.d.desde || m.d.desde <= hoy) por.set(m.d.tipo, m);
  return por;
};

export function calcularResumen(datos: Datos, hoy: string): Resumen {
  const metas = vigentes(datos, hoy);
  const entrenos = entrenosCompletos(datos);
  const peso = tendenciaDelPeso(datos.pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })), hoy);

  const semanas = semanasDeEntreno(entrenos, hoy, 12);
  const ultimo = [...datos.entrenos].filter((e) => e.d.fecha <= hoy).sort((a, b) => (a.d.fecha < b.d.fecha ? 1 : -1))[0];
  const fuerzaMeta = metas.get("fuerza_semana")?.d.valor;
  const racha = rachaDeFuerza(entrenos, hoy, fuerzaMeta ?? 2);

  const claves = datos.habitosDefinidos;
  const habitos = cumplimientoDeHabitos(datos.habitos.map((h) => ({ ...h.d })), claves, hoy);
  const comidas = datos.comidas.map((c) => ({ fecha: c.d.fecha, momento: c.d.momento, calorias: c.d.calorias, proteina: c.d.proteina, carbohidratos: c.d.carbohidratos, grasa: c.d.grasa, parcial: c.d.parcial }));
  const metricas = datos.metricas.map((m) => ({ fecha: m.d.fecha, pasos: m.d.pasos, sueno_min: m.d.sueno_min, pulso_reposo: m.d.pulso_reposo, hrv: m.d.hrv, parcial: m.d.parcial, confirmado: m.d.confirmado }));
  const dias28 = fechasActivas(entrenos, metricas, sumarDias(hoy, -27), hoy);
  const sueno = promedioDeMetrica(metricas, "sueno_min", hoy);
  const reloj = { sueno_horas: sueno && { valor: r1(sueno.valor / 60), dias: sueno.dias }, pasos: promedioDeMetrica(metricas, "pasos", hoy), pulso_reposo: promedioDeMetrica(metricas, "pulso_reposo", hoy) };

  const avances: MetaAvance[] = [];
  const mp = metas.get("peso");
  if (mp) {
    const inicio = inicioDePeso(datos, mp);
    const actual = peso.tendencia_kg ?? peso.ultimo?.kg ?? null;
    const a = inicio !== null && actual !== null ? avanceDePeso(inicio, mp.d.valor, actual) : null;
    const total = inicio === null ? null : r1(Math.abs(inicio - mp.d.valor));
    const sentido = inicio !== null && inicio > mp.d.valor ? 1 : -1;
    avances.push({
      meta: mp.id, tipo: "peso", nombre: inicio === null ? `Llegar a ${r1(mp.d.valor)} kg` : `${inicio > mp.d.valor ? "Bajar" : "Subir"} de ${r1(inicio)} a ${r1(mp.d.valor)} kg`,
      avanzado: inicio !== null && actual !== null ? r1(Math.max(0, Math.min(total ?? 0, (inicio - actual) * sentido))) : null, total, avance: a?.avance ?? null, actual, objetivo: mp.d.valor, unidad: "kg",
      fecha_estimada: actual !== null ? fechaEstimadaDePeso(actual, mp.d.valor, peso.cambio_semanal_kg, hoy) : null, estimado: peso.tendencia_kg !== null,
    });
  }
  const mf = metas.get("fuerza_semana");
  if (mf) {
    const n = racha?.esta_semana ?? 0;
    avances.push({ meta: mf.id, tipo: "fuerza_semana", nombre: "Días de fuerza esta semana", avanzado: n, total: mf.d.valor, avance: Math.floor(Math.min(100, (n / mf.d.valor) * 100)), actual: n, objetivo: mf.d.valor, unidad: "días", estimado: false });
  }
  const mpa = metas.get("pasos");
  if (mpa) {
    const p = reloj.pasos?.valor ?? null;
    avances.push({ meta: mpa.id, tipo: "pasos", nombre: "Pasos por día (promedio de 7)", avanzado: p, total: mpa.d.valor, avance: p === null ? null : Math.floor(Math.min(100, (p / mpa.d.valor) * 100)), actual: p, objetivo: mpa.d.valor, unidad: "pasos", estimado: false });
  }
  const ms = metas.get("sueno_horas");
  if (ms) {
    const h = reloj.sueno_horas?.valor ?? null;
    avances.push({ meta: ms.id, tipo: "sueno_horas", nombre: "Horas de sueño (promedio de 7)", avanzado: h, total: ms.d.valor, avance: h === null ? null : Math.floor(Math.min(100, (h / ms.d.valor) * 100)), actual: h, objetivo: ms.d.valor, unidad: "h", estimado: false });
  }

  return {
    hoy,
    peso: { ...peso, meta: avances.find((m) => m.tipo === "peso") ?? null },
    entrenamiento: {
      esta_semana: semanas.at(-1)!,
      semanas,
      racha,
      records: recordsPersonales(entrenos, hoy),
      series_por_grupo: seriesPorGrupo(entrenos, hoy),
      minutos_por_tipo: minutosPorTipo(entrenos, hoy),
      dias_activos_7: dias28.filter((f) => f >= sumarDias(hoy, -6)).length,
      dias_activos_28: dias28.length,
      ultimo: ultimo ? { fecha: ultimo.d.fecha, actividad: ultimo.d.actividad, tipo: ultimo.d.tipo ?? null, minutos: ultimo.d.minutos ?? null } : null,
    },
    habitos,
    alimentacion: alimentacion(comidas, datos.metas.map((m) => ({ tipo: m.d.tipo, valor: m.d.valor, desde: m.d.desde })), hoy),
    reloj,
    agenda: agendaPendiente(datos, hoy),
    metas: avances,
  };
}

// ─────────── lo que leen los bloques ───────────

const columna = (campo: string, etiqueta: string, tipo: "texto" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
const cifra = (valor: number | null): SummarySource => ({ cifra: { valor, formato: "numero" } });
const serie = (puntos: Punto[], nombre?: string): SummarySource => ({ serie: { puntos, formato: "numero", ...(nombre ? { nombre } : {}) } });
const tabla = (columnas: ReturnType<typeof columna>[], filas: { registro: string; version?: number; valores: Record<string, unknown> }[]): SummarySource => ({ tabla: { columnas, filas: filas.map((f) => ({ registro: f.registro, version: f.version ?? 1, valores: f.valores })) } });
const sinNulos = (puntos: { fecha: string; valor: number | null }[]): Punto[] => puntos.filter((p): p is Punto => p.valor !== null);

/** La última medida con grasa y músculo, repartida en partes que suman el peso (lo que no es grasa, músculo ni hueso va en «Resto»). */
function composicion(datos: Datos, hoy: string): { registro: string; valores: Record<string, unknown> }[] {
  const p = datos.pesajes.filter((x) => x.d.fecha <= hoy && x.d.musculo != null && (x.d.grasa_kg != null || x.d.grasa != null)).sort((a, b) => (a.d.fecha + (a.d.medido_en ?? "")) < (b.d.fecha + (b.d.medido_en ?? "")) ? -1 : 1).at(-1);
  if (!p) return [];
  const kilos = p.d.kilos;
  const grasa = (p.d.grasa_kg as number | null) ?? (kilos * (p.d.grasa as number)) / 100;
  const partes: [string, number][] = [["Grasa", grasa], ["Músculo", p.d.musculo as number]];
  if (p.d.hueso != null) partes.push(["Hueso", p.d.hueso as number]);
  partes.push(["Resto", Math.max(0, kilos - partes.reduce((t, x) => t + x[1], 0))]);
  return partes.map(([parte, kg]) => ({ registro: parte, valores: { parte, kg: r1(kg) } }));
}

export function paraBloques(r: Resumen, datos: Datos): Summaries {
  const hoy = r.hoy;
  const entrenos = () => entrenosCompletos(datos);
  const semanasDe = (): SemanaDeEntreno[] => semanasDeEntreno(entrenos(), hoy, 26);
  const metricas = () => datos.metricas.map((m) => ({ fecha: m.d.fecha, pasos: m.d.pasos, sueno_min: m.d.sueno_min, pulso_reposo: m.d.pulso_reposo, hrv: m.d.hrv, parcial: m.d.parcial, confirmado: m.d.confirmado }));
  const a = r.alimentacion;
  const fuentes: Record<string, () => SummarySource> = {
    peso: () => cifra(r.peso.tendencia_kg),
    peso_ultimo: () => cifra(r.peso.ultimo?.kg ?? null),
    cambio_semanal: () => cifra(r.peso.cambio_semanal_kg),
    cambio_mensual: () => cifra(r.peso.cambio_mensual_kg),
    peso_tendencia: () => serie(sinNulos(r.peso.puntos.map((p) => ({ fecha: p.fecha, valor: p.tendencia }))), "Tendencia"),
    composicion_corporal: () => tabla([columna("parte", "Parte", "texto"), columna("kg", "Kilos", "numero")], composicion(datos, hoy)),
    peso_pesajes: () => serie(r.peso.puntos.map((p) => ({ fecha: p.fecha, valor: p.kg })), "Pesajes"),

    sesiones_semana: () => cifra(r.entrenamiento.esta_semana.sesiones),
    dias_activos_7: () => cifra(r.entrenamiento.dias_activos_7),
    racha_semanas: () => cifra(r.entrenamiento.racha?.seguidas ?? null),
    volumen_semana: () => cifra(r.entrenamiento.esta_semana.volumen),
    minutos_semana: () => cifra(r.entrenamiento.esta_semana.minutos),
    entreno_dia: () => serie(diasDeActividad(entrenos(), sumarDias(hoy, -182), hoy)),
    volumen_semanal: () => serie(semanasDe().map((s) => ({ fecha: s.semana, valor: s.volumen })), "Kilos movidos"),
    sesiones_semanales: () => serie(semanasDe().map((s) => ({ fecha: s.semana, valor: s.sesiones })), "Sesiones"),
    minutos_semanales: () => serie(semanasDe().map((s) => ({ fecha: s.semana, valor: s.minutos })), "Minutos"),
    esfuerzo_semanal: () => serie(sinNulos(semanasDe().map((s) => ({ fecha: s.semana, valor: s.esfuerzo }))), "Esfuerzo"),
    records: () => tabla([columna("ejercicio", "Ejercicio", "texto"), columna("rm", "1RM estimado (kg)", "numero"), columna("mejor", "Mejor peso (kg)", "numero"), columna("fecha", "Desde", "fecha")], r.entrenamiento.records.slice(0, 12).map((x, i) => ({ registro: `${i}`, valores: { ejercicio: x.ejercicio, rm: x.rm?.kg ?? null, mejor: x.mejor_peso?.kg ?? null, fecha: x.ultimo, nuevo: x.nuevo } }))),
    grupos: () => tabla([columna("grupo", "Grupo", "texto"), columna("series", "Series", "numero")], r.entrenamiento.series_por_grupo.map((g) => ({ registro: g.grupo, valores: g }))),
    tipos: () => tabla([columna("tipo", "Actividad", "texto"), columna("minutos", "Minutos", "numero"), columna("sesiones", "Sesiones", "numero")], r.entrenamiento.minutos_por_tipo.map((t) => ({ registro: t.tipo, valores: t }))),
    semanas: () => tabla([columna("semana", "Semana", "fecha"), columna("sesiones", "Sesiones", "numero"), columna("minutos", "Minutos", "numero"), columna("volumen", "Kilos movidos", "numero")], semanasDe().slice(-12).map((s) => ({ registro: s.semana, valores: { ...s } }))),

    habitos_hoy: () => cifra(r.habitos.filter((h) => h.marcado_hoy === true).length),
    cumplimiento_7: () => cifra(r.habitos.length ? Math.round((r.habitos.reduce((t, h) => t + Math.min(1, h.hechos_7 / (h.meta_semanal ?? 7)), 0) / r.habitos.length) * 100) : null),
    habitos: () => tabla([columna("nombre", "Hábito", "texto"), columna("hechos", "Días", "numero"), columna("meta", "De", "numero"), columna("racha", "Racha", "numero")], r.habitos.map((h) => ({ registro: h.clave, valores: { nombre: h.etiqueta, hechos: h.meta_semanal ? h.hechos_semana : h.hechos_7, meta: h.meta_semanal ?? 7, racha: h.racha } }))),
    habitos_dia: () => {
      const claves = datos.habitosDefinidos.map((h) => h.clave);
      return serie(datos.habitos.map((h) => ({ fecha: h.d.dia, valor: claves.filter((k) => h.d[k] === true).length })).filter((p) => p.valor > 0).sort((x, y) => (x.fecha < y.fecha ? -1 : 1)));
    },

    calorias_hoy: () => cifra(a.hoy?.consumido.calorias ?? null),
    calorias_restantes: () => cifra(a.hoy?.restante_calorias ?? null),
    proteina_hoy: () => cifra(a.hoy?.consumido.proteina ?? null),
    calorias_promedio: () => cifra(a.promedio_7?.calorias ?? null),
    calorias_dia: () => serie(a.serie, "Calorías"),
    calorias_objetivo: () => serie(a.objetivo_serie, "Objetivo"),
    macros_hoy: () => tabla([columna("nombre", "Macro", "texto"), columna("consumido", "Hoy", "numero"), columna("objetivo", "Objetivo", "numero")], ([["calorias", "Calorías (kcal)"], ["proteina", "Proteína (g)"], ["carbohidratos", "Carbohidratos (g)"], ["grasa", "Grasa (g)"]] as const).flatMap(([k, nombre]) => (a.hoy?.objetivo[k] != null ? [{ registro: k, valores: { nombre, consumido: a.hoy.consumido[k] ?? 0, objetivo: a.hoy.objetivo[k] } }] : []))),

    sueno_promedio: () => cifra(r.reloj.sueno_horas?.valor ?? null),
    pasos_promedio: () => cifra(r.reloj.pasos?.valor ?? null),
    sueno_serie: () => serie(serieDeMetrica(metricas(), "sueno_min", hoy).map((p) => ({ fecha: p.fecha, valor: r1(p.valor / 60) })), "Horas"),
    pasos_serie: () => serie(serieDeMetrica(metricas(), "pasos", hoy), "Pasos"),

    metas: () => tabla([columna("nombre", "Meta", "texto"), columna("avanzado", "Llevas", "numero"), columna("total", "Meta", "numero"), columna("avance", "Avance %", "numero")], r.metas.filter((m) => m.total !== null && m.avanzado !== null).map((m) => ({ registro: m.meta, valores: { nombre: m.nombre, avanzado: m.avanzado, total: m.total, avance: m.avance } }))),
    agenda: () => tabla([columna("que", "Qué", "texto"), columna("tipo", "Tipo", "texto"), columna("fecha", "Fecha", "fecha"), columna("hora", "Hora", "texto")], r.agenda.map((x) => ({ registro: x.registro, version: x.version, valores: { que: x.que, tipo: x.tipo, fecha: x.fecha, hora: x.hora, vencido: x.vencido } }))),
    proximas: () => tabla([columna("que", "Qué", "texto"), columna("fecha", "Fecha", "fecha"), columna("hora", "Hora", "texto")], r.agenda.slice(0, 6).map((x) => ({ registro: x.registro, version: x.version, valores: { que: x.que, fecha: x.fecha, hora: x.hora, vencido: x.vencido } }))),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Salud no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}

/** Lo que devuelve la acción de resumen sin los datos crudos de las gráficas: lo que un agente lee de un vistazo. */
export function paraAgentes(r: Resumen): Record<string, unknown> {
  const { serie: _s, objetivo_serie: _o, ...alimentacion } = r.alimentacion;
  return { ...r, peso: { ...r.peso, puntos: r.peso.puntos.slice(-30) }, entrenamiento: { ...r.entrenamiento, semanas: r.entrenamiento.semanas.slice(-8), records: r.entrenamiento.records.slice(0, 10) }, alimentacion };
}
