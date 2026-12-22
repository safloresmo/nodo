// Lo que decide cómo se ordena y se nombra un proyecto en pantalla; no toca datos ni red.

export interface FilaProyecto {
  proyecto: string;
  version: number;
  nombre: string;
  etapa: string;
  favorito: boolean;
  con_portada: boolean;
  descripcion: string | null;
  enlace: string | null;
  actividad_real: string | null;
  dormido: boolean;
  tareas_abiertas: number;
}

export const ETAPAS = ["Idea", "Diseño", "Construcción", "Pruebas", "Lanzado", "En pausa"] as const;

/** «7-ideas» se lee «7 ideas»: el dato no cambia, solo cómo se ve. */
export const nombreLegible = (nombre: string): string => nombre.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim() || nombre;

export const inicialDe = (nombre: string): string => (nombreLegible(nombre).match(/[\p{L}\p{N}]/u)?.[0] ?? "·").toLocaleUpperCase("es");

/** Cuál de los seis colores de categoría (1 a 6) lleva su portada: el mismo nombre siempre da el mismo. */
export function tonoDe(nombre: string): number {
  let h = 0;
  for (const c of nombre.toLocaleLowerCase("es")) h = (h * 31 + c.codePointAt(0)!) % 997;
  return (h % 6) + 1;
}

export interface Grupo {
  clave: "fijados" | "curso" | "ideas" | "pausa" | "lanzados";
  titulo: string;
  /** Plegado al abrir: lo que ya salió o se pausó no estorba. */
  plegado: boolean;
  proyectos: FilaProyecto[];
}

const GRUPOS: Omit<Grupo, "proyectos">[] = [
  { clave: "fijados", titulo: "Fijados", plegado: false },
  { clave: "curso", titulo: "En curso", plegado: false },
  { clave: "ideas", titulo: "Ideas y diseño", plegado: false },
  { clave: "pausa", titulo: "En pausa", plegado: true },
  { clave: "lanzados", titulo: "Lanzados", plegado: true },
];

const claveDeEtapa = (etapa: string): Grupo["clave"] => (etapa === "Lanzado" ? "lanzados" : etapa === "En pausa" ? "pausa" : etapa === "Idea" || etapa === "Diseño" ? "ideas" : "curso");
const sinAcentos = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");

/** Los proyectos por grupo, en el orden de la pantalla; los fijados van primero y no se repiten abajo. Con `buscar`, solo los que coinciden. */
export function agrupar(filas: FilaProyecto[], buscar = ""): Grupo[] {
  const q = sinAcentos(buscar.trim());
  const vistas = filas.filter((p) => !q || sinAcentos(`${nombreLegible(p.nombre)} ${p.nombre}`).includes(q));
  const por = (a: FilaProyecto, b: FilaProyecto) => a.nombre.localeCompare(b.nombre, "es", { numeric: true });
  return GRUPOS.map((g) => ({ ...g, proyectos: vistas.filter((p) => (p.favorito ? "fijados" : claveDeEtapa(p.etapa)) === g.clave).sort(por) })).filter((g) => g.proyectos.length > 0);
}

/** El final de la frase «Última actividad: …»: solo con lo que de verdad se anotó, nunca con la fecha del alta o de una importación. */
export function ultimaActividad(actividadReal: string | null, hoy: string): string {
  if (!actividadReal) return "sin anotar";
  const dias = Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${actividadReal}T00:00:00Z`)) / 86_400_000);
  return dias <= 0 ? "hoy" : dias === 1 ? "ayer" : dias < 30 ? `hace ${dias} días` : `el ${actividadReal.split("-").reverse().join("/")}`;
}

/** ¿Hay algo que contar en los tableros? Con puros proyectos y ninguna tarea, hito o nota, no. */
export const sinTrabajo = (r: { tareas: number; hitos: number; bitacora: number }): boolean => r.tareas + r.hitos + r.bitacora === 0;

/** Las etapas en que un proyecto avanza: sin una tarea abierta, no se sabe qué sigue. */
const ETAPAS_ACTIVAS = ["Diseño", "Construcción", "Pruebas"];
const masDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface TareaDeRevision {
  tarea: string;
  version: number;
  que: string;
  proyecto: string;
  vence: string | null;
}

/** Lo que la revisión de la semana recorre, con lo que ya da el resumen: lo atrasado, lo activo sin tarea abierta y lo que vence en 7 días. */
export function revisionDeLaSemana<P extends Pick<FilaProyecto, "etapa" | "tareas_abiertas">>(r: { hoy: string; proyectos: P[]; atrasado: { tareas: (TareaDeRevision & { dias: number })[] }; proximas: TareaDeRevision[] }) {
  const limite = masDias(r.hoy, 7);
  return {
    atrasadas: r.atrasado.tareas,
    sinSiguiente: r.proyectos.filter((p) => ETAPAS_ACTIVAS.includes(p.etapa) && p.tareas_abiertas === 0),
    proximas: r.proximas.filter((t) => t.vence !== null && t.vence >= r.hoy && t.vence <= limite),
  };
}
