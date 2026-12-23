// Las cuentas de Mascotas, sobre datos ya leídos y sin base. Fechas AAAA-MM-DD; el dinero, en centavos. Nada de aquí es un consejo
// veterinario: solo se calcula con lo que la persona (o su veterinario) anotó.

export const ESPECIES = ["Perro", "Gato", "Ave", "Conejo", "Pez", "Reptil", "Roedor", "Otra"] as const;
export const SEXOS = ["Macho", "Hembra", "No sé"] as const;
export const COLORES = ["Arena", "Blanco", "Gris", "Negro", "Café", "Naranja", "Manchado"] as const;
export const QUE_CUIDADOS = ["Vacuna", "Desparasitación", "Baño", "Uñas", "Consulta", "Medicina", "Otro"] as const;
export type Especie = (typeof ESPECIES)[number];

const dia = (f: string): number => Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10)));
/** Días de `a` a `b` (positivo si `b` es después). */
export const diasHasta = (a: string, b: string): number => Math.round((dia(b) - dia(a)) / 86_400_000);
export const sumarDias = (f: string, n: number): string => new Date(dia(f) + n * 86_400_000).toISOString().slice(0, 10);
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const diaDeSemana = (f: string): string => DIAS[new Date(dia(f)).getUTCDay()]!;
export const fechaCorta = (f: string): string => `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]}`;

/** «hoy», «mañana», «el sábado» (dentro de la semana), «el 15 de enero», «desde hace 3 días». */
export function cuandoDice(dias: number, fecha: string): string {
  if (dias < 0) return dias === -1 ? "desde ayer" : `desde hace ${-dias} días`;
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  return dias <= 6 ? `el ${diaDeSemana(fecha)}` : `el ${fechaCorta(fecha)}`;
}

export interface Edad {
  anios: number;
  meses: number;
  texto: string;
}

/** La edad a `hoy`; null si no hay fecha o es futura. */
export function edadDe(nacimiento: string | null, hoy: string): Edad | null {
  if (!nacimiento || nacimiento > hoy) return null;
  let m = (Number(hoy.slice(0, 4)) - Number(nacimiento.slice(0, 4))) * 12 + Number(hoy.slice(5, 7)) - Number(nacimiento.slice(5, 7));
  if (Number(hoy.slice(8, 10)) < Number(nacimiento.slice(8, 10))) m -= 1;
  const anios = Math.floor(m / 12);
  const meses = m % 12;
  const a = anios === 1 ? "1 año" : `${anios} años`;
  const mm = meses === 1 ? "1 mes" : `${meses} meses`;
  const texto = anios === 0 ? (m === 0 ? "menos de un mes" : mm) : meses === 0 ? a : `${a} y ${mm}`;
  return { anios, meses, texto };
}

export interface Costal {
  nombre: string;
  costal_kg: number;
  gramos_dia: number;
  abierto: string;
  costo: number | null;
}

export interface Plato {
  /** Días que alcanzaba el costal entero. */
  total_dias: number;
  /** Días que quedan (0 si ya se acabó). */
  quedan: number;
  /** Cuántos días pasaron de lo que debió durar (0 si aún alcanza). */
  de_mas: number;
  se_acaba: string;
  /** De 0 a 1: lo que queda del costal. */
  resta: number;
  kg_quedan: number;
}

/** Lo que le queda al costal: tamaño entre gramos al día, desde que se abrió. */
export function platoDe(c: Costal, hoy: string): Plato {
  const total = Math.floor((c.costal_kg * 1000) / c.gramos_dia);
  const usados = Math.max(0, diasHasta(c.abierto, hoy));
  const quedan = Math.max(0, total - usados);
  return { total_dias: total, quedan, de_mas: Math.max(0, usados - total), se_acaba: sumarDias(c.abierto, total), resta: total === 0 ? 0 : quedan / total, kg_quedan: Math.round(Math.max(0, c.costal_kg - (usados * c.gramos_dia) / 1000) * 10) / 10 };
}

/** Cuándo toca el siguiente: la fecha que dijo la persona o, si dijo cada cuánto, la del cuidado más `cada_dias`. */
export const siguienteDe = (hecho: string, cada_dias: number | null, explicita: string | null): string | null => explicita ?? (cada_dias ? sumarDias(hecho, cada_dias) : null);

export const kilos = (v: number): number => Math.round(v * 10) / 10;
