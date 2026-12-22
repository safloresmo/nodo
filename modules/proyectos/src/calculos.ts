// Los cálculos de Proyectos: avance real, qué está atrasado, qué bloquea a qué, la carga de la semana y qué proyecto se
// durmió. Puros: no tocan base, red ni reloj (la fecha de hoy llega como argumento).

// ---------- fechas ----------

const dia = (f: string) => Date.parse(`${f}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const sumarDias = (fecha: string, n: number): string => iso(dia(fecha) + n * 86_400_000);
/** Días de `a` menos días de `b`: positivo si `a` es posterior. */
export const diasEntre = (a: string, b: string): number => Math.round((dia(a) - dia(b)) / 86_400_000);
export const lunesDe = (fecha: string): string => sumarDias(fecha, -((new Date(dia(fecha)).getUTCDay() + 6) % 7));
export const domingoDe = (fecha: string): string => sumarDias(lunesDe(fecha), 6);

const ultimoDelMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/** Suma meses a una fecha fijando el día: si el mes es corto cae en su último día. */
function sumarMesesEnDia(fecha: string, meses: number, dia: number): string {
  const total = Number(fecha.slice(0, 4)) * 12 + (Number(fecha.slice(5, 7)) - 1) + meses;
  const a = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(Math.min(dia, ultimoDelMes(a, m))).padStart(2, "0")}`;
}

const PERIODOS: Record<string, { dias: number } | { meses: number }> = { "Cada semana": { dias: 7 }, "Cada dos semanas": { dias: 14 }, "Cada mes": { meses: 1 }, "Cada año": { meses: 12 } };

/**
 * La fecha que sigue a `vence` en una tarea que se repite: la primera de su serie posterior a `despuesDe` (una atrasada tres
 * semanas salta a la que sigue, no crea tres). `dia` es el día del mes de la serie: vale solo si `vence` es justo ese día (o el
 * último de un mes corto); si alguien movió la fecha a mano, manda la fecha. Devuelve también el día que debe guardar la siguiente.
 */
export function siguienteRepeticion(vence: string, repite: string, despuesDe: string, dia: number | null = null): { vence: string; dia: number } | null {
  const p = PERIODOS[repite];
  if (!p) return null;
  const propio = Number(vence.slice(8, 10));
  const ancla = dia !== null && propio === Math.min(dia, ultimoDelMes(Number(vence.slice(0, 4)), Number(vence.slice(5, 7)))) ? dia : propio;
  let k = 0;
  let f: string;
  do f = "dias" in p ? sumarDias(vence, p.dias * ++k) : sumarMesesEnDia(vence, p.meses * ++k, ancla);
  while (f <= despuesDe);
  return { vence: f, dia: "dias" in p ? Number(f.slice(8, 10)) : ancla };
}

// ---------- lo que leen los cálculos ----------

export interface Proyecto {
  id: string;
  nombre: string;
  etapa: string;
  /** El avance que la persona dice (0 a 100); el real se calcula de tareas e hitos. */
  avance: number | null;
  inicio: string | null;
  objetivo: string | null;
  etapa_desde: string | null;
  siguiente: string | null;
  descripcion: string | null;
  enlace: string | null;
  portada: string | null;
  favorito: boolean;
  /** AAAA-MM-DD en que se creó el registro. */
  creado: string;
}
export interface Tarea {
  id: string;
  tarea: string;
  proyecto: string | null;
  hecha: boolean;
  hecha_el: string | null;
  vence: string | null;
  prioridad: string | null;
  estado: string | null;
  depende_de: string | null;
  horas: number | null;
  repite: string | null;
  repite_dia: number | null;
}
export interface Hito {
  id: string;
  hito: string;
  proyecto: string | null;
  fecha: string;
  cumplido: boolean;
  cumplido_el: string | null;
}
export interface Anotacion {
  id: string;
  fecha: string;
  proyecto: string | null;
  horas: number | null;
}

/** Etapas en que un proyecto no se considera dormido: ya salió, o se pausó a propósito. */
export const ETAPAS_QUIETAS = ["Lanzado", "En pausa"];
const RANGO: Record<string, number> = { Alta: 0, Media: 1, Baja: 2 };
const rango = (p: string | null) => (p && p in RANGO ? RANGO[p]! : 3);
const porNombre = (a: string, b: string) => a.localeCompare(b, "es");

// ---------- avance real ----------

export interface Avance {
  tareas: { hechas: number; total: number } | null;
  hitos: { cumplidos: number; total: number } | null;
  /** Porcentaje de tareas hechas; null si el proyecto no tiene tareas. */
  por_tareas: number | null;
  por_hitos: number | null;
  /** El promedio de los dos que existan; null sin tareas ni hitos. */
  real: number | null;
  /** Lo que dice la persona menos lo real: positivo, se declara más de lo que hay. Null si falta alguno. */
  desfase: number | null;
}

