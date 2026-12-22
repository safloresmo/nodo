// Cálculos puros de Salud: sin base, sin red y sin reloj. La fecha de hoy llega como argumento.
// Fechas AAAA-MM-DD (de calendario, sin zona); pesos en kg, distancias en m, tiempos en minutos o segundos según el campo.
// Lo desconocido es null, nunca cero. Nada de esto da consejo médico: son cuentas sobre lo que la persona registró.

import { normalizeConcept } from "@nodo/core";

export interface Punto {
  fecha: string;
  valor: number;
}

const aDias = (f: string): number => Math.round(Date.parse(`${f}T00:00:00Z`) / 864e5);
export const diasEntre = (a: string, b: string): number => aDias(b) - aDias(a);
export const sumarDias = (f: string, n: number): string => new Date((aDias(f) + n) * 864e5).toISOString().slice(0, 10);
/** El lunes de la semana de `f`: las semanas de Salud van de lunes a domingo. */
export const lunesDe = (f: string): string => sumarDias(f, -((new Date(`${f}T00:00:00Z`).getUTCDay() + 6) % 7));
const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const media = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
const sinAcentos = (t: string): string => t.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

// ───────────────────────── peso ─────────────────────────

export interface Pesaje {
  fecha: string;
  kilos: number;
  /** El instante de la medida (ISO, UTC), si se sabe. */
  medido_en?: string | null;
}

/** Un valor por día: el primero de la mañana (el de menor instante); sin hora va después de los que la traen y, entre ellos, el primero que llegó. */
export function unoPorDia(filas: Pesaje[]): Pesaje[] {
  const por = new Map<string, Pesaje>();
  for (const p of filas) {
    if (!Number.isFinite(p.kilos)) continue;
    const a = por.get(p.fecha);
    if (!a || (p.medido_en ?? "~") < (a.medido_en ?? "~")) por.set(p.fecha, p);
  }
  return [...por.values()].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}

/** Cuánto pesa lo anterior en la media móvil por cada día que pasa: 0.9 por día, una ventana de unos 10 días. */
export const DECAIMIENTO = 0.9;
export interface PuntoDePeso {
  fecha: string;
  kg: number;
  /** null mientras no hay datos para una tendencia. */
  tendencia: number | null;
}

/**
 * Media móvil exponencial con huecos: la primera lectura es la tendencia inicial y cada nueva pesa 1 − 0.9^días, de modo
 * que un pesaje tras una semana sin medir mueve más la tendencia que uno del día siguiente.
 */
export function suavizar(dias: Pesaje[]): { fecha: string; kg: number; tendencia: number }[] {
  const out: { fecha: string; kg: number; tendencia: number }[] = [];
  dias.forEach((p, i) => {
    const w = i ? DECAIMIENTO ** diasEntre(dias[i - 1]!.fecha, p.fecha) : 0;
    out.push({ fecha: p.fecha, kg: p.kilos, tendencia: i ? w * out[i - 1]!.tendencia + (1 - w) * p.kilos : p.kilos });
  });
  return out;
}

export interface TendenciaDePeso {
  estado: "sin_datos" | "pocos_datos" | "ok";
  ultimo: { fecha: string; kg: number } | null;
  tendencia_kg: number | null;
  /** Cuánto cambia la tendencia en una semana, de las últimas dos; null si faltan pesajes o el último es viejo. */
  cambio_semanal_kg: number | null;
  /** Cuánto cambia en 30 días, de los últimos 28 o más; mismas condiciones. */
  cambio_mensual_kg: number | null;
  pesajes_28_dias: number;
  dias_desde_ultimo: number | null;
  desactualizada: boolean;
  confianza: "alta" | "media" | "baja" | null;
  /** Qué falta, en una frase, cuando algo es null. */
  nota: string | null;
  puntos: PuntoDePeso[];
  estimado: true;
}

/** Con menos de esto no hay tendencia: dos lecturas no distinguen una baja de un día con agua. */
export const MIN_PESAJES = 3;
export const MIN_DIAS_DE_PESAJES = 7;
/** Pasado esto sin pesarse, la tendencia se muestra pero ya no dice cuánto cambia. */
export const DIAS_PARA_DESACTUALIZAR = 14;

