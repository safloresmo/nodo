import { NOMBRE_DE_OCASION, type Ocasion } from "@nodo/core";
import { PUNTOS } from "../lib/oculto.ts";
import { anio, diaLargo, diaMes, diaMesCorto } from "../documentos/datos.ts";

export { anio, diaLargo, diaMes, diaMesCorto };

export interface FechaLeida {
  id: string;
  tipo: Ocasion;
  etiqueta: string | null;
  mes: number;
  dia: number;
  anio: number | null;
  texto: string;
  proxima: string;
  dias: number;
  aviso_el: string | null;
  principal: boolean;
}
export interface PrecioLeido {
  fecha: string;
  precio: string;
  tienda: string | null;
}
export interface IdeaLeida {
  id: string;
  version: number;
  nombre: string;
  nota: string | null;
  tienda: string | null;
  enlace: string | null;
  precio: string | null;
  objetivo: string | null;
  foto: boolean;
  estado: "idea" | "comprado" | "regalado";
  ocasion: Ocasion | null;
  ocasion_anio: number | null;
  comprado_el: string | null;
  pagado: string | null;
  regalado_el: string | null;
  nota_regalo: string | null;
  gasto: { area: string; renglon: string } | null;
  baja: { de: string; a: string; pct: number } | null;
  llego_al_objetivo: boolean;
  parecido: { nombre: string; anio: number } | null;
  cabe: boolean | null;
  precios: PrecioLeido[];
}
export interface CuentaLeida {
  anio: number;
  presupuesto: string | null;
  gastado: string;
  libre: string | null;
  pct: number;
}
export interface PersonaLeida {
  id: string;
  version: number;
  nombre: string;
  relacion: string | null;
  gusta: string | null;
  evitar: string | null;
  talla: string | null;
  foto: boolean;
  tono: number;
  avisar: boolean;
  avisar_dias: number;
  anotar_gasto: boolean;
  fechas: FechaLeida[];
  proxima: FechaLeida | null;
  ideas: IdeaLeida[];
  presupuesto: CuentaLeida;
  presupuesto_hoy: CuentaLeida;
  historia: CuentaLeida[];
}
export interface Lectura {
  hoy: string;
  anio: number;
  personas: PersonaLeida[];
}

/** Con «ocultar datos» el nombre de una persona no se lee. */
export const nombreVisible = (oculto: boolean, t: string | null | undefined): string => (oculto ? PUNTOS : (t ?? ""));

const may = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** «Elena cumple 30», «Cumpleaños de Elena», «Navidad: Elena». */
export function fraseDeFecha(nombre: string, f: FechaLeida): string {
  if (f.tipo === "cumple") return f.texto === "cumpleaños" ? `Cumpleaños de ${nombre}` : `${nombre} ${f.texto}`;
  if (f.tipo === "aniversario") return f.texto === "aniversario" ? `Aniversario de ${nombre}` : `${nombre}: ${f.texto}`;
  return `${f.texto}: ${nombre}`;
}
/** «Cumple 30 el miércoles 6 de enero». */
export const cuandoEs = (f: FechaLeida): string => `${may(f.texto)} el ${diaLargo(f.proxima)}`;

/** «en 15 días», «mañana», «hoy». */
export function enCuanto(dias: number): string {
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  return `en ${dias} días`;
}

export const NOMBRES_DE_OCASION = NOMBRE_DE_OCASION;
export const ORDINALES_DE_AVISO = [3, 7, 14, 30];

/** Lo que dice la tarjeta de una idea debajo del precio. */
export function notaDeIdea(i: IdeaLeida, pesos: (m: string) => string): { texto: string; clase: "baja" | "ojo" | "" } {
  if (i.baja) return { texto: `Bajó de ${pesos(i.baja.de)}`, clase: "baja" };
  if (i.llego_al_objetivo) return { texto: "Llegó a tu precio", clase: "baja" };
  if (i.parecido) return { texto: `Parecido al de ${i.parecido.anio}`, clase: "ojo" };
  if (i.cabe === true) return { texto: "Cabe en su presupuesto", clase: "" };
  if (i.cabe === false) return { texto: "Pasa de su presupuesto", clase: "ojo" };
  return { texto: i.precio ? "" : "Sin precio todavía", clase: "" };
}

/** La fecha que lleva a una persona (la suya más próxima; Navidad y el Día de las madres se cuentan aparte). */
export const principal = (p: Pick<PersonaLeida, "fechas">): FechaLeida | null => p.fechas.find((f) => f.principal) ?? null;
