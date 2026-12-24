// Las cuentas de Estudio, sobre datos ya leídos y sin base. Fechas AAAA-MM-DD. Nada de aquí califica ni recomienda: solo se calcula
// con lo que la persona anotó.
import { diasEntre, sumarDias } from "@nodo/core";

export const ESTADOS_DE_LIBRO = ["Por leer", "Leyendo", "Leído", "Abandonado"] as const;
export const COLORES_DE_LOMO = ["Terracota", "Azul", "Verde", "Mostaza", "Ciruela", "Grafito", "Arena"] as const;
export const TIPOS_DE_MATERIA = ["Materia", "Curso"] as const;
export const TIPOS_DE_ENTREGA = ["Tarea", "Proyecto", "Lectura", "Examen"] as const;
export type EstadoDeLibro = (typeof ESTADOS_DE_LIBRO)[number];

export const diasHasta = diasEntre;
export { sumarDias };

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const dia = (f: string): number => Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10)));
export const diaDeSemana = (f: string): string => DIAS[new Date(dia(f)).getUTCDay()]!;
export const fechaCorta = (f: string): string => `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]}`;

/** «hoy», «mañana», «el sábado» (dentro de la semana), «el 15 de enero», «desde hace 3 días». */
export function cuandoDice(dias: number, fecha: string): string {
  if (dias < 0) return dias === -1 ? "desde ayer" : `desde hace ${-dias} días`;
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  return dias <= 6 ? `el ${diaDeSemana(fecha)}` : `el ${fechaCorta(fecha)}`;
}

/** El color del lomo: el que la persona eligió o, sin elegir, uno que sale del título (siempre el mismo para el mismo libro). */
export function colorDeLomo(titulo: string, elegido: string | null): (typeof COLORES_DE_LOMO)[number] {
  if (elegido && (COLORES_DE_LOMO as readonly string[]).includes(elegido)) return elegido as (typeof COLORES_DE_LOMO)[number];
  let h = 0;
  for (const c of titulo.normalize("NFD").toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORES_DE_LOMO[h % COLORES_DE_LOMO.length]!;
}

/** Porcentaje leído, de 0 a 100, sin pasarse. */
export const porcentaje = (leidas: number, paginas: number): number => (paginas > 0 ? Math.min(100, Math.floor((leidas * 100) / paginas)) : 0);

export interface LibroParaRitmo {
  paginas: number;
  leidas: number;
}
export interface Ritmo {
  /** Páginas por día en las últimas cuatro semanas (contando todos los días, hayas leído o no). */
  por_dia: number | null;
  /** El día en que lo acabas si sigues igual. */
  termina: string | null;
  dias: number | null;
  frase: string | null;
  /** Por qué no hay estimación. */
  razon: string | null;
}

export const VENTANA_DE_RITMO = 28;
/** Cuántos días distintos con lectura piden las cuatro semanas antes de estimar: con uno solo sería adivinar. */
export const DIAS_PARA_ESTIMAR = 3;

/** «A este ritmo lo acabas el…», con lo leído en las últimas cuatro semanas. Sin lecturas suficientes dice por qué no, nunca inventa. */
export function ritmoDeLibro(libro: LibroParaRitmo, lecturas: { fecha: string; paginas: number }[], hoy: string): Ritmo {
  const nada = (razon: string): Ritmo => ({ por_dia: null, termina: null, dias: null, frase: null, razon });
  if (libro.leidas >= libro.paginas) return nada("Ya lo terminaste.");
  const desde = sumarDias(hoy, -(VENTANA_DE_RITMO - 1));
  const recientes = lecturas.filter((l) => l.fecha >= desde && l.fecha <= hoy);
  const diasConLectura = new Set(recientes.map((l) => l.fecha)).size;
  if (diasConLectura < DIAS_PARA_ESTIMAR) return nada(`Con ${DIAS_PARA_ESTIMAR} días de lectura anotados en las últimas cuatro semanas se puede estimar.`);
  const total = recientes.reduce((a, l) => a + l.paginas, 0);
  const por_dia = total / VENTANA_DE_RITMO;
  const dias = Math.ceil((libro.paginas - libro.leidas) / por_dia);
  const termina = sumarDias(hoy, dias);
  return { por_dia: Math.round(por_dia * 10) / 10, termina, dias, frase: `A este ritmo lo acabas el ${fechaCorta(termina)}`, razon: null };
}

export interface Avance {
  hechas: number;
  total: number;
  /** De las lecciones si hay; si no, el que la persona escribió. */
  porcentaje: number | null;
  desde_lecciones: boolean;
}

/** El avance de una materia: por lección cuando las hay; mientras no, el número que ya tenía. */
export function avanceDeMateria(lecciones: { hecha: boolean }[], guardado: number | null): Avance {
  const total = lecciones.length;
  const hechas = lecciones.filter((l) => l.hecha).length;
  if (total > 0) return { hechas, total, porcentaje: Math.round((hechas * 100) / total), desde_lecciones: true };
  return { hechas: 0, total: 0, porcentaje: guardado, desde_lecciones: false };
}

export interface TrasLeer {
  leidas: number;
  estado: EstadoDeLibro;
  empezado: string | null;
  terminado: string | null;
  /** Cuántas de las páginas pedidas se contaron (no se pasa del final del libro). */
  contadas: number;
}

/** Lo que cambia en un libro al leer `paginas` hoy: lleva la cuenta sin pasarse del final y lo marca «Leyendo» o «Leído». */
export function trasLeer(l: { paginas: number; leidas: number; estado: string; empezado: string | null; terminado: string | null }, paginas: number, hoy: string): TrasLeer {
  const leidas = Math.min(l.paginas, l.leidas + paginas);
  const termina = leidas >= l.paginas;
  return { leidas, contadas: leidas - l.leidas, estado: termina ? "Leído" : "Leyendo", empezado: l.empezado ?? hoy, terminado: termina ? hoy : null };
}

/** Minutos como «1 h 30 min», «45 min» o «2 h». */
export function horasTexto(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