export function tendenciaDelPeso(filas: Pesaje[], hoy: string, vista = 120): TendenciaDePeso {
  const dias = unoPorDia(filas.filter((p) => p.fecha <= hoy));
  const vacio = { estimado: true as const, puntos: [], ultimo: null, tendencia_kg: null, cambio_semanal_kg: null, cambio_mensual_kg: null, pesajes_28_dias: 0, dias_desde_ultimo: null, desactualizada: false, confianza: null };
  if (!dias.length) return { ...vacio, estado: "sin_datos", nota: "Sin pesajes todavía." };
  const ultimoDia = dias.at(-1)!;
  const desde = diasEntre(ultimoDia.fecha, hoy);
  const en28 = dias.filter((p) => diasEntre(p.fecha, hoy) <= 28).length;
  const ultimo = { fecha: ultimoDia.fecha, kg: r1(ultimoDia.kilos) };
  const lecturas = dias.slice(-300).map((p) => ({ fecha: p.fecha, kg: r1(p.kilos) }));
  const base = { ...vacio, ultimo, pesajes_28_dias: en28, dias_desde_ultimo: desde, desactualizada: desde > DIAS_PARA_DESACTUALIZAR };
  const span = diasEntre(dias[0]!.fecha, ultimoDia.fecha);
  if (dias.length < MIN_PESAJES || span < MIN_DIAS_DE_PESAJES) {
    return { ...base, estado: "pocos_datos", nota: `Con ${MIN_PESAJES} pesajes en una semana o más se calcula la tendencia; llevas ${dias.length} en ${span + 1} ${span === 0 ? "día" : "días"}.`, puntos: lecturas.map((p) => ({ ...p, tendencia: null })) };
  }
  const t = suavizar(dias);
  const fin = t.at(-1)!;
  const hacia = (minimo: number) => t.findLast((p) => diasEntre(p.fecha, fin.fecha) >= minimo);
  const lecturasEn = (n: number) => t.filter((p) => diasEntre(p.fecha, fin.fecha) <= n).length;
  const sem = hacia(14);
  const mes = hacia(28);
  const vieja = base.desactualizada;
  const cambio_semanal_kg = !vieja && sem && lecturasEn(14) >= 3 ? r2(((fin.tendencia - sem.tendencia) / diasEntre(sem.fecha, fin.fecha)) * 7) : null;
  const cambio_mensual_kg = !vieja && mes && lecturasEn(28) >= 4 ? r2(((fin.tendencia - mes.tendencia) / diasEntre(mes.fecha, fin.fecha)) * 30) : null;
  const nota = vieja ? `Hace ${desde} días que no te pesas: la tendencia ya no dice cuánto cambia.` : cambio_semanal_kg === null ? "Con pesajes de hace dos semanas o más, y al menos 3 en ellas, se dice cuánto cambia por semana." : null;
  return {
    ...base,
    estado: "ok",
    tendencia_kg: r1(fin.tendencia),
    cambio_semanal_kg,
    cambio_mensual_kg,
    confianza: en28 >= 10 ? "alta" : en28 >= 4 ? "media" : "baja",
    nota,
    puntos: t.filter((p) => diasEntre(p.fecha, hoy) < vista).map((p) => ({ fecha: p.fecha, kg: r1(p.kg), tendencia: r1(p.tendencia) })),
  };
}

/** Qué parte del camino de `inicio` a `objetivo` llevas, de 0 a 100 (hacia abajo o hacia arriba); null si inicio y objetivo son lo mismo. */
export function avanceDePeso(inicio: number, objetivo: number, actual: number): { avance: number | null; faltan_kg: number } {
  const total = inicio - objetivo;
  const faltan = total > 0 ? actual - objetivo : objetivo - actual;
  return { avance: total === 0 ? null : Math.floor(Math.max(0, Math.min(100, ((inicio - actual) / total) * 100))), faltan_kg: r1(Math.max(0, faltan)) };
}

/** Cuándo se llegaría a la meta al ritmo de las últimas dos semanas, en línea recta; null si no va hacia ella, va muy lento (menos de 50 g por semana) o tardaría más de 3 años. */
export function fechaEstimadaDePeso(actual: number, objetivo: number, cambioSemanal: number | null, hoy: string): string | null {
  if (cambioSemanal === null || actual === objetivo) return null;
  const hacia = objetivo < actual ? -cambioSemanal : cambioSemanal;
  if (hacia < 0.05) return null;
  const semanas = Math.abs(actual - objetivo) / hacia;
  return semanas > 156 ? null : sumarDias(hoy, Math.round(semanas * 7));
}

