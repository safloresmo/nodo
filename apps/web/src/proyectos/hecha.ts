import { ErrorDeAccion, accion } from "../lib/api.ts";
import type { useAviso } from "../ui/Aviso.tsx";

const MOTIVO = "desde Proyectos";
export const REPETICIONES = ["Cada semana", "Cada dos semanas", "Cada mes", "Cada año"] as const;

/** «22 de enero» */
export const diaYMes = (iso: string): string => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Hacer una tarea de Proyectos, siempre por `hacer_tarea` (la que se repite crea ahí su siguiente), y decirlo con «Deshacer». No lanza: avisa. */
export async function hacerTarea(area: string, t: { tarea: string; version: number; que: string }, avisar: ReturnType<typeof useAviso>, alCambiar: () => void): Promise<void> {
  try {
    const r = await accion<{ ya_estaba: boolean; avance_real: number | null; desbloquea: string[]; siguiente: string | null; lote: string | null }>("proyectos.hacer_tarea", { area, tarea: t.tarea, version: t.version, motivo: MOTIVO });
    const sigue = r.desbloquea.length ? `; ya puede seguir «${r.desbloquea[0]}»` : "";
    const texto = r.ya_estaba ? "Ya estaba hecha" : r.siguiente ? `Hecha. La siguiente es el ${diaYMes(r.siguiente)}` : `«${t.que}» hecha${r.avance_real === null ? "" : `; el proyecto va en ${r.avance_real} %`}${sigue}`;
    avisar(texto, r.lote && !r.ya_estaba ? () => void deshacer(r.lote!) : undefined);
  } catch (e) {
    avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
  }

  async function deshacer(lote: string) {
    try {
      await accion("nucleo.deshacer_carga", { lote, motivo: "deshecho desde Proyectos" });
      avisar(`«${t.que}» vuelve a estar por hacer`);
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo deshacer.");
    } finally {
      alCambiar();
    }
  }
}
