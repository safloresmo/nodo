import type { Summaries, SummarySource } from "@nodo/blocks";
import {
  type Anotacion,
  type Carga,
  type FilaDeProyecto,
  ETAPAS_QUIETAS,
  bloqueos,
  cargaDeLaSemana,
  diasDeAtraso,
  diasEnEtapa,
  filasDeProyectos,
  proximas,
} from "./calculos.ts";
import { ETAPAS } from "./esquema.ts";
import { type Datos, nombreDeProyecto } from "./leer.ts";

// Lo que la página muestra, ya calculado: es el mismo resumen para los bloques del tablero y para los agentes.

export const DORMIDO_DIAS = 14;

export interface Resumen {
  hoy: string;
  /** Un renglón por proyecto vivo: los que se mueven primero, los lanzados o en pausa al final. */
  proyectos: {
    proyecto: string;
    version: number;
    nombre: string;
    etapa: string;
    dias_en_etapa: number | null;
    avance_declarado: number | null;
    avance_real: number | null;
    avance_por_tareas: number | null;
    avance_por_hitos: number | null;
    desfase: number | null;
    tareas_abiertas: number;
    atrasadas: number;
    bloqueadas: number;
    proximo_hito: { hito: string; fecha: string } | null;
    siguiente: string | null;
    descripcion: string | null;
    enlace: string | null;
    /** Si tiene portada: la imagen la sirve Nodo por /api/imagen/<proyecto>/portada. */
    con_portada: boolean;
    favorito: boolean;
    ultima_actividad: string;
    /** Sin contar el alta; null si nunca se anotó nada. */
    actividad_real: string | null;
    dias_sin_actividad: number;
    dormido: boolean;
  }[];
  por_etapa: Record<string, number>;
  /** Lo que ya se pasó de su fecha, lo más atrasado primero. */
  atrasado: { tareas: { tarea: string; version: number; que: string; proyecto: string; vence: string; dias: number }[]; hitos: { hito: string; version: number; que: string; proyecto: string; fecha: string; dias: number }[] };
  /** Lo que detiene a otras tareas. */
  bloqueos: { tarea: string; que: string; proyecto: string; bloquea: string[]; arrastra: number }[];
  /** Lo que sigue: abiertas que nada detiene. */
  proximas: { tarea: string; version: number; que: string; proyecto: string; vence: string | null; prioridad: string | null }[];
  semana: Carga;
  dormidos: { proyecto: string; nombre: string; ultima_actividad: string; dias: number }[];
  pausados: number;
  /** Proyectos en Diseño, Construcción o Pruebas: los que avanzan. */
  activos: number;
  /** Proyectos que aún están en Idea: no arrancados, no cuentan como activos. */
  en_idea: number;
  ideas: { total: number; con_mucho_interes: number };
  tareas_abiertas: number;
  /** Cuánto hay anotado además de los proyectos: con 0 en todo, los tableros no tienen nada que contar. */
  registros: { tareas: number; hitos: number; bitacora: number };
}

const ORDEN_ETAPA = new Map<string, number>(ETAPAS.map((e, i) => [e, i]));
const ETAPAS_DE_TRABAJO: string[] = ETAPAS.filter((e) => e !== "Idea" && !ETAPAS_QUIETAS.includes(e));

function filaResumen(f: FilaDeProyecto, hoy: string, version: number): Resumen["proyectos"][number] {
  const p = f.proyecto;
  return {
    proyecto: p.id,
    version,
    nombre: p.nombre,
    etapa: p.etapa,
    dias_en_etapa: diasEnEtapa(p, hoy),
    avance_declarado: p.avance,
    avance_real: f.avance.real,
    avance_por_tareas: f.avance.por_tareas,
    avance_por_hitos: f.avance.por_hitos,
    desfase: f.avance.desfase,
    tareas_abiertas: f.abiertas,
    atrasadas: f.atrasadas,
    bloqueadas: f.bloqueadas,
    proximo_hito: f.proximo_hito ? { hito: f.proximo_hito.hito, fecha: f.proximo_hito.fecha } : null,
    siguiente: p.siguiente,
    descripcion: p.descripcion,
    enlace: p.enlace,
    con_portada: p.portada !== null,
    favorito: p.favorito,
    ultima_actividad: f.ultima_actividad,
    actividad_real: f.actividad_real,
    dias_sin_actividad: f.dias_sin_actividad,
    dormido: f.dormido,
  };
}