// ───────────────────── entrenamientos ─────────────────────

export interface SerieDe {
  /** normal, calentamiento, fallo o descenso. Solo el calentamiento no cuenta. */
  tipo?: string | null;
  peso_kg?: number | null;
  repeticiones?: number | null;
  duracion_seg?: number | null;
}
export interface EjercicioDe {
  id: string;
  nombre: string;
  plantilla?: string | null;
  grupo?: string | null;
  series: SerieDe[];
  /** De un historial que guardó el ejercicio ya sumado: cuenta solo mientras el ejercicio no tenga series sueltas. */
  resumen?: { series?: number | null; volumen?: number | null; mejor_peso?: number | null; mejor_reps?: number | null } | null;
}
export interface EntrenoDe {
  id: string;
  fecha: string;
  tipo?: string | null;
  minutos?: number | null;
  esfuerzo?: number | null;
  ejercicios: EjercicioDe[];
}

const deTrabajo = (s: SerieDe): boolean => s.tipo !== "calentamiento";
const conCarga = (s: SerieDe): boolean => deTrabajo(s) && (num(s.peso_kg) ?? 0) > 0 && (num(s.repeticiones) ?? 0) > 0;

/** Las series que cuentan de un ejercicio: las sueltas, o la mejor de su resumen cuando el historial no trae más. */
const seriesDe = (x: EjercicioDe): SerieDe[] => (x.series.length || !x.resumen?.mejor_peso || !x.resumen.mejor_reps ? x.series : [{ tipo: "normal", peso_kg: x.resumen.mejor_peso, repeticiones: x.resumen.mejor_reps }]);
/** Series de trabajo de un ejercicio: sueltas o, sin ellas, las del resumen del historial. */
const nSeries = (x: EjercicioDe): number => (x.series.length ? x.series.filter(deTrabajo).length : (x.resumen?.series ?? 0));
const volumenDeEjercicio = (x: EjercicioDe): number => (x.series.length ? volumenDe(x.series) : (x.resumen?.volumen ?? 0));

/** 1RM estimado de Epley: peso × (1 + repeticiones / 30), solo con series de 12 repeticiones o menos y con peso. */
export const epley = (peso: number, reps: number): number | null => (peso > 0 && reps >= 1 && reps <= 12 ? r2(peso * (1 + reps / 30)) : null);

/** Kilos movidos: peso × repeticiones de las series de trabajo con peso. Las de peso corporal y el calentamiento no suman. */
export const volumenDe = (series: SerieDe[]): number => r1(series.filter(conCarga).reduce((t, s) => t + s.peso_kg! * s.repeticiones!, 0));

export interface SemanaDeEntreno {
  /** El lunes de esa semana. */
  semana: string;
  sesiones: number;
  /** Días distintos con algún entrenamiento. */
  dias: number;
  minutos: number;
  /** Series de trabajo (sin calentamiento). */
  series: number;
  volumen: number;
  /** Promedio del esfuerzo (1 a 10) de las sesiones que lo anotaron; null si ninguna. */
  esfuerzo: number | null;
}

/** Las últimas `n` semanas hasta la de `hoy`, de la más vieja a la actual, con las vacías en cero. */
export function semanasDeEntreno(entrenos: EntrenoDe[], hoy: string, n = 12): SemanaDeEntreno[] {
  const primera = sumarDias(lunesDe(hoy), -7 * (n - 1));
  return Array.from({ length: n }, (_, i) => {
    const semana = sumarDias(primera, 7 * i);
    const fin = sumarDias(semana, 6);
    const es = entrenos.filter((e) => e.fecha >= semana && e.fecha <= fin && e.fecha <= hoy);
    const ejercicios = es.flatMap((e) => e.ejercicios);
    const esfuerzos = es.map((e) => num(e.esfuerzo)).filter((x): x is number => x !== null);
    return { semana, sesiones: es.length, dias: new Set(es.map((e) => e.fecha)).size, minutos: es.reduce((t, e) => t + (num(e.minutos) ?? 0), 0), series: ejercicios.reduce((t, x) => t + nSeries(x), 0), volumen: r1(ejercicios.reduce((t, x) => t + volumenDeEjercicio(x), 0)), esfuerzo: esfuerzos.length ? r1(media(esfuerzos)) : null };
  });
}

export interface Racha {
  esta_semana: number;
  meta_por_semana: number;
  cumplidas_de_8: number;
  seguidas: number;
  estado: "cumplida" | "en_curso";
  faltan: number;
}

