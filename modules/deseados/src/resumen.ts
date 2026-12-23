import type { Summaries, SummarySource } from "@nodo/blocks";
import { centsToPesos } from "@nodo/core";
import {
  type Ahorro,
  type Bajada,
  type Deseado,
  type Pendiente,
  CADUCIDAD_DIAS,
  ahorro,
  bajadas,
  comprasPorDia,
  descuento,
  diasDesdeRevision,
  esPendiente,
  falta,
  llegoAlObjetivo,
  masSeguido,
  monedaPrincipal,
  ordenPendientes,
  pendiente,
  precioSinConfirmar,
  serieDePrecio,
} from "./calculos.ts";
import { type Datos, nombreDeDeseado } from "./leer.ts";

// Lo que la página muestra, ya calculado: es el mismo resumen para los bloques del tablero y para los agentes. Todo en
// centavos; las acciones lo pasan a pesos (`enPesos`). El dinero de monedas distintas nunca se suma: cada moneda tiene lo suyo.

export const dinero = (centavos: number, moneda = "MXN"): string => `${centavos < 0 ? "−" : ""}$${(Math.abs(centavos) / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;

export interface FilaDeDeseado {
  deseado: string;
  version: number;
  cosa: string;
  estado: string;
  prioridad: string | null;
  precio: number | null;
  normal: number | null;
  moneda: string;
  /** Por ciento contra el precio normal, con un decimal. */
  descuento: number | null;
  /** Centavos del precio al que quiere que se le avise; null si no puso. */
  objetivo: number | null;
  llego_al_objetivo: boolean;
  tienda: string | null;
  para: string | null;
  cuando: string | null;
  /** Dato no confiable: se muestra como texto, nunca se visita desde el servidor. */
  enlace: string | null;
  /** Si el deseo tiene una foto: la web la pide a Nodo por registro, nunca desde la tienda. */
  con_foto: boolean;
  ahorrado: number;
  falta: number | null;
  precio_sin_confirmar: boolean;
  dias_desde_revision: number | null;
}
export interface Resumen {
  hoy: string;
  moneda_principal: string;
  /** Lo pendiente (deseado o apartado) por moneda: cuántos y cuánto suman, entero y por prioridad. */
  pendientes: Record<string, Pendiente>;
  /** Cada deseo pendiente, lo más querido primero. */
  deseados: FilaDeDeseado[];
  /** Lo que bajó de precio (último precio visto contra el anterior de la misma tienda), la baja mayor primero. */
  bajadas: (Bajada & { cosa: string; moneda: string })[];
  /** Cuánto falta ahorrar y qué cabe en el presupuesto, por moneda. */
  ahorro: Record<string, Ahorro>;
  sin_confirmar: { deseado: string; cosa: string; dias: number | null }[];
  comprados_este_mes: number;
}

export function calcularResumen(datos: Datos, hoy: string, caducidad = CADUCIDAD_DIAS): Resumen {
  const deseados = datos.deseados.map((d) => d.d);
  const precios = datos.precios.map((p) => p.d);
  const presupuestos = datos.presupuestos.map((p) => p.d);
  const versiones = new Map(datos.deseados.map((d) => [d.id, d.version]));
  const bajas = new Map(bajadas(deseados, precios, hoy).map((b) => [b.deseado, b]));
  const monedas = [...new Set(deseados.map((d) => d.moneda))].sort();
  const fila = (d: Deseado): FilaDeDeseado => ({
    deseado: d.id,
    version: versiones.get(d.id) ?? 1,
    cosa: d.cosa,
    estado: d.estado,
    prioridad: d.prioridad,
    precio: d.precio,
    normal: d.normal,
    moneda: d.moneda,
    descuento: descuento(d),
    objetivo: d.objetivo ?? null,
    llego_al_objetivo: llegoAlObjetivo(d),
    tienda: d.tienda,
    para: d.para,
    cuando: d.cuando,
    enlace: d.enlace,
    con_foto: Boolean(d.foto),
    ahorrado: d.ahorrado ?? 0,
    falta: falta(d),
    precio_sin_confirmar: precioSinConfirmar(d, hoy, caducidad),
    dias_desde_revision: diasDesdeRevision(d, hoy),
  });
  const pendientes = ordenPendientes(deseados.filter(esPendiente));
  return {
    hoy,
    moneda_principal: monedaPrincipal(deseados),
    pendientes: Object.fromEntries(monedas.map((m) => [m, pendiente(deseados, m)])),
    deseados: pendientes.map(fila),
    bajadas: [...bajas.values()].map((b) => ({ ...b, cosa: nombreDeDeseado(datos, b.deseado), moneda: deseados.find((d) => d.id === b.deseado)!.moneda })),
    ahorro: Object.fromEntries(monedas.map((m) => [m, ahorro(deseados, presupuestos, m, hoy)])),
    sin_confirmar: pendientes.filter((d) => precioSinConfirmar(d, hoy, caducidad)).map((d) => ({ deseado: d.id, cosa: d.cosa, dias: diasDesdeRevision(d, hoy) })),
    comprados_este_mes: deseados.filter((d) => d.estado === "Comprado" && (d.comprado_el ?? "").slice(0, 7) === hoy.slice(0, 7)).length,
  };
}

const DINERO = new Set(["por_hora", "neto", "precio", "normal", "objetivo", "total", "ahorrado", "falta", "antes", "ahora", "baja", "mensual", "gastado_mes", "restante_mes"]);
/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

// ---------- lo que leen los bloques con «resumen» ----------

const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
type Fila = { registro: string; version: number; valores: Record<string, unknown> };
const tabla = (columnas: ReturnType<typeof columna>[], filas: Fila[]): SummarySource => ({ tabla: { columnas, filas } });
const cifra = (valor: number | null, formato: "dinero" | "numero" = "numero", moneda?: string): SummarySource => ({ cifra: { valor, formato, ...(moneda ? { moneda } : {}) } });

/** Las cifras y tablas de los tableros, en la moneda principal; lo de otras monedas se ve en las listas, que traen la moneda de cada fila. */
export function paraBloques(r: Resumen, datos: Datos): Summaries {
  const m = r.moneda_principal;
  const pend = r.pendientes[m];
  const aho = r.ahorro[m];
  const deseados = datos.deseados.map((d) => d.d);
  const precios = datos.precios.map((p) => p.d);
  const delPrincipal = r.deseados.filter((d) => d.moneda === m);
  const agrupado = (clave: "tienda" | "para", vacio: string): Fila[] => {
    const por = new Map<string, number>();
    for (const d of delPrincipal) if (d.precio !== null) por.set(d[clave] ?? vacio, (por.get(d[clave] ?? vacio) ?? 0) + d.precio);
    return [...por].sort((a, b) => b[1] - a[1]).map(([nombre, total]) => ({ registro: nombre, version: 1, valores: { nombre, total, moneda: m } }));
  };
  const seguido = masSeguido(deseados.filter((d) => d.moneda === m), precios);
  const fuentes: Record<string, () => SummarySource> = {
    pendientes_n: () => cifra(r.deseados.length),
    bajadas_n: () => cifra(r.bajadas.length),
    sin_confirmar_n: () => cifra(r.sin_confirmar.length),
    pendiente_total: () => cifra(pend?.total ?? 0, "dinero", m),
    falta_ahorrar: () => cifra(aho?.falta ?? 0, "dinero", m),
    ahorrado: () => cifra(aho?.ahorrado ?? 0, "dinero", m),
    restante_mes: () => cifra(aho?.presupuesto?.restante_mes ?? null, "dinero", m),
    pendientes: () =>
      tabla(
        [columna("cosa", "Qué quiero", "texto"), columna("precio", "Precio", "dinero"), columna("prioridad", "Prioridad", "texto"), columna("cuando", "Lo quiero para", "fecha")],
        r.deseados.map((d) => ({ registro: d.deseado, version: d.version, valores: { cosa: d.cosa, precio: d.precio, prioridad: d.prioridad ?? "", cuando: d.cuando, moneda: d.moneda } })),
      ),
    // sin ninguna prioridad puesta no hay nada que repartir: la tabla va vacía y la página no dibuja el bloque
    por_prioridad: () => tabla([columna("prioridad", "Prioridad", "texto"), columna("total", "Lo que costaría", "dinero")], (delPrincipal.some((d) => d.prioridad !== null) ? (pend?.por_prioridad ?? []) : []).map((p) => ({ registro: p.prioridad, version: 1, valores: { prioridad: p.prioridad, total: p.total, moneda: m } }))),
    por_tienda: () => tabla([columna("nombre", "Tienda", "texto"), columna("total", "Lo que costaría", "dinero")], agrupado("tienda", "Sin tienda")),
    por_para: () => tabla([columna("nombre", "Para", "texto"), columna("total", "Lo que costaría", "dinero")], agrupado("para", "Para mí")),
    bajadas: () =>
      tabla(
        [columna("cosa", "Qué", "texto"), columna("ahora", "Ahora", "dinero"), columna("pct", "Bajó (%)", "numero")],
        r.bajadas.map((b) => ({ registro: b.deseado, version: 1, valores: { cosa: b.minimo_historico ? `${b.cosa} (el más bajo visto)` : b.cosa, ahora: b.ahora, pct: b.pct, moneda: b.moneda } })),
      ),
    sin_confirmar: () => tabla([columna("cosa", "Qué", "texto"), columna("dias", "Días sin revisar", "numero")], r.sin_confirmar.map((s) => ({ registro: s.deseado, version: 1, valores: { cosa: s.cosa, dias: s.dias ?? 0 } }))),
    // lo apartado contra el precio de cada deseo con precio: una barra por deseo
    ahorro: () =>
      tabla(
        [columna("cosa", "Qué", "texto"), columna("ahorrado", "Apartado", "dinero"), columna("meta", "Precio", "dinero")],
        delPrincipal.filter((d) => d.precio !== null).map((d) => ({ registro: d.deseado, version: d.version, valores: { cosa: d.cosa, ahorrado: Math.min(d.ahorrado, d.precio!), meta: d.precio, moneda: m } })),
      ),
    cabe: () => tabla([columna("cosa", "Qué", "texto"), columna("falta", "Falta apartar", "dinero")], delPrincipal.filter((d) => aho?.presupuesto?.cabe_este_mes.includes(d.cosa)).map((d) => ({ registro: d.deseado, version: d.version, valores: { cosa: d.cosa, falta: d.falta, moneda: m } }))),
    serie_precio: () => ({ serie: { puntos: seguido ? serieDePrecio(precios, seguido.id) : [], formato: "dinero", moneda: m, nombre: seguido ? `Precio de ${seguido.cosa}` : "Precio" } }),
    compras: () => ({ serie: { puntos: comprasPorDia(deseados, m), formato: "dinero", moneda: m, nombre: "Compras" } }),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`«Por comprar» no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}
