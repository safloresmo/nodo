import { type AvisosDeModulo, type RenglonDeSemana, ventanasDeSemana } from "@nodo/plugin-sdk";
import type { Mov } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";
import { gastoPorDia, ingresoPorDia } from "./series.ts";

// Lo que Finanzas aporta a «Tu semana»: lo gastado y lo ingresado en pesos (con las mismas cuentas que las gráficas del tablero:
// sin traspasos ni pagos de tarjeta, y el apoyo familiar no es ingreso) y la categoría donde más se gastó.

const suma = (puntos: { valor: number }[]): number => puntos.reduce((a, p) => a + p.valor, 0);

export function semanaDeFinanzas(movs: Mov[], categorias: { id: string; nombre: string }[], hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const salida: RenglonDeSemana[] = [];
  const gasto = suma(gastoPorDia(movs, desde, hasta));
  const gastoAntes = suma(gastoPorDia(movs, antesDesde, antesHasta));
  if (gasto > 0) salida.push({ texto: "Gastado", dinero: gasto, ...(gastoAntes > 0 ? { antes: gastoAntes } : {}) });
  const ingreso = suma(ingresoPorDia(movs, desde, hasta));
  const ingresoAntes = suma(ingresoPorDia(movs, antesDesde, antesHasta));
  if (ingreso > 0) salida.push({ texto: "Ingresado", dinero: ingreso, ...(ingresoAntes > 0 ? { antes: ingresoAntes } : {}) });
  // el gasto por categoría con la misma definición que `gastoPorDia`, pero partido por categoría
  const por = new Map<string | null, number>();
  for (const m of movs) {
    if (m.moneda !== "MXN" || m.fecha < desde || m.fecha > hasta || !["gasto", "compra_meses", "reembolso"].includes(m.clase)) continue;
    por.set(m.categoria ?? null, (por.get(m.categoria ?? null) ?? 0) - m.importe);
  }
  // lo sin categoría no dice nada que «Gastado» no diga
  const [top] = [...por].filter(([id]) => id !== null).sort((a, b) => b[1] - a[1]);
  const nombre = categorias.find((c) => c.id === top?.[0])?.nombre;
  if (top && top[1] > 0 && nombre) salida.push({ texto: `Donde más gastaste: ${nombre}`, dinero: top[1] });
  return salida;
}

export const semanaFinanzas: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy }) => {
  const datos: Datos = await leer(tx, area);
  return semanaDeFinanzas(datos.movimientos.map((m) => m.d), datos.categorias.map((c) => ({ id: c.id, nombre: c.d.nombre })), hoy);
};
