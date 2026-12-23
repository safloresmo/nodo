// Los cálculos de «Por comprar»: cuánto suma lo pendiente, qué bajó de precio, cuánto falta ahorrar y qué cabe en el presupuesto. Puros:
// no tocan base, red ni reloj (la fecha de hoy llega como argumento) y el dinero va en centavos enteros, por moneda.

// ---------- fechas ----------

const dia = (f: string) => Date.parse(`${f}T00:00:00Z`);
export const sumarDias = (fecha: string, n: number): string => new Date(dia(fecha) + n * 86_400_000).toISOString().slice(0, 10);
/** Días de `a` menos días de `b`: positivo si `a` es posterior. */
export const diasEntre = (a: string, b: string): number => Math.round((dia(a) - dia(b)) / 86_400_000);

// ---------- lo que leen los cálculos ----------

export type Estado = "Deseado" | "Apartado" | "Comprado" | "Descartado";

export interface Deseado {
  id: string;
  cosa: string;
  /** Centavos; null si aún no se sabe cuánto cuesta. */
  precio: number | null;
  normal: number | null;
  moneda: string;
  tienda: string | null;
  prioridad: string | null;
  revisado: string | null;
  enlace: string | null;
  /** Dirección de la foto; solo importa si hay una (la imagen la sirve Nodo). */
  foto?: string | null;
  estado: Estado;
  para: string | null;
  cuando: string | null;
  /** Centavos que ya se apartaron para comprarlo. */
  ahorrado: number | null;
  /** Centavos: avisar si el precio baja a esto o menos. */
  objetivo?: number | null;
  precio_pagado: number | null;
  comprado_el: string | null;
}
export interface PrecioVisto {
  id: string;
  deseado: string;
  fecha: string;
  precio: number;
  moneda: string;
  tienda: string | null;
}
export interface Presupuesto {
  id: string;
  desde: string;
  monto: number;
  moneda: string;
}

/** Los dos estados en que algo sigue por comprar. */
export const esPendiente = (d: Pick<Deseado, "estado">): boolean => d.estado === "Deseado" || d.estado === "Apartado";

/** Cuántos días vale una revisión de precio antes de decir «sin confirmar». */
export const CADUCIDAD_DIAS = 30;
/** Cuántos días atrás cuenta una baja como reciente. */
export const VENTANA_DE_BAJAS = 30;

const RANGO: Record<string, number> = { Alta: 0, Media: 1, Baja: 2 };
export const rangoDe = (p: string | null): number => (p && p in RANGO ? RANGO[p]! : 3);
const porNombre = (a: string, b: string) => a.localeCompare(b, "es");

/** Lo pendiente, lo más querido primero y, a igual prioridad, lo más barato (cada moneda por separado: 300 dólares no son más baratos que 400 pesos). */
export function ordenPendientes<T extends Pick<Deseado, "prioridad" | "precio" | "cosa"> & { moneda?: string }>(lista: T[]): T[] {
  return [...lista].sort((a, b) => rangoDe(a.prioridad) - rangoDe(b.prioridad) || (a.moneda ?? "").localeCompare(b.moneda ?? "") || (a.precio ?? Infinity) - (b.precio ?? Infinity) || porNombre(a.cosa, b.cosa));
}

// ---------- precio ----------

/** Descuento contra el precio normal, en por ciento con un decimal; null si no hay un normal mayor que el precio. */
export function descuento(d: Pick<Deseado, "precio" | "normal">): number | null {
  if (d.precio === null || d.normal === null || d.normal <= 0 || d.precio >= d.normal) return null;
  return Math.round(((d.normal - d.precio) / d.normal) * 1000) / 10;
}

/** Los días desde que se revisó el precio; null si nunca. */
export const diasDesdeRevision = (d: Pick<Deseado, "revisado">, hoy: string): number | null => (d.revisado ? diasEntre(hoy, d.revisado) : null);

/** «Precio sin confirmar»: tiene precio y su última revisión es más vieja que la caducidad, o nunca se revisó. Sin precio no hay qué confirmar. */
export function precioSinConfirmar(d: Pick<Deseado, "precio" | "revisado">, hoy: string, caducidad = CADUCIDAD_DIAS): boolean {
  if (d.precio === null) return false;
  const dias = diasDesdeRevision(d, hoy);
  return dias === null || dias > caducidad;
}

/** Un deseo pendiente cuyo precio actual ya llegó a su objetivo (o está por debajo). */
export const llegoAlObjetivo = (d: Pick<Deseado, "estado" | "precio" | "objetivo">): boolean => esPendiente(d) && d.objetivo != null && d.precio !== null && d.precio <= d.objetivo;