export function calcularResumen(datos: Datos, hoy: string, dormido = DORMIDO_DIAS): Resumen {
  const proyectos = datos.proyectos.map((p) => p.d);
  const tareas = datos.tareas.map((t) => t.d);
  const hitos = datos.hitos.map((h) => h.d);
  const bitacora: Anotacion[] = datos.bitacora.map((b) => b.d);
  const versiones = new Map([...datos.proyectos, ...datos.tareas, ...datos.hitos].map((r): [string, number] => [r.id, r.version]));
  const nombre = (id: string | null) => nombreDeProyecto(datos, id);
  const filas = filasDeProyectos(proyectos, tareas, hitos, bitacora, hoy, dormido);
  const quietos = (f: FilaDeProyecto) => (ETAPAS_QUIETAS.includes(f.proyecto.etapa) ? 1 : 0);
  filas.sort((a, b) => quietos(a) - quietos(b) || (ORDEN_ETAPA.get(a.proyecto.etapa) ?? 9) - (ORDEN_ETAPA.get(b.proyecto.etapa) ?? 9) || a.proyecto.nombre.localeCompare(b.proyecto.nombre, "es"));

  const atrasadas = tareas
    .flatMap((t) => {
      const dias = diasDeAtraso(t.vence, t.hecha, hoy);
      return dias === null ? [] : [{ t, dias }];
    })
    .sort((a, b) => b.dias - a.dias || a.t.tarea.localeCompare(b.t.tarea, "es"));
  const hitosAtrasados = hitos
    .flatMap((h) => {
      const dias = diasDeAtraso(h.fecha, h.cumplido, hoy);
      return dias === null ? [] : [{ h, dias }];
    })
    .sort((a, b) => b.dias - a.dias || a.h.hito.localeCompare(b.h.hito, "es"));

  const por_etapa: Record<string, number> = Object.fromEntries(ETAPAS.map((e) => [e, 0]));
  for (const p of proyectos) por_etapa[p.etapa] = (por_etapa[p.etapa] ?? 0) + 1;

  return {
    hoy,
    proyectos: filas.map((f) => filaResumen(f, hoy, versiones.get(f.proyecto.id) ?? 1)),
    por_etapa,
    atrasado: {
      tareas: atrasadas.map(({ t, dias }) => ({ tarea: t.id, version: versiones.get(t.id) ?? 1, que: t.tarea, proyecto: nombre(t.proyecto), vence: t.vence!, dias })),
      hitos: hitosAtrasados.map(({ h, dias }) => ({ hito: h.id, version: versiones.get(h.id) ?? 1, que: h.hito, proyecto: nombre(h.proyecto), fecha: h.fecha, dias })),
    },
    bloqueos: bloqueos(tareas).map((b) => ({ tarea: b.tarea.id, que: b.tarea.tarea, proyecto: nombre(b.tarea.proyecto), bloquea: b.directas.map((t) => t.tarea), arrastra: b.arrastra })),
    proximas: proximas(tareas).map((t) => ({ tarea: t.id, version: versiones.get(t.id) ?? 1, que: t.tarea, proyecto: nombre(t.proyecto), vence: t.vence, prioridad: t.prioridad })),
    semana: cargaDeLaSemana(tareas, bitacora, hoy),
    dormidos: filas.filter((f) => f.dormido).sort((a, b) => b.dias_sin_actividad - a.dias_sin_actividad).map((f) => ({ proyecto: f.proyecto.id, nombre: f.proyecto.nombre, ultima_actividad: f.ultima_actividad, dias: f.dias_sin_actividad })),
    pausados: proyectos.filter((p) => p.etapa === "En pausa").length,
    activos: proyectos.filter((p) => ETAPAS_DE_TRABAJO.includes(p.etapa)).length,
    en_idea: proyectos.filter((p) => p.etapa === "Idea").length,
    ideas: { total: datos.ideas.length, con_mucho_interes: datos.ideas.filter((i) => i.d.interes === "Mucho").length },
    tareas_abiertas: tareas.filter((t) => !t.hecha).length,
    registros: { tareas: tareas.length, hitos: hitos.length, bitacora: bitacora.length },
  };
}