/**
 * Semanas con tantos días de fuerza como la meta. Cuentan las últimas 8 ya cerradas; la semana en curso solo suma si ya
 * cumple y nunca resta: una racha no se rompe a medias. Sin ningún día de fuerza hasta hoy, null.
 */
export function rachaDeFuerza(entrenos: EntrenoDe[], hoy: string, meta = 2): Racha | null {
  const dias = [...new Set(entrenos.filter((e) => e.tipo === "Fuerza" && e.fecha <= hoy).map((e) => e.fecha))];
  if (!dias.length) return null;
  const inicio = lunesDe(hoy);
  const enSemana = (i: number): number => dias.filter((d) => lunesDe(d) === sumarDias(inicio, -7 * i)).length;
  const esta = enSemana(0);
  const cerradas = Array.from({ length: 8 }, (_, i) => enSemana(i + 1) >= meta);
  const corte = cerradas.indexOf(false);
  return { esta_semana: esta, meta_por_semana: meta, cumplidas_de_8: cerradas.filter(Boolean).length, seguidas: (esta >= meta ? 1 : 0) + (corte === -1 ? 8 : corte), estado: esta >= meta ? "cumplida" : "en_curso", faltan: Math.max(0, meta - esta) };
}

export interface Record1 {
  ejercicio: string;
  mejor_peso: { kg: number; reps: number | null; fecha: string } | null;
  rm: { kg: number; fecha: string; estimado: true } | null;
  /** El día del último récord de cualquier clase. */
  ultimo: string;
  /** Algún récord de las últimas dos semanas. */
  nuevo: boolean;
}

/** Marcas por ejercicio con las series de trabajo; cada marca guarda el primer día en que se logró. Solo ejercicios con peso. */
export function recordsPersonales(entrenos: EntrenoDe[], hoy: string): Record1[] {
  const por = new Map<string, Record1>();
  for (const e of [...entrenos].filter((x) => x.fecha <= hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))) {
    for (const x of e.ejercicios) {
      const clave = x.plantilla || sinAcentos(x.nombre);
      for (const s of seriesDe(x).filter(conCarga)) {
        const r = por.get(clave) ?? { ejercicio: x.nombre, mejor_peso: null, rm: null, ultimo: e.fecha, nuevo: false };
        por.set(clave, r);
        if (!r.mejor_peso || s.peso_kg! > r.mejor_peso.kg) {
          r.mejor_peso = { kg: s.peso_kg!, reps: s.repeticiones!, fecha: e.fecha };
          r.ultimo = e.fecha;
        }
        const rm = epley(s.peso_kg!, s.repeticiones!);
        if (rm !== null && (!r.rm || rm > r.rm.kg)) {
          r.rm = { kg: rm, fecha: e.fecha, estimado: true };
          r.ultimo = e.fecha;
        }
      }
    }
  }
  const corte = sumarDias(hoy, -14);
  return [...por.values()].map((r) => ({ ...r, nuevo: r.ultimo >= corte })).sort((a, b) => (a.ultimo < b.ultimo ? 1 : a.ultimo > b.ultimo ? -1 : a.ejercicio.localeCompare(b.ejercicio)));
}

export interface Progreso {
  ejercicio: string;
  /** Lo que se mide: kilos si hubo series con peso; si no, repeticiones; si no, duración en segundos. */
  medida: "peso" | "repeticiones" | "duracion";
  sesiones: number;
  /** Lo mejor de cada día, del más viejo al más nuevo (hasta 60 días). */
  puntos: Punto[];
  /** El 1RM estimado de cada día en que se puede estimar; solo con peso. */
  rm: Punto[];
  /** La mejor marca y el primer día en que se logró. */
  record: { valor: number; reps: number | null; fecha: string } | null;
  /** Las últimas 5 sesiones, la más nueva primero, con sus series de trabajo. */
  ultimas: { fecha: string; series: { peso_kg: number | null; repeticiones: number | null; duracion_seg: number | null }[] }[];
}

