import { type AvisosDeModulo, type RenglonDeSemana, contraLaAnterior, ventanasDeSemana } from "@nodo/plugin-sdk";
import { hechosPorPersona, totalEstimado } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";

// Lo que Casa aporta a «Tu semana»: los quehaceres hechos en la casa (de quien sea) y lo que se compró del súper.

const total = (por: Record<string, number>): number => Object.values(por).reduce((a, n) => a + n, 0);

export function semanaDeCasa(datos: Pick<Datos, "hechos" | "super" | "superArchivados">, hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const salida: RenglonDeSemana[] = [];
  const hechos = datos.hechos.map((h) => h.d).filter((h) => h.fecha <= hasta);
  const ahora = total(hechosPorPersona(hechos, desde));
  const antes = total(hechosPorPersona(hechos, antesDesde)) - ahora;
  if (ahora > 0) salida.push({ texto: "Quehaceres hechos", valor: String(ahora), ...nota(ahora, antes) });

  const compras = [...datos.super.map((p) => p.d), ...datos.superArchivados].filter((p) => p.comprado_el);
  const entre = (a: string, b: string) => compras.filter((p) => p.comprado_el! >= a && p.comprado_el! <= b);
  const compradas = entre(desde, hasta);
  if (compradas.length > 0) {
    const { total: gastado } = totalEstimado(compradas);
    salida.push({ texto: "Compras del súper", valor: `${compradas.length} ${compradas.length === 1 ? "producto" : "productos"}`, ...(gastado > 0 ? { dinero: gastado } : {}), ...nota(compradas.length, entre(antesDesde, antesHasta).length) });
  }
  return salida;
}

const nota = (ahora: number, antes: number) => {
  const n = antes > 0 ? contraLaAnterior(ahora, antes) : undefined;
  return n ? { nota: n } : {};
};

export const semanaCasa: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy }) => semanaDeCasa(await leer(tx, area), hoy);
