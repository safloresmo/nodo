import { cargoVigente, diasEntre, siguienteFecha } from "./calculos.ts";
import type { Datos } from "./leer.ts";

// Cargos que parecen fijos sin estar registrados como tales, y cargos fijos que subieron de precio. Solo lectura:
// nada se crea solo, la persona decide con un botón.

const BASE = "MXN";
const MIN_VECES = 3;
/** Un cargo mensual cae con 27 a 33 días entre uno y otro. */
const SEPARACION = [27, 33] as const;
/** Un cargo cuyo último movimiento es más viejo que esto ya no se repite: se canceló. */
const VIGENCIA = 45;
/** Lo que más puede variar el monto entre cargos del mismo comercio (10 %). */
const VARIACION = 0.1;
/** Lo que sube un cargo fijo para avisarlo (5 %): los recibos variables siempre cambian unos centavos. */
const SUBIDA = 0.05;

export interface CargoRepetido {
  /** El comercio normalizado: la clave para recordar que no es fijo. */
  clave: string;
  /** Cómo se escribió en el último cargo. */
  comercio: string;
  /** El último monto y lo que sería al mes. */
  monto: number;
  veces: number;
  ultima_fecha: string;
  /** La cuenta del último cargo y cuándo tocaría el siguiente: lo que llevaría el cargo fijo. */
  cuenta: string;
  siguiente_fecha: string;
}
export interface SubidaDePrecio {
  recurrente: string;
  nombre: string;
  antes: number;
  ahora: number;
  fecha: string;
}
export interface CargosRepetidos {
  parecen_fijos: CargoRepetido[];
  /** Lo que sumarían al mes (solo pesos). */
  total_mes: number;
  subieron: SubidaDePrecio[];
}

/** El comercio sin mayúsculas, acentos, números ni signos: «NETFLIX.COM 1234» y «Netflix com» son lo mismo. */
export const comercioNormalizado = (texto: string): string =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();

const mismoComercio = (a: string, b: string) => a !== "" && b !== "" && (a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a))));
const cercanos = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * VARIACION;

export function cargosRepetidos(datos: Datos, hoy: string): CargosRepetidos {
  const gastos = datos.movimientos
    .map((m) => m.d)
    .filter((m) => m.clase === "gasto" && m.importe < 0 && m.moneda === BASE)
    .map((m) => ({ clave: comercioNormalizado(m.concepto), concepto: m.concepto, cuenta: m.cuenta, fecha: m.fecha, monto: -m.importe }))
    .filter((m) => m.clave !== "")
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  const porComercio = new Map<string, typeof gastos>();
  for (const g of gastos) porComercio.set(g.clave, [...(porComercio.get(g.clave) ?? []), g]);

  const fijos = datos.recurrentes.map((r) => ({ id: r.id, nombre: r.d.nombre, clave: comercioNormalizado(r.d.nombre), estado: r.d.estado ?? "activo", vigente: cargoVigente(r.d) })).filter((r) => r.estado !== "cancelado");
  const parecen_fijos: CargoRepetido[] = [];
  for (const [clave, lista] of porComercio) {
    const ultimo = lista.at(-1)!;
    if (diasEntre(ultimo.fecha, hoy) > VIGENCIA || fijos.some((r) => mismoComercio(r.clave, clave))) continue;
    // la cadena más reciente: hacia atrás mientras cada cargo caiga a un mes del siguiente y a un monto parecido al último
    let veces = 1;
    for (let i = lista.length - 2; i >= 0; i--) {
      const d = diasEntre(lista[i]!.fecha, lista[i + 1]!.fecha);
      if (d < SEPARACION[0] || d > SEPARACION[1] || !cercanos(lista[i]!.monto, ultimo.monto)) break;
      veces++;
    }
    if (veces >= MIN_VECES) parecen_fijos.push({ clave, comercio: ultimo.concepto, monto: ultimo.monto, veces, ultima_fecha: ultimo.fecha, cuenta: ultimo.cuenta, siguiente_fecha: siguienteFecha(ultimo.fecha, "mensual") });
  }
  parecen_fijos.sort((a, b) => b.monto - a.monto || (a.clave < b.clave ? -1 : 1));

  // un cargo fijo subió si su último cargo real es más caro que el de antes
  const subieron: SubidaDePrecio[] = [];
  for (const r of fijos.filter((x) => x.vigente)) {
    const cargos = gastos.filter((g) => mismoComercio(r.clave, g.clave));
    const [antes, ahora] = [cargos.at(-2), cargos.at(-1)];
    if (antes && ahora && diasEntre(ahora.fecha, hoy) <= VIGENCIA && ahora.monto - antes.monto >= antes.monto * SUBIDA) subieron.push({ recurrente: r.id, nombre: r.nombre, antes: antes.monto, ahora: ahora.monto, fecha: ahora.fecha });
  }
  return { parecen_fijos, total_mes: parecen_fijos.reduce((a, c) => a + c.monto, 0), subieron };
}