/** El avance de un ejercicio por nombre (sin acentos ni mayúsculas): su mejor marca por día, el récord y las últimas sesiones. null si nunca se hizo. */
export function progresoDeEjercicio(entrenos: EntrenoDe[], nombre: string, hoy: string): Progreso | null {
  const clave = normalizeConcept(nombre);
  const dias = new Map<string, SerieDe[]>();
  let escrito = "";
  for (const e of [...entrenos].filter((x) => x.fecha <= hoy).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))) {
    for (const x of e.ejercicios.filter((y) => normalizeConcept(y.nombre) === clave)) {
      const series = seriesDe(x).filter(deTrabajo);
      if (!series.length) continue;
      escrito = x.nombre;
      dias.set(e.fecha, [...(dias.get(e.fecha) ?? []), ...series]);
    }
  }
  if (!dias.size) return null;
  const todas = [...dias.values()].flat();
  const medida = todas.some(conCarga) ? "peso" : todas.some((s) => (num(s.repeticiones) ?? 0) > 0) ? "repeticiones" : "duracion";
  const valorDe = (s: SerieDe): number => (medida === "peso" ? (conCarga(s) ? s.peso_kg! : 0) : medida === "repeticiones" ? (num(s.repeticiones) ?? 0) : (num(s.duracion_seg) ?? 0));
  const mejores = [...dias].map(([fecha, series]) => ({ fecha, series, valor: Math.max(...series.map(valorDe)) })).filter((d) => d.valor > 0);
  if (!mejores.length) return null;
  let record: Progreso["record"] = null;
  for (const d of mejores) {
    if (record && d.valor <= record.valor) continue;
    const s = d.series.find((y) => valorDe(y) === d.valor)!;
    record = { valor: d.valor, reps: num(s.repeticiones), fecha: d.fecha };
  }
  const rm = mejores.flatMap((d) => {
    const v = Math.max(0, ...d.series.filter(conCarga).map((s) => epley(s.peso_kg!, s.repeticiones!) ?? 0));
    return medida === "peso" && v > 0 ? [{ fecha: d.fecha, valor: v }] : [];
  });
  return {
    ejercicio: escrito,
    medida,
    sesiones: mejores.length,
    puntos: mejores.slice(-60).map((d) => ({ fecha: d.fecha, valor: d.valor })),
    rm: rm.slice(-60),
    record,
    ultimas: mejores.slice(-5).reverse().map((d) => ({ fecha: d.fecha, series: d.series.map((s) => ({ peso_kg: num(s.peso_kg), repeticiones: num(s.repeticiones), duracion_seg: num(s.duracion_seg) })) })),
  };
}

// El músculo no viene en los datos: se deduce del nombre del ejercicio (en español o inglés) salvo que se haya escrito.
const GRUPOS: [string, RegExp][] = [
  ["Piernas", /pierna|sentadilla|squat|prensa|leg |zancada|lunge|femoral|cuadriceps|gluteo|glute|hip thrust|calf|pantorrilla|gemelo|romanian|rumano|hack|abductor|aductor/i],
  ["Pecho", /pecho|banca|bench|chest|pec |pec deck|fly|apertura|cruce|push.?up|flexion/i],
  ["Espalda", /espalda|remo|row|jalon|lat |pulldown|pull.?up|dominada|chin.?up|deadlift|peso muerto|face pull|shrug|encog|hiperextensi|back ext/i],
  ["Brazos", /biceps|triceps|curl|pushdown|fondos|dip|martillo|hammer|skull|frances/i],
  ["Hombros", /hombro|shoulder|militar|overhead|lateral|elevaci|raise|deltoid|arnold/i],
  ["Core", /abdom|crunch|plancha|plank|core|\babs\b|sit.?up|oblic|ab wheel|elevacion de piernas/i],
];
export const grupoDe = (nombre: string): string => GRUPOS.find(([, re]) => re.test(`${sinAcentos(nombre)} `))?.[0] ?? "Otros";

/** Series de trabajo por grupo muscular en los últimos `dias` días (incluido hoy), de más a menos. */
export function seriesPorGrupo(entrenos: EntrenoDe[], hoy: string, dias = 7): { grupo: string; series: number }[] {
  const desde = sumarDias(hoy, -(dias - 1));
  const por = new Map<string, number>();
  for (const e of entrenos) {
    if (e.fecha < desde || e.fecha > hoy) continue;
    for (const x of e.ejercicios) {
      const n = nSeries(x);
      if (n) por.set(x.grupo || grupoDe(x.nombre), (por.get(x.grupo || grupoDe(x.nombre)) ?? 0) + n);
    }
  }
  return [...por].map(([grupo, series]) => ({ grupo, series })).sort((a, b) => b.series - a.series || a.grupo.localeCompare(b.grupo));
}

