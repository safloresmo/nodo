import type { AvisosDeModulo, RenglonDeSemana } from "@nodo/plugin-sdk";
import { ventanasDeSemana } from "@nodo/plugin-sdk";
import { costoDelPeriodo, kmDelPeriodo, lecturasDeKm } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";
import { dinero, monedaPrincipal } from "./resumen.ts";

// Lo que Auto aporta a «Tu semana»: los kilómetros de los últimos 7 días y lo gastado en los autos, contra los 7 anteriores.

export function semanaDeAuto(datos: Datos, hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const cargas = datos.cargas.map((r) => r.d);
  const gastos = datos.gastos.map((r) => r.d);
  const servicios = datos.servicios.map((r) => r.d);
  const moneda = monedaPrincipal(datos);
  const kms = (a: string, b: string) => {
    const por = datos.autos.map((x) => kmDelPeriodo(lecturasDeKm(x.id, cargas, gastos, servicios), a, b).km);
    return por.some((k) => k !== null) ? por.reduce<number>((s, k) => s + (k ?? 0), 0) : null;
  };
  const gastado = (a: string, b: string) => datos.autos.filter((x) => x.d.moneda === moneda).reduce((s, x) => s + costoDelPeriodo(x.d, cargas, gastos, a, b).total, 0);
  const renglones: RenglonDeSemana[] = [];
  const km = kms(desde, hasta);
  const kmAntes = kms(antesDesde, antesHasta);
  if (km !== null && km > 0) {
    const dif = kmAntes === null ? 0 : km - kmAntes;
    renglones.push({ texto: "Kilómetros", valor: `${km.toLocaleString("es-MX")} km`, ...(kmAntes === null ? {} : { nota: dif === 0 ? "Igual que la semana anterior" : `${Math.abs(dif).toLocaleString("es-MX")} km ${dif > 0 ? "más" : "menos"} que la semana anterior` }) });
  }
  const ahora = gastado(desde, hasta);
  if (ahora > 0) {
    const antes = gastado(antesDesde, antesHasta);
    // el dinero va solo si es pesos: `dinero` no lleva moneda
    renglones.push(moneda === "MXN" ? { texto: "Gasto en tus autos", dinero: ahora, antes } : { texto: "Gasto en tus autos", valor: dinero(ahora, moneda) });
  }
  return renglones;
}

export const semanaAuto: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy }) => semanaDeAuto(await leer(tx, area), hoy);
