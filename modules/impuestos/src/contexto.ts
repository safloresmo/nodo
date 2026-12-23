import type { ActionContext } from "@nodo/plugin-sdk";
import { type Entrada, estimar, perfilVigente } from "./calculos.ts";
import { type Datos, hoyDe, leer } from "./leer.ts";
import { leerOrigen } from "./origen.ts";

/** Una escritura a la vez por área: lo que revisa «no está repetido» no se cruza con otra llamada. */
export const candado = (ctx: ActionContext, areaId: string) => ctx.tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`impuestos:${areaId}`]);

export async function ahora(ctx: ActionContext, areaId: string, ejercicioPedido?: number, hoyPedido?: string) {
  const datos = await leer(ctx.tx, areaId);
  const hoy = hoyPedido ?? (await hoyDe(ctx.tx));
  const ej = ejercicioPedido ?? Number(hoy.slice(0, 4));
  const perfil = perfilVigente(datos.perfiles, ej);
  const origen = await leerOrigen(ctx.tx, datos, ej, { finanzas: perfil?.d.area_finanzas ?? null, trabajo: perfil?.d.area_trabajo ?? null });
  return { datos, hoy, ejercicio: ej, origen, anterior: await acumulableAnterior(ctx.tx, datos, ej) };
}


/**
 * Lo acumulable del ejercicio anterior, solo si algún tope de este ejercicio se mide sobre él (los donativos) y solo si ese año es
 * calculable; null si no se pide o no se sabe. Se estima el año anterior sin deducciones ni topes: lo acumulable no depende de ellos.
 */
export async function acumulableAnterior(tx: ActionContext["tx"], datos: Datos, ejercicio: number): Promise<number | null> {
  if (!datos.parametros.some((p) => p.d.ejercicio === ejercicio && p.d.sobre === "acumulable_anterior")) return null;
  const antes = ejercicio - 1;
  const perfil = perfilVigente(datos.perfiles, antes);
  const origen = await leerOrigen(tx, datos, antes, { finanzas: perfil?.d.area_finanzas ?? null, trabajo: perfil?.d.area_trabajo ?? null });
  const sinTopes: Entrada["datos"] = { ...datos, deducciones: [], pagos: [], parametros: datos.parametros.filter((p) => p.d.clase !== "tope_global" && p.d.clase !== "tope_de_tipo") };
  const e = estimar({ ejercicio: antes, datos: sinTopes, lineas: origen.lineas, retiro: null, umaDeFinanzas: origen.uma_de_finanzas, faltanDelOrigen: origen.faltan, avisosDelOrigen: origen.avisos });
  return e.calculable ? (e.pasos.find((p) => p.clave === "acumulable")?.monto ?? null) : null;
}