/** Un valor por día con actividad: los minutos entrenados (1 cuando la sesión no los anotó, para que el día se vea). */
export function diasDeActividad(entrenos: EntrenoDe[], desde: string, hasta: string): Punto[] {
  const por = new Map<string, number>();
  for (const e of entrenos) if (e.fecha >= desde && e.fecha <= hasta) por.set(e.fecha, (por.get(e.fecha) ?? 0) + Math.max(num(e.minutos) ?? 0, 1));
  return [...por].map(([fecha, valor]) => ({ fecha, valor })).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}

/** Pasos desde los que un día cuenta como activo aunque no haya entreno. */
export const PASOS_DIA_ACTIVO = 7000;

/** Fechas activas entre desde y hasta: con entreno registrado o con pasos de sobra. */
export function fechasActivas(entrenos: EntrenoDe[], metricas: Metrica[], desde: string, hasta: string): string[] {
  const f = new Set(diasDeActividad(entrenos, desde, hasta).map((p) => p.fecha));
  for (const m of metricas) if (m.fecha >= desde && m.fecha <= hasta && (num(m.pasos) ?? 0) >= PASOS_DIA_ACTIVO) f.add(m.fecha);
  return [...f].sort();
}

/** Minutos por tipo de actividad en los últimos `dias` días, de más a menos; las sesiones sin minutos cuentan como sesión con 0. */
export function minutosPorTipo(entrenos: EntrenoDe[], hoy: string, dias = 28): { tipo: string; minutos: number; sesiones: number }[] {
  const desde = sumarDias(hoy, -(dias - 1));
  const por = new Map<string, { minutos: number; sesiones: number }>();
  for (const e of entrenos) {
    if (e.fecha < desde || e.fecha > hoy) continue;
    const t = por.get(e.tipo ?? "Otro") ?? { minutos: 0, sesiones: 0 };
    t.minutos += num(e.minutos) ?? 0;
    t.sesiones++;
    por.set(e.tipo ?? "Otro", t);
  }
  return [...por].map(([tipo, v]) => ({ tipo, ...v })).sort((a, b) => b.minutos - a.minutos || b.sesiones - a.sesiones || a.tipo.localeCompare(b.tipo));
}

// ───────────────────────── hábitos ─────────────────────────

export interface Habito {
  clave: string;
  etiqueta: string;
  hechos_7: number;
  hechos_28: number;
  /** Días con algún renglón entre los últimos 7: lo que no se marcó no cuenta como hecho. */
  dias_registrados_7: number;
  /** Días seguidos; con meta semanal, semanas seguidas. */
  racha: number;
  marcado_hoy: boolean | null;
  /** Racha de 3 días (2 semanas con meta semanal) o más que hoy aún no se continúa. */
  en_riesgo: boolean;
  /** Veces por semana que se quiere cumplir; null si es de todos los días. */
  meta_semanal: number | null;
  /** Días marcados de lunes a hoy. */
  hechos_semana: number;
  /** Si hoy hay que marcarlo: sin meta, mientras no esté marcado; con meta, solo si ya no sobra ningún día para cumplirla. */
  toca_hoy: boolean;
}

/** La meta semanal vive en la etiqueta del campo («Leer (3 por semana)»): así no hace falta migrar las áreas ni tocar el núcleo. */
export const POR_SEMANA = /^(.*?)\s*\(([1-6]) por semana\)\s*$/;
export function separarMeta(etiqueta: string): { etiqueta: string; meta_semanal: number | null } {
  const m = POR_SEMANA.exec(etiqueta);
  return m && m[1] ? { etiqueta: m[1], meta_semanal: Number(m[2]) } : { etiqueta, meta_semanal: null };
}

/**
 * Cumplimiento de cada hábito (un campo de casilla del renglón del día). Un día sin renglón o sin marcar no cuenta como hecho.
 * La racha son los días seguidos hasta hoy; si hoy aún no se marca, cuenta hasta ayer sin romperse.
 * Con meta semanal la racha son semanas (lunes a domingo) con la meta cumplida: la semana en curso suma si ya cumple y no
 * rompe nada mientras todavía se pueda cumplir; si ya no alcanzan los días que quedan, la racha vuelve a cero.
 */
