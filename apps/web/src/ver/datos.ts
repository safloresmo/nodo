// Lo que la web lee de «resumen_ver» (modules/ver/src/resumen.ts). Nada se calcula aquí salvo cómo se dibuja.

export const TIPOS = ["Serie", "Película", "Juego"] as const;
export const ESTADOS = ["Quiero ver", "Viendo", "En pausa", "Terminado", "Lo dejé"] as const;
export const MINUTOS_CAPITULO = 45;

export interface Titulo {
  id: string;
  version: number;
  nombre: string;
  tipo: string;
  plataforma: string | null;
  estado: string;
  avance: string | null;
  temporada: number | null;
  capitulo: number | null;
  minutos_capitulo: number | null;
  minutos_total: number;
  tiempo: string;
  ultimo: string | null;
  hace: string | null;
  nota: string | null;
  portada: string | null;
  total_capitulos: number | null;
  proximo: string | null;
}
export interface Candidato {
  nombre: string;
  tipo: "Serie" | "Película";
  fuente: "TVmaze" | "AniList";
  portada: string | null;
  total_capitulos: number | null;
  minutos_capitulo: number | null;
  proximo: string | null;
  anio: number | null;
  enlace: string | null;
}
export interface DePlataforma {
  plataforma: string;
  minutos_mes: number;
  minutos_juego: number;
  tiempo_mes: string;
  /** Pesos («73.00») o null: sin cargo que coincida en Finanzas no se dice nada. */
  costo_por_hora: string | null;
  cargo_mes: string | null;
  cargos: string[];
}
export interface Resumen {
  hoy: string;
  frase: string;
  seguir_viendo: Titulo[];
  titulos: Titulo[];
  por_estado: Record<string, number>;
  olvidados: { id: string; nombre: string; dias: number; hace: string }[];
  mes: { minutos: number; tiempo: string; ratos: number; vistos: number; jugados: number; por_dia: number[]; por_dia_vistos: number[]; por_dia_jugados: number[]; ratos_vistos: number; ratos_jugados: number };
  plataformas: { coleccion: string | null; version: number; lista: string[]; propias: boolean };
  por_plataforma: DePlataforma[];
  costo_por_hora: { plataforma: string; pesos: string } | null;
  anio: { horas_vistas: number; horas_jugadas: number; terminados: number; terminados_juegos: number };
}
export interface Comprado {
  deseado: string;
  area: string;
  cosa: string;
  comprado_el: string | null;
}

export const verbo = (t: Pick<Titulo, "tipo">): string => (t.tipo === "Serie" ? "Vi un capítulo" : t.tipo === "Película" ? "La vi" : "Jugué");

/** Las horas con un decimal: «3.5». */
export const horas = (minutos: number): string => String(Math.round((minutos / 60) * 10) / 10);

export type Categoria = "ver" | "jugar";
export const esJuego = (t: Pick<Titulo, "tipo">) => t.tipo === "Juego";
