import type { FieldType, Schema } from "@nodo/core";

// Los bloques de un tablero de «yo» al catálogo de Nodo. Solo se traduce qué información mostraba; no el diseño.
// Lo que no tiene equivalente exacto se acerca (con aviso) o se descarta (con aviso): nunca se inventa.

export interface InfoColeccion {
  /** Cómo se nombra la colección dentro de un bloque hasta que se conoce su id: «@área/clave». */
  ref: string;
  esquema: Schema;
  campos: Map<string, string>;
}
export interface ContextoBloques {
  buscar: (coleccion: string, area?: string) => InfoColeccion | undefined;
  /** `donde` ya incluye el bloque; `detalle` es el tipo o la opción, nunca un valor. */
  aviso: (codigo: string, donde: string, detalle?: string) => void;
}
export interface BloqueNodo {
  id: string;
  tipo: string;
  ancho: number;
  opciones: Record<string, any>;
}

class Descarte extends Error {
  codigo: string;
  detalle: string | undefined;
  constructor(codigo: string, detalle?: string) {
    super(codigo);
    this.codigo = codigo;
    this.detalle = detalle;
  }
}
const descartar = (codigo: string, detalle?: string): never => {
  throw new Descarte(codigo, detalle);
};

const NUMERICO: FieldType[] = ["numero", "entero", "dinero"];
// opciones de aspecto o de captura que no llevan información: se pierden sin aviso
const SILENCIOSAS = new Set(["vacio", "icono", "dibujo", "color", "pie", "estimado", "nota", "enlace", "anadir", "previo", "avanzados", "miembros", "ocultar_sin", "compacta", "vista", "buscar", "nueva", "filtros_visibles", "marcar", "catalogo", "filtros", "ordenar", "favorita", "revision", "principal", "comparar", "gustos"]);
// los tipos de «yo» que son un recuadro de texto, un contenedor o un filtro, no una lectura de datos
const SIN_DATOS = new Set(["texto", "controles", "pestanas", "bienvenida"]);
const ANCHO: Record<string, number> = { tira: 12, cifra: 4, lista: 12, fichas: 12, calendario: 12 };

const texto80 = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : undefined);