export function cumplimientoDeHabitos(filas: { dia: string; [clave: string]: unknown }[], habitos: { clave: string; etiqueta: string; meta_semanal?: number | null }[], hoy: string): Habito[] {
  const por = new Map(filas.map((f) => [f.dia, f]));
  const inicio = lunesDe(hoy);
  const quedan = 7 - diasEntre(inicio, hoy); // contando hoy
  return habitos.map(({ clave, etiqueta, meta_semanal }) => {
    const hecho = (d: string): boolean => por.get(d)?.[clave] === true;
    const cuenta = (n: number): number => Array.from({ length: n }, (_, i) => sumarDias(hoy, -i)).filter(hecho).length;
    const enSemana = (i: number): number => Array.from({ length: 7 }, (_, k) => sumarDias(inicio, -7 * i + k)).filter((d) => d <= hoy && hecho(d)).length;
    const hoyFila = por.get(hoy)?.[clave];
    const marcado_hoy = typeof hoyFila === "boolean" ? hoyFila : null;
    const meta = meta_semanal ?? null;
    const hechos_semana = enSemana(0);
    let racha = 0;
    let toca_hoy = marcado_hoy !== true;
    let en_riesgo: boolean;
    if (meta) {
      const faltan = Math.max(0, meta - hechos_semana);
      const disponibles = hecho(hoy) ? quedan - 1 : quedan;
      let cerradas = 0;
      while (cerradas < 260 && enSemana(cerradas + 1) >= meta) cerradas++;
      racha = faltan > disponibles ? 0 : cerradas + (faltan === 0 ? 1 : 0);
      toca_hoy = !hecho(hoy) && faltan > 0 && faltan === disponibles;
      en_riesgo = toca_hoy && cerradas >= 2;
    } else {
      for (let d = hecho(hoy) ? hoy : sumarDias(hoy, -1); hecho(d); d = sumarDias(d, -1)) racha++;
      en_riesgo = racha >= 3 && marcado_hoy !== true;
    }
    return { clave, etiqueta, hechos_7: cuenta(7), hechos_28: cuenta(28), dias_registrados_7: Array.from({ length: 7 }, (_, i) => sumarDias(hoy, -i)).filter((d) => por.has(d)).length, racha, marcado_hoy, en_riesgo, meta_semanal: meta, hechos_semana, toca_hoy };
  });
}

// ─────────────────────── alimentación ───────────────────────

export interface Macros {
  calorias: number | null;
  proteina: number | null;
  carbohidratos: number | null;
  grasa: number | null;
}
export const NUTRIENTES = ["calorias", "proteina", "carbohidratos", "grasa"] as const;
export interface Comida extends Partial<Macros> {
  fecha: string;
  /** «Día» es el total del día que trae un servicio: manda sobre las comidas sueltas del mismo día. */
  momento?: string | null;
  parcial?: boolean | null;
}

const sumar = (filas: Partial<Macros>[]): Macros => {
  const total = (k: (typeof NUTRIENTES)[number]): number | null => {
    const v = filas.map((f) => num(f[k])).filter((x): x is number => x !== null);
    return v.length ? r1(v.reduce((a, b) => a + b, 0)) : null;
  };
  return { calorias: total("calorias"), proteina: total("proteina"), carbohidratos: total("carbohidratos"), grasa: total("grasa") };
};

/** Lo comido en un día: el total del día de un servicio si lo hay (con varios, el de más calorías); si no, la suma de las comidas. null sin ningún renglón. */
export function totalDelDia(comidas: Comida[], fecha: string): { macros: Macros; renglones: number; parcial: boolean } | null {
  const dia = comidas.filter((c) => c.fecha === fecha);
  if (!dia.length) return null;
  const totales = dia.filter((c) => c.momento === "Día").sort((a, b) => (num(b.calorias) ?? 0) - (num(a.calorias) ?? 0));
  const usadas = totales.length ? [totales[0]!] : dia;
  return { macros: sumar(usadas), renglones: usadas.length, parcial: usadas.some((c) => c.parcial === true) };
}

export interface MetaDe {
  tipo: string;
  valor: number | null;
  inicio?: number | null;
  desde?: string | null;
  hasta?: string | null;
}
/** La meta de un tipo que rige ese día: la de `desde` más reciente que no pase de él (sin `desde`, rige siempre y pierde ante una con fecha). */
export function metaVigente(metas: MetaDe[], tipo: string, dia: string): MetaDe | null {
  return metas.filter((m) => m.tipo === tipo && m.valor !== null && (!m.desde || m.desde <= dia)).sort((a, b) => (a.desde ?? "") < (b.desde ?? "") ? 1 : -1)[0] ?? null;
}

