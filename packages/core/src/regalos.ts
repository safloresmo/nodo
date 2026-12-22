import { diasEntre, etapasDeAviso, sumarDias, type Etapa } from "./documentos.ts";

// Regalos de una persona: a quién, cuándo, cuánto lleva gastado en el año y qué precio vio. Todo es puro: la fecha de hoy llega como
// argumento, en la zona de quien lo usa. Solo hay fechas que no se mueven: el Día de las madres de México es el 10 de mayo y Navidad el
// 25 de diciembre; cualquier otra fecha la escribe la persona.

export const OCASIONES = ["cumple", "aniversario", "navidad", "madres", "otro"] as const;
export type Ocasion = (typeof OCASIONES)[number];
export const esOcasion = (v: unknown): v is Ocasion => (OCASIONES as readonly unknown[]).includes(v);

/** Las ocasiones con fecha fija, que se ofrecen ya puestas. */
export const FECHA_FIJA: Partial<Record<Ocasion, { mes: number; dia: number }>> = { navidad: { mes: 12, dia: 25 }, madres: { mes: 5, dia: 10 } };

export const NOMBRE_DE_OCASION: Record<Ocasion, string> = { cumple: "Cumpleaños", aniversario: "Aniversario", navidad: "Navidad", madres: "Día de las madres", otro: "Otra fecha" };

export const MAX_HISTORIAL_DE_PRECIOS = 30;
export const MAX_PERSONAS = 50;
export const MAX_FECHAS = 12;
export const MAX_IDEAS = 300;

export const esBisiesto = (a: number): boolean => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
const DIAS_DEL_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Un mes y un día que existen en algún año (el 29 de febrero sí). */
export const diaDeAnioValido = (mes: number, dia: number): boolean => Number.isInteger(mes) && Number.isInteger(dia) && mes >= 1 && mes <= 12 && dia >= 1 && dia <= DIAS_DEL_MES[mes - 1]!;

const dos = (n: number) => String(n).padStart(2, "0");
/** La fecha de ese día en ese año; el 29 de febrero de un año sin bisiesto se celebra el 28. */
export function fechaEnAnio(mes: number, dia: number, anio: number): string {
  const d = mes === 2 && dia === 29 && !esBisiesto(anio) ? 28 : dia;
  return `${anio}-${dos(mes)}-${dos(d)}`;
}

export interface FechaDeRegalo {
  tipo: Ocasion;
  etiqueta?: string | null | undefined;
  mes: number;
  dia: number;
  /** El año en que nació o se casó; sin él no se dice cuántos años cumple. */
  anio?: number | null | undefined;
}

/** La siguiente vez que cae (hoy cuenta), con cuántos días faltan y, si se sabe el año de origen, el número que cumple. */
export function proximaVez(f: FechaDeRegalo, hoy: string): { fecha: string; dias: number; numero: number | null } {
  const a = Number(hoy.slice(0, 4));
  let fecha = fechaEnAnio(f.mes, f.dia, a);
  let ocurre = a;
  if (fecha < hoy) {
    ocurre = a + 1;
    fecha = fechaEnAnio(f.mes, f.dia, ocurre);
  }
  const n = f.anio ? ocurre - f.anio : null;
  return { fecha, dias: diasEntre(hoy, fecha), numero: n !== null && n > 0 ? n : null };
}

/** «cumple 30», «cumpleaños», «5 años», «Navidad»; sin año de origen no se inventa la edad. */
export function textoDeFecha(f: FechaDeRegalo, numero: number | null): string {
  if (f.tipo === "cumple") return numero ? `cumple ${numero}` : "cumpleaños";
  if (f.tipo === "aniversario") return numero ? `${numero} ${numero === 1 ? "año" : "años"} juntos` : "aniversario";
  if (f.tipo === "otro") return f.etiqueta?.trim() || NOMBRE_DE_OCASION.otro;
  return NOMBRE_DE_OCASION[f.tipo];
}

/** Lo que dice un aviso: sin años ni cifras, solo la ocasión y el plazo. */
export function frasePlazoDeRegalo(dias: number): string {
  if (dias === 0) return "es hoy";
  if (dias === 1) return "es mañana";
  return `es en ${dias} días`;
}

/** Las etapas de aviso de una fecha: el día elegido, 7 días antes (si el primero es más temprano) y el mismo día. */
export const etapasDeRegalo = (fecha: string, avisarDias: number): Etapa[] => etapasDeAviso(fecha, avisarDias);

