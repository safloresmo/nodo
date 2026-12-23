import { useEffect } from "react";
import { type Lectura, useAccion } from "../lib/api.ts";
import { conMenos } from "../lib/formato.ts";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import type { Area } from "../marco/areas.tsx";

// Lo que la web lee de Salud: la forma de `salud.resumen_salud` y los avisos de «algo cambió» entre la captura y las páginas.

export interface PuntoPeso {
  fecha: string;
  kg: number;
  tendencia: number | null;
}
export interface Peso {
  estado: "sin_datos" | "pocos_datos" | "ok";
  ultimo: { fecha: string; kg: number } | null;
  tendencia_kg: number | null;
  cambio_semanal_kg: number | null;
  cambio_mensual_kg: number | null;
  pesajes_28_dias: number;
  dias_desde_ultimo: number | null;
  desactualizada: boolean;
  confianza: "alta" | "media" | "baja" | null;
  nota: string | null;
  puntos: PuntoPeso[];
  meta: Meta | null;
}
export interface Meta {
  meta: string;
  tipo: string;
  nombre: string;
  avanzado: number | null;
  total: number | null;
  avance: number | null;
  actual: number | null;
  objetivo: number;
  unidad: string;
  fecha_estimada?: string | null;
  estimado: boolean;
}
export interface Habito {
  clave: string;
  etiqueta: string;
  hechos_7: number;
  hechos_28: number;
  dias_registrados_7: number;
  racha: number;
  marcado_hoy: boolean | null;
  en_riesgo: boolean;
  meta_semanal: number | null;
  hechos_semana: number;
  toca_hoy: boolean;
}
export interface Macros {
  calorias: number | null;
  proteina: number | null;
  carbohidratos: number | null;
  grasa: number | null;
}
export interface Semana {
  semana: string;
  sesiones: number;
  dias: number;
  minutos: number;
  series: number;
  volumen: number;
  esfuerzo: number | null;
}
export interface ItemDeAgenda {
  registro: string;
  version: number;
  fecha: string;
  hora: string | null;
  que: string;
  tipo: string | null;
  detalle: string | null;
  vencido: boolean;
}
export interface ResumenSalud {
  hoy: string;
  peso: Peso;
  entrenamiento: {
    esta_semana: Semana;
    semanas: Semana[];
    racha: { esta_semana: number; meta_por_semana: number; seguidas: number; estado: "cumplida" | "en_curso"; faltan: number } | null;
    records: { ejercicio: string; rm: { kg: number } | null; mejor_peso: { kg: number } | null; ultimo: string }[];
    dias_activos_7: number;
    dias_activos_28: number;
    ultimo: { fecha: string; actividad: string; tipo: string | null; minutos: number | null } | null;
  };
  habitos: Habito[];
  alimentacion: { hoy: { fecha: string; consumido: Macros; objetivo: Macros; restante_calorias: number | null; parcial: boolean; renglones: number } | null; promedio_7: (Macros & { dias: number }) | null };
  reloj: { sueno_horas: { valor: number; dias: number } | null; pasos: { valor: number; dias: number } | null; pulso_reposo: { valor: number; dias: number } | null };
  agenda: ItemDeAgenda[];
  metas: Meta[];
}

export type TipoDeCaptura = "pesarme" | "habitos" | "entreno" | "comidas" | "agenda";
export const CAPTURAS: { tipo: TipoDeCaptura; nombre: string }[] = [
  { tipo: "pesarme", nombre: "Pesarme" },
  { tipo: "habitos", nombre: "Marcar hábitos de hoy" },
  { tipo: "entreno", nombre: "Registrar un entrenamiento" },
  { tipo: "comidas", nombre: "Registrar una comida" },
  { tipo: "agenda", nombre: "Marcar una cita o medicamento" },
];

/** Un área del módulo de Salud (con series y ejercicios); la que dejó una plantilla vieja o una importación es genérica y se puede traer. */
export const esSalud = (a: { modulo?: string; colecciones: { clave?: string }[] } | undefined): boolean => !!a && a.modulo === "salud" && a.colecciones.some((c) => c.clave === "series") && a.colecciones.some((c) => c.clave === "ejercicios");
export const coleccionDe = (a: Area, clave: string): string | undefined => a.colecciones.find((c) => c.clave === clave)?.coleccion;

// Un aviso interno: la captura avisa y las páginas abiertas se vuelven a leer sin que nadie recargue.
const bus = new EventTarget();
export const avisarCambioDeSalud = (): void => void bus.dispatchEvent(new Event("cambio"));
export function useCambiosDeSalud(alCambiar: () => void): void {
  useEffect(() => {
    bus.addEventListener("cambio", alCambiar);
    return () => bus.removeEventListener("cambio", alCambiar);
  }, [alCambiar]);
}

/** El resumen del área (o solo `campos`), y se vuelve a leer cuando algo cambia. */
export function useResumen<T = ResumenSalud>(area: string, campos?: string[]): Lectura<T> {
  const l = useAccion<T>("salud.resumen_salud", { area, ...(campos ? { campos } : {}) });
  useCambiosDeSalud(l.recargar);
  return l;
}

/** «hace 2 días», «hoy», «ayer» desde los días que pasaron. */
export const hace = (dias: number | null): string => (dias === null ? "" : dias <= 0 ? "hoy" : dias === 1 ? "ayer" : `hace ${dias} días`);

/** Lo que escribe una persona con coma o punto decimal; null si no es un número. */
export function aNumero(t: string): number | null {
  const n = Number(t.trim().replace(",", "."));
  return t.trim() && Number.isFinite(n) ? n : null;
}
// Crudo a propósito: el título que se guarda en la cola sin conexión no debe quedar tapado.
export const kg = (n: number): string => conMenos(new Intl.NumberFormat("es-MX", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n));

export const pesoTexto = (n: number): string => (estaOculto() ? PALABRA : kg(n));
export const medidaTexto = (n: number): string => (estaOculto() ? PALABRA : conMenos(new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 }).format(n)));
export const cambioDePeso = (n: number): string => (estaOculto() ? PALABRA : `${n > 0 ? "+" : n < 0 ? "−" : ""}${kg(Math.abs(n))}`);

/** Los últimos registros de una colección del área (los datos tal cual), para dibujos que necesitan día por día. */
export function useRegistros<T = Record<string, unknown>>(area: Area, clave: string, limite = 60): T[] | null {
  const coleccion = coleccionDe(area, clave);
  const l = useAccion<{ registros: { datos: T }[] }>(coleccion ? "nucleo.leer_registros" : null, { coleccion, limite });
  useCambiosDeSalud(l.recargar);
  return l.datos ? l.datos.registros.map((x) => x.datos) : null;
}