export interface Alimentacion {
  hoy: { fecha: string; consumido: Macros; objetivo: Macros; restante_calorias: number | null; parcial: boolean; renglones: number } | null;
  /** Promedio de los 7 días anteriores a hoy con datos y cerrados; null con menos de 3. */
  promedio_7: (Macros & { dias: number }) | null;
  /** Calorías por día de los últimos 14 días con datos, y el objetivo de cada uno (la referencia). */
  serie: Punto[];
  objetivo_serie: Punto[];
}

export function alimentacion(comidas: Comida[], metas: MetaDe[], hoy: string): Alimentacion {
  const objetivoDe = (dia: string): Macros => Object.fromEntries(NUTRIENTES.map((k) => [k, metaVigente(metas, k, dia)?.valor ?? null])) as unknown as Macros;
  const deHoy = totalDelDia(comidas, hoy);
  const objetivo = objetivoDe(hoy);
  const cerrados = Array.from({ length: 7 }, (_, i) => sumarDias(hoy, -(i + 1))).map((d) => totalDelDia(comidas, d)).filter((t): t is NonNullable<typeof t> => t !== null && !t.parcial);
  const prom = (k: (typeof NUTRIENTES)[number]): number | null => {
    const v = cerrados.map((t) => t.macros[k]).filter((x): x is number => x !== null);
    return v.length ? r1(media(v)) : null;
  };
  const serie: Punto[] = [];
  const objetivo_serie: Punto[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = sumarDias(hoy, -i);
    const t = totalDelDia(comidas, d);
    if (t?.macros.calorias == null) continue;
    serie.push({ fecha: d, valor: t.macros.calorias });
    const meta = objetivoDe(d).calorias;
    if (meta !== null) objetivo_serie.push({ fecha: d, valor: meta });
  }
  return {
    hoy: deHoy ? { fecha: hoy, consumido: deHoy.macros, objetivo, restante_calorias: objetivo.calorias !== null && deHoy.macros.calorias !== null ? r1(objetivo.calorias - deHoy.macros.calorias) : null, parcial: deHoy.parcial, renglones: deHoy.renglones } : null,
    promedio_7: cerrados.length >= 3 ? { calorias: prom("calorias"), proteina: prom("proteina"), carbohidratos: prom("carbohidratos"), grasa: prom("grasa"), dias: cerrados.length } : null,
    serie,
    objetivo_serie,
  };
}

// ───────────────────── medidas del reloj ─────────────────────

export interface Metrica {
  fecha: string;
  pasos?: number | null;
  sueno_min?: number | null;
  pulso_reposo?: number | null;
  hrv?: number | null;
  parcial?: boolean | null;
  confirmado?: boolean | null;
}

/** Un sueño de menos de 4 horas sin confirmar casi siempre es un reloj mal puesto: no entra en promedios. */
const dudoso = (m: Metrica): boolean => (num(m.sueno_min) ?? Infinity) < 240 && m.confirmado !== true;

/** Promedio de un campo en los 7 días anteriores a hoy (hoy está a medias), sin días parciales ni sueños dudosos; null con menos de 3 días. */
export function promedioDeMetrica(filas: Metrica[], campo: "pasos" | "sueno_min" | "pulso_reposo" | "hrv", hoy: string, dias = 7): { valor: number; dias: number } | null {
  const desde = sumarDias(hoy, -dias);
  const v = filas.filter((m) => m.fecha >= desde && m.fecha < hoy && m.parcial !== true && !(campo === "sueno_min" && dudoso(m))).map((m) => num(m[campo])).filter((x): x is number => x !== null);
  return v.length >= 3 ? { valor: r1(media(v)), dias: v.length } : null;
}

/** La serie de un campo por día de los últimos `dias` días, con las mismas exclusiones. */
export function serieDeMetrica(filas: Metrica[], campo: "pasos" | "sueno_min" | "pulso_reposo" | "hrv", hoy: string, dias = 28): Punto[] {
  const desde = sumarDias(hoy, -(dias - 1));
  return filas
    .filter((m) => m.fecha >= desde && m.fecha <= hoy && m.parcial !== true && !(campo === "sueno_min" && dudoso(m)) && num(m[campo]) !== null)
    .map((m) => ({ fecha: m.fecha, valor: m[campo] as number }))
    .sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
}