// ---------- lo que leen los bloques con «resumen» ----------

const columna = (campo: string, etiqueta: string, tipo: "texto" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
type Fila = { registro: string; version: number; valores: Record<string, unknown> };
const tabla = (columnas: ReturnType<typeof columna>[], filas: Fila[]): SummarySource => ({ tabla: { columnas, filas } });
const cifra = (valor: number | null): SummarySource => ({ cifra: { valor, formato: "numero" } });
const DIAS_CORTOS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];

/** Las cifras y tablas de los tableros, calculadas con las mismas reglas que el resumen. */
export function paraBloques(r: Resumen, datos: Datos): Summaries {
  const bloqueadas = r.proyectos.reduce((a, p) => a + p.bloqueadas, 0);
  const fuentes: Record<string, () => SummarySource> = {
    abiertas_n: () => cifra(r.tareas_abiertas),
    atrasadas_n: () => cifra(r.atrasado.tareas.length + r.atrasado.hitos.length),
    bloqueadas_n: () => cifra(bloqueadas),
    dormidos_n: () => cifra(r.dormidos.length),
    carga_horas: () => cifra(r.semana.horas),
    avance: () =>
      tabla(
        [columna("nombre", "Proyecto", "texto"), columna("real", "Avance real", "numero"), columna("meta", "Meta", "numero")],
        // sin tareas ni hitos no hay avance que contar: el proyecto no entra (la barra diría 0 % de nada)
        r.proyectos.filter((p) => p.avance_real !== null && !ETAPAS_QUIETAS.includes(p.etapa)).map((p) => ({ registro: p.proyecto, version: p.version, valores: { nombre: p.nombre, real: p.avance_real, meta: 100 } })),
      ),
    atrasadas: () =>
      tabla(
        [columna("que", "Qué", "texto"), columna("proyecto", "Proyecto", "texto"), columna("vence", "Era para el", "fecha")],
        [...r.atrasado.tareas.map((t) => ({ registro: t.tarea, version: t.version, valores: { que: t.que, proyecto: t.proyecto, vence: t.vence } })), ...r.atrasado.hitos.map((h) => ({ registro: h.hito, version: h.version, valores: { que: h.que, proyecto: h.proyecto, vence: h.fecha } }))],
      ),
    proximas: () => tabla([columna("que", "Tarea", "texto"), columna("proyecto", "Proyecto", "texto"), columna("vence", "Vence", "fecha")], r.proximas.map((t) => ({ registro: t.tarea, version: t.version, valores: { que: t.que, proyecto: t.proyecto, vence: t.vence } }))),
    bloqueos: () =>
      tabla(
        [columna("que", "Detiene a", "texto"), columna("proyecto", "Proyecto", "texto"), columna("arrastra", "Tareas", "numero")],
        r.bloqueos.map((b) => ({ registro: b.tarea, version: datos.tareas.find((t) => t.id === b.tarea)?.version ?? 1, valores: { que: `${b.que} → ${b.bloquea.join(", ")}`, proyecto: b.proyecto, arrastra: b.arrastra } })),
      ),
    dormidos: () => tabla([columna("nombre", "Proyecto", "texto"), columna("dias", "Días sin actividad", "numero")], r.dormidos.map((d) => ({ registro: d.proyecto, version: 1, valores: { nombre: d.nombre, dias: d.dias } }))),
    carga_semana: () => tabla([columna("dia", "Día", "texto"), columna("tareas", "Tareas que vencen", "numero")], r.semana.por_dia.map((d, i) => ({ registro: d.fecha, version: 1, valores: { dia: DIAS_CORTOS[i], tareas: d.tareas } }))),
    hitos_proximos: () =>
      tabla(
        [columna("hito", "Hito", "texto"), columna("proyecto", "Proyecto", "texto"), columna("fecha", "Fecha", "fecha")],
        datos.hitos.filter((h) => !h.d.cumplido).sort((a, b) => a.d.fecha.localeCompare(b.d.fecha)).map((h) => ({ registro: h.id, version: h.version, valores: { hito: h.d.hito, proyecto: nombreDeProyecto(datos, h.d.proyecto), fecha: h.d.fecha } })),
      ),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Proyectos no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}
