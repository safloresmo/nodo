import { type AvisosDeModulo, type RenglonDeSemana, contraLaAnterior, ventanasDeSemana } from "@nodo/plugin-sdk";
import { type Deseado, comprasPorDia, monedaPrincipal } from "./calculos.ts";
import { leer } from "./leer.ts";

// Lo que «Por comprar» aporta a «Tu semana»: lo que se compró de la lista, con lo que costó en la moneda principal.

export function semanaDeDeseados(deseados: Deseado[], hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const comprados = (a: string, b: string) => deseados.filter((d) => d.estado === "Comprado" && d.comprado_el && d.comprado_el >= a && d.comprado_el <= b).length;
  const ahora = comprados(desde, hasta);
  if (ahora === 0) return [];
  const moneda = monedaPrincipal(deseados);
  const gastado = comprasPorDia(deseados, moneda).filter((p) => p.fecha >= desde && p.fecha <= hasta).reduce((a, p) => a + p.valor, 0);
  const antes = comprados(antesDesde, antesHasta);
  const nota = antes > 0 ? contraLaAnterior(ahora, antes) : undefined;
  // el dinero va solo si es pesos: `dinero` no lleva moneda
  return [{ texto: "Deseos comprados", valor: String(ahora), ...(moneda === "MXN" && gastado > 0 ? { dinero: gastado } : {}), ...(nota ? { nota } : {}) }];
}

export const semanaDeseados: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy }) => semanaDeDeseados((await leer(tx, area)).deseados.map((d) => d.d), hoy);
