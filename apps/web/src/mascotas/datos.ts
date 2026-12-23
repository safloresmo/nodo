import { montoTexto } from "../lib/formato.ts";

// Lo que la web lee de «resumen_mascotas» y «ficha_mascota» (modules/mascotas/src/resumen.ts). El dinero llega en pesos como texto;
// nada se calcula aquí salvo cómo se reparten las tarjetas.

export const ESPECIES = ["Perro", "Gato", "Ave", "Conejo", "Pez", "Reptil", "Roedor", "Otra"] as const;
export const SEXOS = ["Macho", "Hembra", "No sé"] as const;
export const COLORES = ["Arena", "Blanco", "Gris", "Negro", "Café", "Naranja", "Manchado"] as const;
export const QUE_CUIDADOS = ["Vacuna", "Desparasitación", "Baño", "Uñas", "Consulta", "Medicina", "Otro"] as const;
/** Cada cuánto se repite lo más común, en días. */
export const CADA = [
  { texto: "No se repite", dias: 0 },
  { texto: "Cada semana", dias: 7 },
  { texto: "Cada mes", dias: 30 },
  { texto: "Cada 3 meses", dias: 90 },
  { texto: "Cada 6 meses", dias: 182 },
  { texto: "Cada año", dias: 365 },
] as const;

export interface Toca {
  id: string;
  mascota: string;
  mascota_nombre: string;
  tipo: "cuidado" | "alimento";
  que: string;
  texto: string;
  fecha: string;
  dias: number;
  cuando: string;
  costo: string | null;
  frase: string;
}
export interface Costal {
  id: string;
  nombre: string;
  costal_kg: number;
  gramos_dia: number;
  abierto: string;
  costo: string | null;
  total_dias: number;
  quedan: number;
  de_mas: number;
  se_acaba: string;
  resta: number;
  kg_quedan: number;
}
export interface FilaDeMascota {
  id: string;
  version: number;
  nombre: string;
  especie: string;
  raza: string | null;
  sexo: string | null;
  color: string | null;
  foto: string | null;
  activa: boolean;
  edad: { anios: number; meses: number; texto: string } | null;
  edad_aproximada: boolean;
  peso: { kilos: number; fecha: string; cambio: number | null } | null;
  alimento: Costal | null;
  toca: Toca[];
  frase: string;
  costo_anio: string;
}
export interface Resumen {
  hoy: string;
  mascotas: FilaDeMascota[];
  archivadas: FilaDeMascota[];
  lo_que_toca: Toca[];
  costo_anio: string;
  anio: number;
}
export interface Ficha extends FilaDeMascota {
  nacimiento: string | null;
  chip: string | null;
  nota: string | null;
  cartilla: { id: string; que: string; texto: string; fecha: string; costo: string | null; quien: string | null; nota: string | null }[];
  pesos: { fecha: string; kilos: number }[];
  costales: Costal[];
  gastado_anio: { cuidados: string; alimento: string; total: string };
}

/** Cuántas columnas de doce ocupa cada tarjeta para que ninguna fila quede coja: 1 a 6 sin huecos. */
export function anchos(n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [12];
  if (n === 2 || n === 4) return Array(n).fill(6);
  const sueltas = n % 3;
  return [...Array(n - sueltas).fill(4), ...(sueltas === 1 ? [12] : sueltas === 2 ? [6, 6] : [])];
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const diaYMes = (f: string): string => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;
export const diaMesAnio = (f: string): string => `${diaYMes(f)} ${f.slice(0, 4)}`;
export const pesoTexto = (k: number): string => `${k.toLocaleString("es-MX", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
export const pesos = (t: string): string => montoTexto(t);
export const subtitulo = (m: Pick<FilaDeMascota, "especie" | "raza" | "edad" | "edad_aproximada">): string =>
  [m.raza ? `${m.especie}, ${m.raza}` : m.especie, m.edad ? `${m.edad_aproximada ? "unos " : ""}${m.edad.texto}` : null].filter(Boolean).join(" · ");
export const claveDePelo = (c: string | null): string => `var(--pelo-${(c ?? "Arena").toLowerCase().replace("é", "e")})`;