export interface Compra {
  /** Día de la compra, AAAA-MM-DD. */
  fecha: string;
  centavos: number;
}
export interface Presupuesto {
  anio: number;
  centavos: number;
}
export interface CuentaDelAnio {
  anio: number;
  presupuesto: number | null;
  gastado: number;
  /** Lo que queda; negativo si se pasó. Null sin presupuesto. */
  libre: number | null;
  /** De 0 a 100 (más de 100 no se dibuja). */
  pct: number;
}

/**
 * El presupuesto de un año se compara con lo comprado ese año, no con las ideas. Un año sin presupuesto propio hereda el último
 * anterior, así que el año nuevo empieza de cero gastado con el mismo tope y lo de antes queda en su año.
 */
export function cuentaDelAnio(anio: number, presupuestos: Presupuesto[], compras: Compra[]): CuentaDelAnio {
  const vigente = presupuestos.filter((p) => p.anio <= anio).sort((x, y) => y.anio - x.anio)[0];
  const gastado = compras.filter((c) => Number(c.fecha.slice(0, 4)) === anio).reduce((s, c) => s + c.centavos, 0);
  const presupuesto = vigente?.centavos ?? null;
  return { anio, presupuesto, gastado, libre: presupuesto === null ? null : presupuesto - gastado, pct: presupuesto ? Math.min(100, Math.round((gastado / presupuesto) * 100)) : 0 };
}

/** Los años anteriores con algo que contar (presupuesto o compras), del más reciente al más viejo. */
export function historiaDeAnios(anio: number, presupuestos: Presupuesto[], compras: Compra[]): CuentaDelAnio[] {
  const anios = new Set<number>([...presupuestos.map((p) => p.anio), ...compras.map((c) => Number(c.fecha.slice(0, 4)))]);
  return [...anios].filter((a) => a < anio).sort((a, b) => b - a).map((a) => cuentaDelAnio(a, presupuestos, compras));
}

export interface PrecioVisto {
  fecha: string;
  precio: number;
  tienda?: string | null;
}

/** Anota un precio visto: el mismo día y tienda se corrige; se guardan los últimos MAX_HISTORIAL_DE_PRECIOS. */
export function anotarPrecioVisto(historial: PrecioVisto[], nuevo: PrecioVisto): PrecioVisto[] {
  const tienda = nuevo.tienda?.trim() || null;
  const resto = historial.filter((p) => !(p.fecha === nuevo.fecha && (p.tienda ?? null) === tienda));
  return [...resto, { fecha: nuevo.fecha, precio: nuevo.precio, ...(tienda ? { tienda } : {}) }].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-MAX_HISTORIAL_DE_PRECIOS);
}

/** Cuánto bajó el último precio contra el anterior de la misma tienda; null si no bajó. */
export function bajaDePrecio(historial: PrecioVisto[]): { de: number; a: number; pct: number } | null {
  const ultimo = historial.at(-1);
  if (!ultimo) return null;
  const antes = [...historial.slice(0, -1)].reverse().find((p) => (p.tienda ?? null) === (ultimo.tienda ?? null));
  if (!antes || ultimo.precio >= antes.precio) return null;
  return { de: antes.precio, a: ultimo.precio, pct: Math.round(((antes.precio - ultimo.precio) / antes.precio) * 100) };
}

export const llegoAlObjetivo = (precio: number | null, objetivo: number | null): boolean => precio !== null && objetivo !== null && precio <= objetivo;

const PALABRAS_VACIAS = new Set(["para", "unos", "unas", "con", "del", "los", "las", "una", "este", "esta"]);
const palabras = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 5 && !PALABRAS_VACIAS.has(w));

/** El regalo de antes que se parece a esta idea (comparten una palabra de 5 letras o más), para no repetir. */
export function parecidoA<T extends { nombre: string }>(nombre: string, regalados: T[]): T | null {
  const mias = new Set(palabras(nombre));
  return regalados.find((r) => palabras(r.nombre).some((w) => mias.has(w))) ?? null;
}

/** El 30 de diciembre para una fecha el 6 de enero con 7 días de aviso. */
export const diaDelAviso = (fecha: string, avisarDias: number): string => sumarDias(fecha, -avisarDias);

/** La fecha que lleva a una persona: una suya (cumpleaños, aniversario, otra) antes que Navidad o el Día de las madres, que se cuentan aparte. */
export function fechaPrincipal<T extends { tipo: Ocasion; dias: number }>(fechas: T[]): T | null {
  const propias = fechas.filter((f) => f.tipo !== "navidad" && f.tipo !== "madres");
  return (propias.length ? propias : fechas).reduce<T | null>((a, f) => (a === null || f.dias < a.dias ? f : a), null);
}
