import { pesosToCents } from "@nodo/core";
import { montoTexto, pesos, pesosEnteros } from "../../lib/formato.ts";

// Lo que devuelven las acciones del Inventario y lo que la pantalla hace con ellos. El dinero llega en pesos («16000.00») y se enseña con
// «ocultar datos» aplicado (montoTexto y pesos devuelven «oculto» y la máscara pone los puntos).

export interface FilaDeCuarto {
  cuarto: string;
  /** Cómo se dibuja; sin él, por lo que dice el nombre. */
  tipo?: string;
  cosas: number;
  total: string;
  sin_precio: number;
}
export interface GarantiaCorta {
  estado: "sin" | "vigente" | "vencida" | "cumplida";
  hasta: string | null;
  dias: number | null;
  meses: number | null;
}
export interface FichaCorta {
  cosa: string;
  version: number;
  nombre: string;
  cuarto: string | null;
  dibujo: string;
  costo: string | null;
  compra_el: string | null;
  estado: string;
  garantia: GarantiaCorta;
  con_foto: boolean;
  con_recibo: boolean;
  con_manual: boolean;
}
export interface Salida {
  cosa: string;
  version: number;
  nombre: string;
  estado: "Dada" | "Vendida";
  salio_el: string | null;
  vendida_en: string | null;
  dibujo: string;
  con_foto: boolean;
}
export interface Propuesta {
  cosa: string;
  nombre: string;
  vencimiento: string;
  concepto: string;
  fecha: string;
}
export interface Resumen {
  hoy: string;
  total: string;
  cosas: number;
  sin_precio: number;
  nota_del_total: string;
  cuartos: FilaDeCuarto[];
  /** Los cuartos de la casa, en su orden: para elegir uno. */
  lista_de_cuartos: { nombre: string; tipo: string }[];
  cuartos_configurados: boolean;
  lista: FichaCorta[];
  salieron: Salida[];
  garantias_por_terminar: { cosa: string; nombre: string; cuarto: string | null; hasta: string; dias: number; con_recibo: boolean; con_manual: boolean }[];
  por_completar: { sin_recibo: { cosa: string; nombre: string }[]; sin_foto: { cosa: string; nombre: string }[]; sin_manual: { cosa: string; nombre: string }[] };
  ligas_propuestas: Propuesta[];
  compartida: boolean;
  con_garantias: boolean;
  con_liga_de_quehaceres: boolean;
}
export interface Hallazgo {
  tipo: "cosa" | "papel";
  cosa: string;
  papel: string | null;
  titulo: string;
  detalle: string | null;
}
export interface Garantia {
  estado: "sin" | "vigente" | "vencida" | "cumplida";
  hasta: string | null;
  dias: number | null;
  meses: number | null;
  avance: number | null;
  desde: string | null;
  dias_total: number | null;
  dias_pasados: number | null;
  avisa_el: string | null;
  aviso_dias: number | null;
  vencimiento: string | null;
}
export interface Papel {
  papel: string;
  version: number;
  tipo: string;
  fecha: string | null;
  texto: string | null;
  enlace: string | null;
  con_foto: boolean;
}
export interface Ficha {
  hoy: string;
  cosa: { cosa: string; version: number; nombre: string; cuarto: string | null; tipo: string | null; dibujo: string; costo: string | null; compra_el: string | null; tienda: string | null; modelo: string | null; serie: string | null; serie_termina_en: string | null; estado: string; salio_el: string | null; vendida_en: string | null; nota: string | null; de_deseados: boolean; con_foto: boolean };
  lista_de_cuartos: { nombre: string; tipo: string }[];
  uso: { meses: number; texto: string } | null;
  garantia: Garantia;
  para_usar_la_garantia: { tienda: string | null; compra_el: string | null; serie: string | null; recibo: { papel: string; con_foto: boolean; fecha: string | null; texto: string | null } | null };
  papeles: Papel[];
  mantenimiento: { arreglo: string | null; que: string; fecha: string; costo: string | null; cada_dias: number | null; sigue: string | null }[];
  quehaceres_ligados: { quehacer: string; tarea: string }[];
  quehaceres_sueltos: { quehacer: string; tarea: string }[];
  gastado: { total: string; compra: string; arreglos: string; sin_precio: boolean };
  por_mes: string | null;
  ligas_propuestas: Propuesta[];
  compartida: boolean;
  con_garantias: boolean;
  con_liga_de_quehaceres: boolean;
}

