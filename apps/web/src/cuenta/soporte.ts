import { useEffect } from "react";
import { type Lectura, useAccion } from "../lib/api.ts";

export interface Concesion {
  concesion: string;
  concedida_por: string;
  espacio: string | null;
  espacio_id: string | null;
  area: string | null;
  area_id: string | null;
  nota: string | null;
  concedida: string;
  vence: string;
  revocada: string | null;
  vigente: boolean;
}
export interface SesionDeSoporte {
  sesion: string;
  espacio: string;
  espacio_id: string;
  area: string | null;
  area_id: string | null;
  operador: string;
  motivo: string;
  abierta: string;
  vence: string;
  cerrada: string | null;
  cerrada_por: "operador" | "dueno" | null;
  vigente: boolean;
  lecturas: number;
  acciones: { accion: string; veces: number }[];
}
export interface Soporte {
  concesiones: Concesion[];
  sesiones: SesionDeSoporte[];
}

/** Para que la franja y las listas se enteren al instante de que se abrió, cerró o revocó algo. */
export const AVISO_DE_SOPORTE = "nodo-soporte";
export const cambioDeSoporte = (): void => void window.dispatchEvent(new Event(AVISO_DE_SOPORTE));

/** Lo de soporte que le toca a esta persona; se vuelve a leer cuando algo cambia y cada `cadaMs`, si se pide. */
export function useSoporte(activo = true, cadaMs?: number): Lectura<Soporte> {
  const lectura = useAccion<Soporte>(activo ? "nucleo.listar_soporte" : null, {});
  const { recargar } = lectura;
  useEffect(() => {
    if (!activo) return;
    window.addEventListener(AVISO_DE_SOPORTE, recargar);
    const reloj = cadaMs ? setInterval(recargar, cadaMs) : undefined;
    return () => {
      window.removeEventListener(AVISO_DE_SOPORTE, recargar);
      clearInterval(reloj);
    };
  }, [activo, cadaMs, recargar]);
  return lectura;
}

const ACCIONES: Record<string, string> = {
  "nucleo.leer_registros": "leer registros",
  "nucleo.listar_areas": "ver las áreas",
  "nucleo.listar_colecciones": "ver las colecciones",
  "nucleo.describir_coleccion": "ver la estructura de una colección",
  "nucleo.listar_tableros": "ver la lista de tableros",
  "nucleo.ver_tablero": "ver un tablero",
  "nucleo.leer_notas": "leer notas",
  "nucleo.buscar": "buscar",
  "nucleo.listar_soporte": "consultar el acceso de soporte",
  "nucleo.quien_soy": "consultar su propia sesión",
};
export const nombreDeAccion = (id: string): string => ACCIONES[id] ?? id.replace(/^[a-z]+\./, "").replaceAll("_", " ");

export const queSeVe = (x: { espacio: string | null; area: string | null }): string => (x.area ? `el área «${x.area}» de ${x.espacio}` : x.espacio ? `el espacio «${x.espacio}»` : "todo lo suyo");

export const HORAS_DE_ACCESO = [
  { horas: 1, texto: "1 hora" },
  { horas: 4, texto: "4 horas" },
  { horas: 24, texto: "24 horas" },
  { horas: 72, texto: "3 días" },
  { horas: 168, texto: "7 días (el máximo)" },
];
