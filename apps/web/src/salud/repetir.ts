import { useEffect, useState } from "react";
import { leer } from "../lib/api.ts";
import { type Area } from "../marco/areas.tsx";
import { normalizar } from "../paleta/contexto.ts";
import { coleccionDe } from "./datos.ts";

/** Un entrenamiento ya hecho, como punto de partida para otro: solo lo que se puede repetir (nada de notas, minutos, esfuerzo ni ids). */
export interface Plantilla {
  registro: string;
  fecha: string;
  actividad: string;
  tipo: string;
  ejercicios: { nombre: string; series: { peso: string; reps: string }[] }[];
}

interface Pagina<T> {
  registros: { registro: string; datos: T }[];
  siguiente: string | null;
}

async function varias<T>(coleccion: string, campos: string[], paginas: number): Promise<{ registro: string; datos: T }[]> {
  const todas: { registro: string; datos: T }[] = [];
  let siguiente: string | null = null;
  for (let i = 0; i < paginas; i++) {
    const p: Pagina<T> = await leer<Pagina<T>>("nucleo.leer_registros", { coleccion, campos, limite: 100, ...(siguiente ? { siguiente } : {}) });
    todas.push(...p.registros);
    if (!p.siguiente) break;
    siguiente = p.siguiente;
  }
  return todas;
}

/** Los entrenamientos recientes con sus ejercicios y series, del más nuevo al más viejo; null mientras se leen, y vacío si no hay conexión. */
export function useRepetibles(area: Area): Plantilla[] | null {
  const [lista, setLista] = useState<Plantilla[] | null>(null);
  const en = coleccionDe(area, "entrenos");
  const ej = coleccionDe(area, "ejercicios");
  const se = coleccionDe(area, "series");
  useEffect(() => {
    let vivo = true;
    if (!en || !ej || !se) {
      setLista([]);
      return;
    }
    void (async () => {
      const [a, b, c] = await Promise.all([
        varias<{ fecha?: string; actividad?: string; tipo?: string | null }>(en, ["fecha", "actividad", "tipo"], 1),
        varias<{ entreno?: string; orden?: number; nombre?: string }>(ej, ["entreno", "orden", "nombre"], 2),
        varias<{ ejercicio?: string; orden?: number; peso_kg?: number | null; repeticiones?: number | null }>(se, ["ejercicio", "orden", "peso_kg", "repeticiones"], 4),
      ]);
      const series = new Map<string, { orden: number; peso: string; reps: string }[]>();
      for (const s of c) {
        const f = { orden: s.datos.orden ?? 0, peso: s.datos.peso_kg ? String(s.datos.peso_kg) : "", reps: s.datos.repeticiones != null ? String(s.datos.repeticiones) : "" };
        series.set(s.datos.ejercicio ?? "", [...(series.get(s.datos.ejercicio ?? "") ?? []), f]);
      }
      const porEntreno = new Map<string, { orden: number; nombre: string; series: { peso: string; reps: string }[] }[]>();
      for (const x of b) {
        if (!x.datos.entreno || !x.datos.nombre?.trim()) continue;
        const propias = (series.get(x.registro) ?? []).sort((p, q) => p.orden - q.orden).map(({ peso, reps }) => ({ peso, reps }));
        porEntreno.set(x.datos.entreno, [...(porEntreno.get(x.datos.entreno) ?? []), { orden: x.datos.orden ?? 0, nombre: x.datos.nombre.trim(), series: propias }]);
      }
      const plantillas = a
        .filter((r) => r.datos.actividad?.trim() && r.datos.fecha)
        .map((r) => ({
          registro: r.registro,
          fecha: r.datos.fecha!,
          actividad: r.datos.actividad!.trim(),
          tipo: r.datos.tipo ?? "Otro",
          ejercicios: (porEntreno.get(r.registro) ?? []).sort((p, q) => p.orden - q.orden).map(({ nombre, series: s }) => ({ nombre, series: s })),
        }))
        .sort((p, q) => q.fecha.localeCompare(p.fecha) || q.registro.localeCompare(p.registro));
      if (vivo) setLista(plantillas);
    })().catch(() => vivo && setLista([]));
    return () => {
      vivo = false;
    };
  }, [en, ej, se]);
  return lista;
}

/** Los 3 más recientes de actividades distintas (sin acentos ni mayúsculas). */
export function ultimosDistintos(lista: Plantilla[], n = 3): Plantilla[] {
  const vistas = new Set<string>();
  const salida: Plantilla[] = [];
  for (const p of lista) {
    const k = normalizar(p.actividad);
    if (vistas.has(k)) continue;
    vistas.add(k);
    salida.push(p);
    if (salida.length === n) break;
  }
  return salida;
}
