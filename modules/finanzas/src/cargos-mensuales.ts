import type { AvisosDeModulo } from "@nodo/plugin-sdk";
import { cargoVigente } from "./calculos.ts";
import { VECES_POR_ANIO } from "./costo-de-fijos.ts";
import { leer } from "./leer.ts";

// Lo que cuesta al mes cada cargo fijo vigente en pesos, para que «Ver y jugar» lo reparta entre las horas de su plataforma. Solo lee.
export const cargosMensualesFinanzas: NonNullable<AvisosDeModulo["cargosMensuales"]> = async ({ tx, area }) => {
  const { recurrentes } = await leer(tx, area);
  return recurrentes
    .filter((r) => cargoVigente(r.d) && (r.d.moneda ?? "MXN") === "MXN" && Number.isInteger(r.d.monto) && (r.d.monto ?? 0) > 0)
    .map((r) => ({ nombre: r.d.nombre, mes: Math.round((r.d.monto! * (VECES_POR_ANIO[(r.d.frecuencia ?? "mensual") as keyof typeof VECES_POR_ANIO] ?? 12)) / 12) }));
};