/** «$16,000» (sin centavos si no los hay) o «$16,000.50». Con «ocultar datos», «oculto». */
export function dinero0(monto: string | null): string {
  if (monto === null) return "";
  const c = pesosToCents(monto);
  if (c === null) return monto;
  return c % 100 === 0 ? pesosEnteros(c) : pesos(c);
}

const MESES = new Intl.DateTimeFormat("es-MX", { month: "long", year: "numeric", timeZone: "UTC" });
const DIA_MES = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" });
const DIA_MES_ANIO = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const CORTO = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** «marzo de 2025» */
export const mesAnio = (iso: string) => MESES.format(d(iso));
/** «10 de marzo» */
export const diaMes = (iso: string) => DIA_MES.format(d(iso));
/** «10 de marzo de 2025» */
export const diaMesAnio = (iso: string) => DIA_MES_ANIO.format(d(iso));
/** «10 mar 2025» */
export const fechaChica = (iso: string) => CORTO.format(d(iso)).replace(/\./g, "");

/** «en 78 días», «hoy», «hace 3 días» */
export const enDias = (dias: number) => (dias === 0 ? "hoy" : dias === 1 ? "mañana" : dias > 0 ? `en ${dias} días` : dias === -1 ? "ayer" : `hace ${-dias} días`);
/** «2 años», «6 meses», «1 mes» */
export function mesesTexto(m: number): string {
  if (m >= 12 && m % 12 === 0) return m === 12 ? "1 año" : `${m / 12} años`;
  return m === 1 ? "1 mes" : `${m} meses`;
}
/** La garantía en pocas palabras, para la tarjeta de una cosa. */
export function garantiaCorta(g: GarantiaCorta): string {
  if (g.estado === "sin") return "Sin garantía";
  if (g.estado === "cumplida") return "Garantía usada";
  if (g.estado === "vencida") return "Garantía vencida";
  const dias = g.dias ?? 0;
  if (dias < 90) return dias === 0 ? "Garantía, termina hoy" : `Garantía, ${dias} ${dias === 1 ? "día" : "días"}`;
  return `Garantía, ${mesesTexto(Math.round(dias / 30.4))}`;
}

const UNIDADES = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];
/** «una cosa», «dos cosas»; para más de diez, la cifra. */
export function conteo(n: number, uno: string, varios: string, femenino = false): string {
  const w = n <= 10 ? (femenino && n === 1 ? "una" : UNIDADES[n]!) : String(n);
  return `${w} ${n === 1 ? uno : varios}`;
}
export const cosasTexto = (n: number) => (n === 0 ? "sin cosas" : n === 1 ? "1 cosa" : `${n} cosas`);

/** Las fotos de lo que ya se subió: al cambiar una, la dirección cambia y el navegador la pide de nuevo. */
const versiones = new Map<string, number>();
export const urlDeFoto = (registro: string) => `/api/ticket/${registro}?v=${versiones.get(registro) ?? 0}`;
export const fotoCambiada = (registro: string) => void versiones.set(registro, Date.now());

/** Las filas de la casa: cuántos cuartos va en cada piso (los de arriba, si sobra, con uno menos). */
export function pisos(n: number): number[] {
  if (n <= 0) return [];
  const filas = Math.ceil(n / 3);
  const base = Math.floor(n / filas);
  const extra = n % filas;
  return Array.from({ length: filas }, (_, i) => base + (i >= filas - extra ? 1 : 0));
}

/** Parte un texto en pedazos para marcar las palabras buscadas (sin importar mayúsculas ni acentos). */
export function partirPorBusqueda(texto: string, buscado: string): { t: string; m: boolean }[] {
  const quitar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const palabras = quitar(buscado).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return [{ t: texto, m: false }];
  // quitar() no cambia el largo del texto (las marcas combinadas ya vienen sueltas en NFC solo si se normaliza antes): se compara letra por letra
  const base = [...texto].map((ch) => quitar(ch));
  const plano = base.join("");
  if (plano.length !== texto.length) return [{ t: texto, m: false }];
  const marcado = new Array<boolean>(texto.length).fill(false);
  for (const p of palabras) {
    let i = plano.indexOf(p);
    while (i !== -1) {
      for (let k = i; k < i + p.length; k++) marcado[k] = true;
      i = plano.indexOf(p, i + p.length);
    }
  }
  const salida: { t: string; m: boolean }[] = [];
  [...texto].forEach((ch, i) => {
    const ultimo = salida[salida.length - 1];
    if (ultimo && ultimo.m === marcado[i]) ultimo.t += ch;
    else salida.push({ t: ch, m: marcado[i]! });
  });
  return salida;
}
