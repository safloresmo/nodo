import { DomainError } from "@nodo/core";
import { z } from "zod";
import { centavos, monto, porcentaje, porciento } from "./comun.ts";

// Las filas de una tabla (la tarifa anual o la de un régimen) como llegan de quien las carga y como se guardan.

export const tramoEntrada = z.strictObject({
  limite_inferior: monto.describe("Desde cuántos pesos rige esta fila (0 o 0.01 la primera)."),
  cuota_fija: z.union([z.string(), z.number()]).describe("La cuota fija de la fila, en pesos (0 si no tiene)."),
  porcentaje: porcentaje.describe("El por ciento de la fila, de 0 a 100 con a lo más 4 decimales."),
});
export type TramoEntrada = z.infer<typeof tramoEntrada>;
export const tablaEntrada = z.array(tramoEntrada).min(1).max(60);

export interface FilaGuardada {
  orden: number;
  limite_inferior: number;
  cuota_fija: number;
  porcentaje: number;
}

/** Las filas en centavos y en orden; la primera cubre desde cero y ningún límite se repite, para que cualquier base tenga fila. */
export function filasDe(tramos: TramoEntrada[], que: string): FilaGuardada[] {
  const filas = tramos
    .map((t) => ({ limite_inferior: centavos(t.limite_inferior, `${que}: limite_inferior`, true), cuota_fija: centavos(t.cuota_fija, `${que}: cuota_fija`, true), porcentaje: porciento(t.porcentaje, `${que}: porcentaje`) }))
    .sort((a, b) => a.limite_inferior - b.limite_inferior);
  if (filas[0]!.limite_inferior > 1) throw new DomainError("invalido", `${que}: la primera fila debe empezar en 0 o 0.01 para que cualquier base tenga fila`);
  for (let i = 1; i < filas.length; i++) if (filas[i]!.limite_inferior === filas[i - 1]!.limite_inferior) throw new DomainError("invalido", `${que}: dos filas empiezan en el mismo límite inferior`);
  return filas.map((f, i) => ({ orden: i + 1, ...f }));
}