// ---------- seguimiento de precio ----------

const ordenDePrecios = (a: PrecioVisto, b: PrecioVisto) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id);

export interface Bajada {
  deseado: string;
  tienda: string | null;
  /** Centavos del precio anterior y del actual en esa tienda. */
  antes: number;
  ahora: number;
  baja: number;
  /** Por ciento con un decimal. */
  pct: number;
  fecha: string;
  /** El precio de ahora es el más bajo que se ha visto en cualquier tienda. */
  minimo_historico: boolean;
}

/**
 * Lo que bajó: por cada deseo pendiente y cada tienda, el último precio visto contra el anterior de esa misma tienda; cuenta si
 * bajó y se vio hace `ventana` días o menos. De cada deseo, la baja mayor. No compara tiendas entre sí ni monedas distintas.
 */
export function bajadas(deseados: Deseado[], precios: PrecioVisto[], hoy: string, ventana = VENTANA_DE_BAJAS): Bajada[] {
  const salida: Bajada[] = [];
  for (const d of deseados.filter(esPendiente)) {
    const suyos = precios.filter((p) => p.deseado === d.id && p.moneda === d.moneda).sort(ordenDePrecios);
    const minimo = Math.min(...suyos.map((p) => p.precio));
    const porTienda = new Map<string, PrecioVisto[]>();
    for (const p of suyos) porTienda.set(p.tienda ?? "", [...(porTienda.get(p.tienda ?? "") ?? []), p]);
    let mejor: Bajada | null = null;
    for (const lista of porTienda.values()) {
      if (lista.length < 2) continue;
      const ultimo = lista.at(-1)!;
      const antes = lista.at(-2)!;
      if (ultimo.precio >= antes.precio || diasEntre(hoy, ultimo.fecha) > ventana) continue;
      const b: Bajada = { deseado: d.id, tienda: ultimo.tienda, antes: antes.precio, ahora: ultimo.precio, baja: antes.precio - ultimo.precio, pct: Math.round(((antes.precio - ultimo.precio) / antes.precio) * 1000) / 10, fecha: ultimo.fecha, minimo_historico: ultimo.precio <= minimo };
      if (!mejor || b.pct > mejor.pct) mejor = b;
    }
    if (mejor) salida.push(mejor);
  }
  return salida.sort((a, b) => b.pct - a.pct);
}

/** El precio más bajo visto cada día (si hubo varias tiendas), para dibujar cómo se movió. */
export function serieDePrecio(precios: PrecioVisto[], deseado: string): { fecha: string; valor: number }[] {
  const porDia = new Map<string, number>();
  for (const p of precios.filter((x) => x.deseado === deseado)) porDia.set(p.fecha, Math.min(porDia.get(p.fecha) ?? Infinity, p.precio));
  return [...porDia].sort(([a], [b]) => a.localeCompare(b)).map(([fecha, valor]) => ({ fecha, valor }));
}

/** El deseo del que más precios se han anotado (a igual cuenta, el más querido): el que muestra la gráfica de precio. */
export function masSeguido(deseados: Deseado[], precios: PrecioVisto[]): Deseado | null {
  const cuenta = (d: Deseado) => precios.filter((p) => p.deseado === d.id).length;
  return [...deseados.filter((d) => cuenta(d) > 0)].sort((a, b) => cuenta(b) - cuenta(a) || rangoDe(a.prioridad) - rangoDe(b.prioridad) || porNombre(a.cosa, b.cosa))[0] ?? null;
}

// ---------- lo pendiente ----------

export interface PorPrioridad {
  prioridad: string;
  n: number;
  /** Centavos de lo que tiene precio. */
  total: number;
  sin_precio: number;
}
export interface Pendiente {
  n: number;
  con_precio: number;
  sin_precio: number;
  /** Centavos que costaría comprar todo lo pendiente que tiene precio. */
  total: number;
  por_prioridad: PorPrioridad[];
}

/** Lo pendiente de una moneda: cuántos y cuánto suman, entero y por prioridad (las tres siempre, y «Sin prioridad» si hace falta). */
export function pendiente(deseados: Deseado[], moneda: string): Pendiente {
  const suyos = deseados.filter((d) => esPendiente(d) && d.moneda === moneda);
  const grupo = (prioridad: string, de: Deseado[]): PorPrioridad => ({ prioridad, n: de.length, total: de.reduce((a, d) => a + (d.precio ?? 0), 0), sin_precio: de.filter((d) => d.precio === null).length });
  const por = ["Alta", "Media", "Baja"].map((p) => grupo(p, suyos.filter((d) => d.prioridad === p)));
  const sin = suyos.filter((d) => rangoDe(d.prioridad) === 3);
  return {
    n: suyos.length,
    con_precio: suyos.filter((d) => d.precio !== null).length,
    sin_precio: suyos.filter((d) => d.precio === null).length,
    total: suyos.reduce((a, d) => a + (d.precio ?? 0), 0),
    por_prioridad: sin.length ? [...por, grupo("Sin prioridad", sin)] : por,
  };
}

