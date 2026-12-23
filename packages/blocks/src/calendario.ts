import { DomainError, isCalendarDate } from "@nodo/core";
import { z } from "zod";
import { type Rango, diasEntre, sumarDias } from "./calendario-fechas.ts";

export * from "./calendario-fechas.ts";

/** Lo más que se puede pedir de una vez a un calendario: seis semanas de un mes y algo más. */
export const DIAS_MAXIMOS_DE_UN_PEDIDO = 62;

/**
 * El pedido de otro rango a un calendario: «ver_tablero» (de cualquier módulo) lo admite como «calendario» y responde solo ese
 * bloque, con los eventos de esas fechas. Con las mismas reglas de lectura y los mismos topes que el tablero entero.
 */
export const pedidoDeCalendario = z
  .strictObject({
    bloque: z.string().describe("El id del bloque «calendario» del tablero."),
    desde: z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD"),
    hasta: z.string().refine(isCalendarDate, "debe ser una fecha AAAA-MM-DD"),
  })
  .refine((p) => p.hasta >= p.desde, "«hasta» no puede ser antes que «desde»")
  .refine((p) => diasEntre(p.desde, p.hasta) < DIAS_MAXIMOS_DE_UN_PEDIDO, `un pedido abarca a lo más ${DIAS_MAXIMOS_DE_UN_PEDIDO} días`)
  .describe("Otro rango de un calendario: la respuesta trae solo ese bloque, con los eventos de esas fechas (para ir al mes siguiente, por ejemplo).");
export type PedidoDeCalendario = z.output<typeof pedidoDeCalendario>;

/** Los bloques que hay que calcular: todos, o con un pedido de calendario, solo el que se pidió (que debe ser un calendario). */
export function bloquesDelPedido<B extends { id: string; tipo: string }>(bloques: B[], pedido: PedidoDeCalendario | undefined): B[] {
  if (!pedido) return bloques;
  const b = bloques.find((x) => x.id === pedido.bloque);
  if (!b) throw new DomainError("no_existe", `el tablero no tiene un bloque «${pedido.bloque}»: los hay: ${bloques.map((x) => x.id).join(", ")}`);
  if (b.tipo !== "calendario") throw new DomainError("invalido", `el bloque «${pedido.bloque}» es de tipo ${b.tipo}, no un calendario`);
  return [b];
}
/** El rango que se pidió para un bloque, o nada si no es el del pedido. */
export const ventanaDelPedido = (pedido: PedidoDeCalendario | undefined, bloque: string): Rango | undefined => (pedido && pedido.bloque === bloque ? { desde: pedido.desde, hasta: pedido.hasta } : undefined);
