// Lo que la web lee de «resumen_estudio» (modules/estudio/src/resumen.ts). Nada se calcula aquí salvo cómo se dibujan los lomos.

export const COLORES = ["Terracota", "Azul", "Verde", "Mostaza", "Ciruela", "Grafito", "Arena"] as const;
export const ESTADOS = ["Por leer", "Leyendo", "Leído", "Abandonado"] as const;
export const TIPOS_DE_ENTREGA = ["Tarea", "Proyecto", "Lectura", "Examen"] as const;

export interface Ritmo {
  por_dia: number | null;
  termina: string | null;
  dias: number | null;
  frase: string | null;
  razon: string | null;
}
export interface Libro {
  id: string;
  version: number;
  titulo: string;
  autor: string | null;
  isbn: string | null;
  paginas: number;
  leidas: number;
  porcentaje: number;
  estado: string;
  color: string;
  empezado: string | null;
  terminado: string | null;
  calificacion: number | null;
  olid: string | null;
  deseado: string | null;
  nota: string | null;
  ritmo: Ritmo | null;
  frases_n: number;
  ultima_lectura: string | null;
}
export interface Frase {
  id: string;
  libro: string;
  libro_titulo: string;
  texto: string;
  pagina: number | null;
  fecha: string | null;
}
export interface Leccion {
  id: string;
  version: number;
  titulo: string;
  hecha: boolean;
}
export interface Entrega {
  id: string;
  version: number;
  entrega: string;
  materia: string;
  materia_nombre: string;
  tipo: string;
  fecha: string;
  dias: number;
  cuando: string;
}
export interface Materia {
  id: string;
  version: number;
  materia: string;
  profesor: string | null;
  tipo: string;
  calificacion: number | null;
  avance: number | null;
  lecciones: { hechas: number; total: number; desde_lecciones: boolean };
  lista: Leccion[];
  siguiente: { id: string; titulo: string } | null;
  minutos_semana: number;
  minutos_total: number;
  proxima: Entrega | null;
}
export interface Resumen {
  hoy: string;
  anio: number;
  libros: Libro[];
  frases: Frase[];
  frases_n: number;
  materias: Materia[];
  entregas: Entrega[];
  lectura: { leyendo_n: number; paginas_semana: number; paginas_anio: number; terminados_anio: number };
  estudio: { semana_min: number; semana_texto: string; anio_min: number; anio_texto: string; dias_semana: number; mes_min: number };
}
export interface Candidato {
  titulo: string;
  autor: string | null;
  isbn: string | null;
  paginas: number | null;
  olid: string | null;
  anio: number | null;
}
export interface Comprado {
  deseado: string;
  area: string;
  cosa: string;
  comprado_el: string | null;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const diaYMes = (f: string): string => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;

/** Cuánto mide el lomo de ancho: crece con las páginas, con tope por los dos lados para que ni una libreta ni una enciclopedia rompan el estante. */
export const anchoDeLomo = (paginas: number): number => Math.round(Math.min(64, Math.max(30, 18 + paginas / 9)));
/** Una altura estable por libro (no todos miden igual), de 150 a 186. */
export function altoDeLomo(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 150 + (h % 4) * 12;
}
export const claveDeLomo = (c: string): string => `var(--lomo-${c.toLowerCase()})`;

/** Cuántas columnas de doce ocupa cada tarjeta para que ninguna fila quede coja: 1 a 6 sin huecos. */
export function anchos(n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [12];
  if (n === 2 || n === 4) return Array(n).fill(6);
  const sueltas = n % 3;
  return [...Array(n - sueltas).fill(4), ...(sueltas === 1 ? [12] : sueltas === 2 ? [6, 6] : [])];
}