// ---------- ahorro y presupuesto ----------

/** Lo que falta apartar para un deseo: su precio menos lo apartado, sin bajar de cero. Null si no tiene precio. */
export const falta = (d: Pick<Deseado, "precio" | "ahorrado">): number | null => (d.precio === null ? null : Math.max(0, d.precio - Math.min(d.ahorrado ?? 0, d.precio)));

/** El presupuesto mensual que rige hoy: el de la fecha `desde` más reciente que ya llegó, en esa moneda. */
export function presupuestoVigente(presupuestos: Presupuesto[], moneda: string, hoy: string): Presupuesto | null {
  return presupuestos.filter((p) => p.moneda === moneda && p.desde <= hoy).sort((a, b) => b.desde.localeCompare(a.desde))[0] ?? null;
}

export interface Ahorro {
  /** Centavos de lo pendiente que tiene precio. */
  total: number;
  /** Lo ya apartado (sin pasarse del precio de cada deseo). */
  ahorrado: number;
  falta: number;
  /** Lo pendiente cuyo precio ya está completo. */
  listos: string[];
  presupuesto: {
    mensual: number;
    /** Lo gastado en compras de este mes, a su precio pagado (o al precio si no se anotó). */
    gastado_mes: number;
    restante_mes: number;
    /** Cuántos meses de presupuesto cubren lo que falta, redondeado hacia arriba; 0 si nada falta. */
    meses_para_cubrir: number;
    /** Lo pendiente que aún falta apartar y cabe en lo que queda del mes, lo más querido primero. */
    cabe_este_mes: string[];
  } | null;
}

export function ahorro(deseados: Deseado[], presupuestos: Presupuesto[], moneda: string, hoy: string): Ahorro {
  const pend = ordenPendientes(deseados.filter((d) => esPendiente(d) && d.moneda === moneda && d.precio !== null));
  const faltas = pend.map((d) => ({ d, falta: falta(d)! }));
  const totalFalta = faltas.reduce((a, x) => a + x.falta, 0);
  const vigente = presupuestoVigente(presupuestos, moneda, hoy);
  const mes = hoy.slice(0, 7);
  const gastado = deseados.filter((d) => d.moneda === moneda && d.estado === "Comprado" && (d.comprado_el ?? "").slice(0, 7) === mes).reduce((a, d) => a + (d.precio_pagado ?? d.precio ?? 0), 0);
  const restante = vigente ? vigente.monto - gastado : 0;
  return {
    total: pend.reduce((a, d) => a + d.precio!, 0),
    ahorrado: pend.reduce((a, d) => a + Math.min(d.ahorrado ?? 0, d.precio!), 0),
    falta: totalFalta,
    listos: faltas.filter((x) => x.falta === 0).map((x) => x.d.cosa),
    presupuesto: vigente
      ? { mensual: vigente.monto, gastado_mes: gastado, restante_mes: restante, meses_para_cubrir: totalFalta === 0 ? 0 : Math.ceil(totalFalta / vigente.monto), cabe_este_mes: faltas.filter((x) => x.falta > 0 && x.falta <= restante).map((x) => x.d.cosa) }
      : null,
  };
}

/** Lo comprado, mes a mes, a su precio pagado (o al precio): la serie de lo que se ha ido gastando. */
export function comprasPorDia(deseados: Deseado[], moneda: string): { fecha: string; valor: number }[] {
  const por = new Map<string, number>();
  for (const d of deseados) if (d.estado === "Comprado" && d.moneda === moneda && d.comprado_el) por.set(d.comprado_el, (por.get(d.comprado_el) ?? 0) + (d.precio_pagado ?? d.precio ?? 0));
  return [...por].sort(([a], [b]) => a.localeCompare(b)).map(([fecha, valor]) => ({ fecha, valor }));
}

/** La moneda que se muestra por omisión: MXN si hay algo en ella; si no, la que más deseos tiene. */
export function monedaPrincipal(deseados: Deseado[]): string {
  const cuenta = new Map<string, number>();
  for (const d of deseados) cuenta.set(d.moneda, (cuenta.get(d.moneda) ?? 0) + 1);
  if (!cuenta.size || cuenta.has("MXN")) return "MXN";
  return [...cuenta].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
}
