import { accion } from "./api.ts";

export type Respuesta = { t: "sin_llave" } | { t: "error" } | { t: "ok"; contenido: unknown };

/** Llama una operación de un servicio externo con la llave que la persona pegó en Integraciones. */
export async function consultarServicio(servicio: string, operacion: string, parametros: Record<string, unknown>): Promise<Respuesta> {
  try {
    const d = await accion<{ conexiones: { conexion: string; servicio: string }[] }>("nucleo.apis_disponibles", {});
    const c = d.conexiones.find((x) => x.servicio === servicio);
    if (!c) return { t: "sin_llave" };
    const r = await accion<{ ok: boolean; contenido: unknown }>("nucleo.usar_api", { conexion: c.conexion, operacion, parametros });
    return r.ok ? { t: "ok", contenido: r.contenido } : { t: "error" };
  } catch {
    return { t: "error" };
  }
}
