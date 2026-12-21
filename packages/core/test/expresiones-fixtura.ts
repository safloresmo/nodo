import { type Compilacion, type Entorno, type Esquemas, type Fuente, type RegistroExpr, type Resultado, compilarDefiniciones, crearEvaluador } from "../src/expresiones.ts";

export const esquemas = (): Esquemas => ({
  coches: {
    campos: {
      nombre: { tipo: "texto" },
      km: { tipo: "entero" },
      factor: { tipo: "numero" },
      precio: { tipo: "dinero", moneda: "MXN" },
      dolares: { tipo: "dinero", moneda: "USD" },
      monto: { tipo: "dinero", moneda_en: "moneda" },
      moneda: { tipo: "texto" },
      compra: { tipo: "fecha" },
      activo: { tipo: "booleano" },
      dueno: { tipo: "relacion", coleccion: "personas" },
      etiquetas: { tipo: "lista" },
    },
  },
  personas: { campos: { nombre: { tipo: "texto" }, edad: { tipo: "numero" }, jefe: { tipo: "relacion", coleccion: "personas" } } },
  servicios: {
    campos: {
      coche: { tipo: "relacion", coleccion: "coches" },
      fecha: { tipo: "fecha" },
      tipo: { tipo: "texto" },
      costo: { tipo: "dinero", moneda: "MXN" },
      km: { tipo: "entero" },
    },
  },
  viajes: { campos: { origen: { tipo: "relacion", coleccion: "coches" }, destino: { tipo: "relacion", coleccion: "coches" }, km: { tipo: "entero" } } },
});

export type Almacen = Record<string, RegistroExpr[]>;

export const fuenteDe = (a: Almacen): Fuente => ({
  obtener: (col, id) => a[col]?.find((r) => r.id === id),
  hijos: (col, rel, id) => (a[col] ?? []).filter((r) => r.datos[rel] === id),
});

export const HOY = "2026-12-13";

/** Compila `formula` como el campo calculado «r» de `coleccion`, junto a las definiciones extra. */
export function compilar(formula: string, coleccion = "coches", extra: Record<string, Record<string, unknown>> = {}, limites?: Parameters<typeof compilarDefiniciones>[1]): Compilacion {
  const e = esquemas();
  e[coleccion]!.campos.r = { tipo: "calculado", formula };
  for (const [col, campos] of Object.entries(extra)) Object.assign(e[col]!.campos, campos);
  return compilarDefiniciones(e, limites);
}

export interface Caso {
  almacen?: Almacen;
  entorno?: Entorno;
  coleccion?: string;
  extra?: Record<string, Record<string, unknown>>;
}

/** Evalúa la fórmula sobre un registro (datos de `coches` por omisión). */
export function evaluar(formula: string, datos: Record<string, unknown> = {}, caso: Caso = {}): Resultado {
  const col = caso.coleccion ?? "coches";
  const c = compilar(formula, col, caso.extra);
  if (!c.ok) throw new Error(`no compila: ${c.errores.map((e) => e.mensaje).join(" | ")}`);
  const reg: RegistroExpr = { id: "c1", datos };
  const almacen = caso.almacen ?? { [col]: [reg] };
  const ev = crearEvaluador(c, fuenteDe(almacen), caso.entorno ?? { hoy: HOY });
  return ev.evaluar(col, reg, "r");
}