export function avanceReal(tareas: Pick<Tarea, "hecha">[], hitos: Pick<Hito, "cumplido">[], declarado: number | null = null): Avance {
  const t = tareas.length ? { hechas: tareas.filter((x) => x.hecha).length, total: tareas.length } : null;
  const h = hitos.length ? { cumplidos: hitos.filter((x) => x.cumplido).length, total: hitos.length } : null;
  const razones = [t && t.hechas / t.total, h && h.cumplidos / h.total].filter((x): x is number => x !== null);
  const real = razones.length ? Math.round((razones.reduce((a, x) => a + x, 0) / razones.length) * 100) : null;
  return {
    tareas: t,
    hitos: h,
    por_tareas: t ? Math.round((t.hechas / t.total) * 100) : null,
    por_hitos: h ? Math.round((h.cumplidos / h.total) * 100) : null,
    real,
    desfase: real !== null && declarado !== null ? declarado - real : null,
  };
}

// ---------- tareas: bloqueos y atrasos ----------

/** La tarea abierta que la detiene, si la hay. Una dependencia ya hecha, o archivada (no está en el mapa), no detiene. */
export function bloqueadaPor(t: Tarea, porId: ReadonlyMap<string, Tarea>): Tarea | null {
  if (t.hecha || !t.depende_de) return null;
  const d = porId.get(t.depende_de);
  return d && !d.hecha ? d : null;
}

/** Los días que una tarea abierta (o un hito sin cumplir) se pasó de su fecha; null si no se pasó o no tiene fecha. */
export function diasDeAtraso(fecha: string | null, hecha: boolean, hoy: string): number | null {
  if (hecha || !fecha) return null;
  const d = diasEntre(hoy, fecha);
  return d > 0 ? d : null;
}

export interface Bloqueo {
  tarea: Tarea;
  /** Las que dependen directamente de ella y siguen abiertas. */
  directas: Tarea[];
  /** Cuántas abiertas se detienen por ella, directa o indirectamente. */
  arrastra: number;
}

/** Qué tarea abierta detiene a otras, la que más arrastra primero. */
export function bloqueos(tareas: Tarea[]): Bloqueo[] {
  const abiertas = tareas.filter((t) => !t.hecha);
  const hijas = new Map<string, Tarea[]>();
  for (const t of abiertas) if (t.depende_de) hijas.set(t.depende_de, [...(hijas.get(t.depende_de) ?? []), t]);
  const salida: Bloqueo[] = [];
  for (const b of abiertas) {
    const directas = hijas.get(b.id);
    if (!directas?.length) continue;
    // recorrido con memoria: un ciclo (que la base no deja) no lo vuelve infinito
    const vistas = new Set<string>([b.id]);
    const pila = [...directas];
    while (pila.length) {
      const t = pila.pop()!;
      if (vistas.has(t.id)) continue;
      vistas.add(t.id);
      pila.push(...(hijas.get(t.id) ?? []));
    }
    salida.push({ tarea: b, directas, arrastra: vistas.size - 1 });
  }
  return salida.sort((a, b) => b.arrastra - a.arrastra || rango(a.tarea.prioridad) - rango(b.tarea.prioridad) || (a.tarea.vence ?? "9999").localeCompare(b.tarea.vence ?? "9999") || porNombre(a.tarea.tarea, b.tarea.tarea));
}

/** Lo que sigue: las tareas abiertas que nada detiene, primero las que ya se pasaron, luego por fecha y prioridad. */
export function proximas(tareas: Tarea[]): Tarea[] {
  const porId = new Map(tareas.map((t) => [t.id, t]));
  return tareas
    .filter((t) => !t.hecha && !bloqueadaPor(t, porId))
    .sort((a, b) => (a.vence ?? "9999-12-31").localeCompare(b.vence ?? "9999-12-31") || rango(a.prioridad) - rango(b.prioridad) || (a.estado === "En curso" ? -1 : 0) - (b.estado === "En curso" ? -1 : 0) || porNombre(a.tarea, b.tarea));
}

// ---------- la semana ----------

export interface Carga {
  desde: string;
  hasta: string;
  /** Tareas abiertas que vencen de lunes a domingo. */
  tareas: number;
  /** Suma de las horas estimadas de esas tareas. */
  horas: number;
  /** Cuántas de esas tareas no traen horas estimadas (no suman). */
  sin_estimar: number;
  /** Abiertas que vencieron antes del lunes: lo que arrastras a esta semana. */
  atrasadas_antes: number;
  por_dia: { fecha: string; tareas: number; horas: number }[];
  /** Horas de bitácora de lo que va de la semana (hasta hoy). */
  horas_anotadas: number;
}