/** Traduce un bloque; devuelve cero o más bloques de Nodo (una tira que no cabe se reparte en cifras). */
function traducirBloque(b: Record<string, any>, ctx: ContextoBloques, donde: string): BloqueNodo[] {
  const o: Record<string, any> = { ...b };
  const tipo = String(o.tipo);
  const id = String(o.id);
  delete o.tipo;
  delete o.id;
  const tomar = (k: string): any => {
    const v = o[k];
    delete o[k];
    return v;
  };
  const perdida = (k: string, extra?: string) => ctx.aviso("opcion_perdida", donde, `${tipo}.${k}${extra ? `(${extra})` : ""}`);

  const colDe = (): InfoColeccion => {
    const nombre = tomar("coleccion");
    const area = tomar("area");
    if (typeof nombre !== "string") return descartar("sin_coleccion");
    return ctx.buscar(nombre, typeof area === "string" ? area : undefined) ?? descartar("coleccion_no_importada", nombre);
  };
  const f = (info: InfoColeccion, campo: unknown): string => (typeof campo === "string" && info.campos.get(campo)) || descartar("campo_inexistente", String(campo));
  const tipoDe = (info: InfoColeccion, clave: string) => info.esquema.campos[clave]?.tipo;
  const numerico = (info: InfoColeccion, clave: string) => (NUMERICO.includes(tipoDe(info, clave)!) ? clave : descartar("campo_no_numerico", clave));
  const visibles = (info: InfoColeccion, n: number) => Object.entries(info.esquema.campos).filter(([, d]) => !d.oculto).map(([k]) => k).slice(0, n);

  const filtros = (info: InfoColeccion): Record<string, any>[] => {
    const s: Record<string, any>[] = [];
    const fl = tomar("filtro");
    if (fl) {
      if (Object.hasOwn(fl, "igual")) s.push({ campo: f(info, fl.campo), op: "igual", valor: fl.igual });
      else perdida("filtro", "distinto");
    }
    for (const [k, op] of [["desde_hoy", "desde"], ["hasta_hoy", "hasta"]] as const) {
      const c = tomar(k);
      if (c) s.push({ campo: f(info, c), op, valor: "hoy" });
    }
    const v = tomar("vigente");
    if (v) {
      s.push({ campo: f(info, v.desde), op: "hasta", valor: "hoy" }, { campo: f(info, v.hasta), op: "desde", valor: "hoy" });
      ctx.aviso("vigente_sin_abiertos", donde, tipo);
    }
    return s.slice(0, 5);
  };
  // el título se toma antes de cualquier otra cosa para que no se confunda con una opción perdida
  const titulo = texto80(tomar("titulo"));
  const con = (opciones: Record<string, any>) => ({ ...(titulo ? { titulo } : {}), ...opciones });

  let salida: BloqueNodo[];
  const uno = (t: string, opciones: Record<string, any>, ancho = ANCHO[t] ?? 6): BloqueNodo[] => [{ id, tipo: t, ancho, opciones }];

  switch (tipo) {
    case "lista": {
      const info = colDe();
      const filtro = filtros(info);
      const campos = (tomar("campos") as string[]).map((c) => f(info, c));
      const ord = tomar("orden");
      const desc = tomar("descendente") === true;
      let orden: Record<string, any> | undefined;
      if (ord !== undefined) {
        const primero = Array.isArray(ord) ? ord[0] : ord;
        if (Array.isArray(ord) && ord.length > 1) perdida("orden", "varios");
        if (info.campos.has(primero)) orden = { campo: info.campos.get(primero), sentido: desc ? "desc" : "asc" };
        else perdida("orden", "calculado");
      }
      const limite = Math.min(50, Number(tomar("limite") ?? 50));
      salida = uno("lista", con({ coleccion: info.ref, campos, ...(orden ? { orden } : {}), limite, ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "cifra": {
      salida = cifra(o, titulo);
      break;
    }
    case "tira": {
      const subs = (tomar("cifras") as Record<string, any>[]).map((c, i) => traducirBloque({ ...c, tipo: "cifra", id: `${id}${"abcd"[i]}` }, ctx, `${donde}.${i + 1}`));
      const planas = subs.flat();
      if (subs.every((s) => s.length === 1 && s[0]!.tipo === "cifra") && planas.length >= 2 && planas.length <= 4) {
        salida = uno("tira", con({ cifras: planas.map((p) => p.opciones) }));
      } else {
        if (planas.length) ctx.aviso("tira_repartida", donde, String(planas.length));
        salida = planas;
      }
      break;
    }
    case "barras": {
      const info = colDe();
      const filtro = filtros(info);
      const grupo = f(info, tomar("grupo"));
      const campo = tomar("campo");
      const periodo = tomar("por_mes") === true ? "mes" : tomar("por_semana") === true ? "semana" : tomar("por_dia") === true ? "dia" : undefined;
      let agrupar_por: Record<string, string>;
      if (periodo || tipoDe(info, grupo) === "fecha") agrupar_por = { campo_fecha: grupo, periodo: periodo ?? "dia" };
      else if (["texto", "relacion"].includes(tipoDe(info, grupo)!)) agrupar_por = { campo: grupo };
      else return descartar("grupo_no_agrupable", grupo);
      salida = uno("barras", con({ coleccion: info.ref, agrupar_por, operacion: campo ? "suma" : "cuenta", ...(campo ? { campo_valor: numerico(info, f(info, campo)) } : {}), ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "progreso": {
      const info = colDe();
      const filtro = filtros(info);
      const actual = tomar("actual");
      if (typeof actual !== "string") return descartar("avance_de_otra_coleccion");
      salida = uno("progreso", con({ coleccion: info.ref, campo_etiqueta: f(info, tomar("nombre")), campo_valor: numerico(info, f(info, actual)), campo_meta: numerico(info, f(info, tomar("meta"))), ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "linea": {
      const info = colDe();
      const filtro = filtros(info);
      const meta = tomar("meta");
      if (meta !== undefined && typeof meta !== "number") perdida("meta", "de otra colección");
      salida = uno("linea", con({ coleccion: info.ref, campo_fecha: f(info, tomar("fecha")), campo_valor: numerico(info, f(info, tomar("campo"))), operacion: "ultimo", agrupar: "dia", ...(typeof meta === "number" ? { meta } : {}), ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "calendario": {
      const info = colDe();
      const filtro = filtros(info);
      const fecha = f(info, tomar("fecha"));
      const campo = tomar("campo");
      const titulado = campo !== undefined ? f(info, campo) : (visibles(info, 20).find((k) => tipoDe(info, k) === "texto") ?? visibles(info, 1)[0] ?? descartar("sin_campo_de_titulo"));
      const semanas = tomar("semanas");
      const mes = tomar("mes") === true;
      salida = uno("calendario", con({ coleccion: info.ref, campo_fecha: fecha, campo_titulo: titulado, vista: mes || semanas === undefined || semanas > 2 ? "mes" : "semana", ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "fichas": {
      const info = colDe();
      const filtro = filtros(info);
      const todos = (tomar("campos") as string[]).map((c) => f(info, c));
      if (todos.length > 4) perdida("campos", "más de 4");
      salida = uno("fichas", con({ coleccion: info.ref, campo_titulo: f(info, tomar("nombre")), campos: todos.slice(0, 4), limite: Math.min(50, Number(tomar("limite") ?? 50)), ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "mapa": {
      // el de «yo» es un mapa de lugares; el de Nodo es un cuadro de días: lo más cercano es la lista de lugares con sus coordenadas
      const info = colDe();
      const filtro = filtros(info);
      const campos = [tomar("nombre"), tomar("lat"), tomar("lng")].map((c) => f(info, c));
      ctx.aviso("bloque_aproximado", donde, "mapa→lista");
      salida = uno("lista", con({ coleccion: info.ref, campos, limite: 50, ...(filtro.length ? { filtro } : {}) }));
      break;
    }
    case "saldos":
    case "turnos":
    case "quehaceres": {
      // lo calculan a mano de la colección que nombran: aquí llega la colección misma
      const por = tipo === "saldos" ? tomar("gastos") ?? "gastos" : tomar("coleccion") ?? (tipo === "turnos" ? "tareas" : "quehaceres");
      const info = ctx.buscar(String(por), typeof o.area === "string" ? o.area : undefined) ?? descartar("coleccion_no_importada", String(por));
      ctx.aviso("bloque_aproximado", donde, `${tipo}→lista`);
      salida = uno("lista", con({ coleccion: info.ref, campos: visibles(info, 4), limite: 50 }));
      break;
    }
    default:
      return descartar(SIN_DATOS.has(tipo) ? "sin_datos_que_mostrar" : "sin_equivalente", tipo);
  }

  for (const k of Object.keys(o)) if (!SILENCIOSAS.has(k) && o[k] !== undefined && k !== "area") perdida(k);
  return salida;

  // una cifra puede pasar a «comparacion» (este mes contra el anterior) cuando «yo» la acotaba al mes en curso
  function cifra(op: Record<string, any>, tit: string | undefined): BloqueNodo[] {
    for (const especial of ["cuenta_atras", "turno_hoy", "acumula", "tramos"]) if (op[especial] !== undefined) return descartar("cifra_calculada", especial);
    const info = colDe();
    const filtro = filtros(info);
    const operacion = tomar("operacion") as string;
    const campo = tomar("campo");
    const delMes = tomar("del_mes");
    const meta = tomar("meta");
    if (meta !== undefined && typeof meta !== "number") perdida("meta", "de otra colección");
    if (tomar("orden") !== undefined) perdida("orden", "Nodo toma el más reciente por captura");
    const clave = operacion === "cuenta" ? undefined : numerico(info, f(info, campo));
    const comun = { ...(tit ? { titulo: tit } : {}), coleccion: info.ref, ...(filtro.length ? { filtro } : {}) };
    if (delMes !== undefined && (operacion === "suma" || operacion === "cuenta")) {
      return [{ id, tipo: "comparacion", ancho: 6, opciones: { ...comun, campo_fecha: f(info, delMes), ...(clave ? { campo_valor: clave } : {}), periodo: "mes" } }];
    }
    if (delMes !== undefined) perdida("del_mes");
    return [{ id, tipo: "cifra", ancho: 4, opciones: { ...comun, operacion, ...(clave ? { campo: clave } : {}), ...(typeof meta === "number" ? { meta } : {}) } }];
  }
}

/**
 * Traduce la definición de un tablero de «yo». Un bloque que no se puede traducir se descarta con su aviso y el
 * resto sigue; los avisos dicen el tipo y la opción, nunca un valor.
 */
export function traducirTablero(def: Record<string, any>, ctx: ContextoBloques, cual: string): BloqueNodo[] {
  const salida: BloqueNodo[] = [];
  if (def.visible !== undefined) ctx.aviso("opcion_perdida", cual, "tablero.visible");
  for (const [i, b] of ((def.bloques ?? []) as Record<string, any>[]).entries()) {
    const donde = `${cual}/${String(b.id ?? i + 1)}`;
    try {
      salida.push(...traducirBloque(b, ctx, donde));
    } catch (e) {
      if (!(e instanceof Descarte)) throw e;
      ctx.aviso("bloque_descartado", donde, `${String(b.tipo)}: ${e.codigo}${e.detalle && e.detalle !== String(b.tipo) ? ` ${e.detalle}` : ""}`);
    }
  }
  return salida;
}