export function cargaDeLaSemana(tareas: Tarea[], bitacora: Anotacion[], hoy: string): Carga {
  const desde = lunesDe(hoy);
  const hasta = domingoDe(hoy);
  const abiertas = tareas.filter((t) => !t.hecha && t.vence);
  const por_dia = Array.from({ length: 7 }, (_, i) => {
    const fecha = sumarDias(desde, i);
    const delDia = abiertas.filter((t) => t.vence === fecha);
    return { fecha, tareas: delDia.length, horas: delDia.reduce((a, t) => a + (t.horas ?? 0), 0) };
  });
  const enSemana = abiertas.filter((t) => t.vence! >= desde && t.vence! <= hasta);
  return {
    desde,
    hasta,
    tareas: enSemana.length,
    horas: enSemana.reduce((a, t) => a + (t.horas ?? 0), 0),
    sin_estimar: enSemana.filter((t) => t.horas === null).length,
    atrasadas_antes: abiertas.filter((t) => t.vence! < desde).length,
    por_dia,
    horas_anotadas: bitacora.filter((a) => a.fecha >= desde && a.fecha <= hoy).reduce((s, a) => s + (a.horas ?? 0), 0),
  };
}

// ---------- proyectos dormidos ----------

/** El último día en que pasó algo en el proyecto: una anotación, una tarea hecha, un hito cumplido, el inicio o, a falta de todo, el alta. */
export function ultimaActividad(p: Proyecto, tareas: Tarea[], hitos: Hito[], bitacora: Anotacion[], hoy: string): string {
  const fechas = [p.creado, p.inicio, p.etapa_desde, ...bitacora.filter((a) => a.proyecto === p.id).map((a) => a.fecha), ...tareas.filter((t) => t.proyecto === p.id && t.hecha).map((t) => t.hecha_el), ...hitos.filter((h) => h.proyecto === p.id && h.cumplido).map((h) => h.cumplido_el)];
  // una fecha futura (un inicio planeado) no es actividad
  return fechas.filter((f): f is string => !!f && f <= hoy).sort().at(-1) ?? p.creado;
}

/** Lo último que de verdad se hizo en el proyecto; el alta no cuenta (un proyecto importado trae la fecha de la importación). Null si no hay nada. */
export function actividadReal(p: Proyecto, tareas: Tarea[], hitos: Hito[], bitacora: Anotacion[], hoy: string): string | null {
  const fechas = [p.inicio, p.etapa_desde, ...bitacora.filter((a) => a.proyecto === p.id).map((a) => a.fecha), ...tareas.filter((t) => t.proyecto === p.id && t.hecha).map((t) => t.hecha_el), ...hitos.filter((h) => h.proyecto === p.id && h.cumplido).map((h) => h.cumplido_el)];
  return fechas.filter((f): f is string => !!f && f <= hoy).sort().at(-1) ?? null;
}

export interface FilaDeProyecto {
  proyecto: Proyecto;
  avance: Avance;
  abiertas: number;
  atrasadas: number;
  bloqueadas: number;
  proximo_hito: Hito | null;
  ultima_actividad: string;
  /** Sin contar el alta: null si nunca se anotó nada. */
  actividad_real: string | null;
  dias_sin_actividad: number;
  dormido: boolean;
}

/** Cada proyecto con sus cifras. Dormido: sin actividad hace `dormido` días o más, y no lanzado ni en pausa. */
export function filasDeProyectos(proyectos: Proyecto[], tareas: Tarea[], hitos: Hito[], bitacora: Anotacion[], hoy: string, dormido = 14): FilaDeProyecto[] {
  const porId = new Map(tareas.map((t) => [t.id, t]));
  return proyectos.map((p) => {
    const suyas = tareas.filter((t) => t.proyecto === p.id);
    const susHitos = hitos.filter((h) => h.proyecto === p.id);
    const ultima = ultimaActividad(p, tareas, hitos, bitacora, hoy);
    const dias = diasEntre(hoy, ultima);
    return {
      proyecto: p,
      avance: avanceReal(suyas, susHitos, p.avance),
      abiertas: suyas.filter((t) => !t.hecha).length,
      atrasadas: suyas.filter((t) => diasDeAtraso(t.vence, t.hecha, hoy) !== null).length,
      bloqueadas: suyas.filter((t) => bloqueadaPor(t, porId)).length,
      proximo_hito: susHitos.filter((h) => !h.cumplido).sort((a, b) => a.fecha.localeCompare(b.fecha))[0] ?? null,
      ultima_actividad: ultima,
      actividad_real: actividadReal(p, tareas, hitos, bitacora, hoy),
      dias_sin_actividad: dias,
      dormido: !ETAPAS_QUIETAS.includes(p.etapa) && dias >= dormido,
    };
  });
}

/** Cuánto lleva el proyecto en su etapa; null si no se sabe desde cuándo. */
export const diasEnEtapa = (p: Pick<Proyecto, "etapa_desde">, hoy: string): number | null => (p.etapa_desde && p.etapa_desde <= hoy ? diasEntre(hoy, p.etapa_desde) : null);
