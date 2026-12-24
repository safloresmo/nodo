import type { FieldType, Problema, Schema } from "@nodo/core";
import { z } from "zod";
import { BLOCK_TYPES, type BlockType, type DashboardDef, OPCIONES, dashboardShape } from "./index.ts";

// Validar un tablero juntando todos los problemas, cada uno con su ruta y su arreglo. Lo que lanza
// `validateDashboard` y `checkBlockAgainstSchemas` (index.ts) sale de aquí: el primer problema es su mensaje.

const TIPOS: Record<string, string> = { string: "un texto", number: "un número", int: "un número entero", boolean: "verdadero o falso", array: "una lista", object: "un objeto" };
const tipo = (t: unknown) => TIPOS[String(t)] ?? String(t);
const where = (path: PropertyKey[]) => path.map(String).join(".");
const ruta = (path: PropertyKey[]) => path.reduce<string>((s, k) => (typeof k === "number" ? `${s}[${k}]` : s ? `${s}.${String(k)}` : String(k)), "");
const unir = (base: string, resto: string) => (resto === "" ? base : resto.startsWith("[") ? `${base}${resto}` : `${base}.${resto}`);

const permitidas = new Map<BlockType, string[]>();
const opcionesDe = (t: BlockType): string[] => {
  if (!permitidas.has(t)) permitidas.set(t, Object.keys((z.toJSONSchema(OPCIONES[t], { io: "input" }) as { properties?: Record<string, unknown> }).properties ?? {}));
  return permitidas.get(t)!;
};

/** Un problema de zod, en español y con su arreglo. Lo que escribió quien definió el bloque (`custom`, un mensaje propio) se respeta. */
function describir(i: z.core.$ZodIssue, de?: BlockType): { mensaje: string; arreglo: string } {
  const dato = i as unknown as Record<string, unknown>;
  if (!/^(Invalid|Too |Unrecognized|Input )/.test(i.message)) {
    const dos = i.message.indexOf(": ");
    const queFalta = i.code === "custom" && dos > 0 ? i.message.slice(dos + 2) : i.message;
    return { mensaje: i.message, arreglo: i.code === "custom" && dos > 0 && i.path.length ? `añade o corrige «${String(i.path.at(-1))}» en las opciones del bloque: ${queFalta}` : queFalta };
  }
  switch (i.code) {
    case "invalid_type": {
      const falta = /received undefined/.test(i.message);
      return { mensaje: falta ? `falta este dato (debe ser ${tipo(dato.expected)})` : `debe ser ${tipo(dato.expected)}`, arreglo: falta ? `añádelo: debe ser ${tipo(dato.expected)}` : `manda ${tipo(dato.expected)}, sin comillas si es un número o un valor lógico` };
    }
    case "unrecognized_keys": {
      const claves = (dato.keys as string[]).map((k) => `«${k}»`).join(", ");
      const propias = i.path.length === 0 && de ? ` Las opciones de «${de}» son: ${opcionesDe(de).join(", ")}.` : "";
      return { mensaje: `no existe ${(dato.keys as string[]).length === 1 ? "la opción" : "las opciones"} ${claves}`, arreglo: `quita ${claves}.${propias}` };
    }
    case "too_small": {
      const n = dato.minimum;
      const que = dato.origin === "string" ? `al menos ${n} ${n === 1 ? "carácter" : "caracteres"}` : dato.origin === "array" ? `al menos ${n} ${n === 1 ? "elemento" : "elementos"}` : `${dato.inclusive === false ? "mayor que" : "al menos"} ${n}`;
      return { mensaje: dato.origin === "number" || dato.origin === "int" ? `debe ser ${que}` : `necesita ${que}`, arreglo: `usa ${que}` };
    }
    case "too_big": {
      const n = dato.maximum;
      const que = dato.origin === "string" ? `como máximo ${n} caracteres` : dato.origin === "array" ? `como máximo ${n} elementos` : `${dato.inclusive === false ? "menor que" : "como máximo"} ${n}`;
      return { mensaje: dato.origin === "number" || dato.origin === "int" ? `debe ser ${que}` : `admite ${que}`, arreglo: `usa ${que}` };
    }
    case "invalid_value": {
      const valores = (dato.values as unknown[]).map((v) => `«${v}»`).join(", ");
      return { mensaje: `debe ser uno de ${valores}`, arreglo: `usa uno de ${valores}` };
    }
    case "invalid_format":
      return { mensaje: `no tiene el formato esperado${dato.format === "uuid" ? " (un identificador)" : ""}`, arreglo: dato.format === "uuid" ? "usa el id de la colección, o su clave si es de esta área" : "revisa el formato" };
    case "invalid_union":
      return { mensaje: "no coincide con ninguna de las formas que admite", arreglo: "copia la forma del ejemplo de este bloque (herramienta «catalogo» o guia(tema: \"bloques\"))" };
    default:
      return { mensaje: "el valor no es válido", arreglo: "revisa el ejemplo de este bloque en «catalogo»" };
  }
}

export interface Revisado {
  problemas: Problema[];
  /** El tablero normalizado; null si hubo algún problema. */
  tablero: DashboardDef | null;
  /** Los bloques cuyas opciones están bien armadas, con su lugar en la lista: contra ellos se comprueban los esquemas. */
  validos: { indice: number; bloque: DashboardDef["bloques"][number] }[];
}

/** La forma del tablero y las opciones de cada bloque, todo a la vez. */
export function revisarTablero(def: unknown): Revisado {
  const problemas: Problema[] = [];
  const shaped = dashboardShape.safeParse(def);
  const malos = new Set<number>();
  if (!shaped.success) {
    for (const i of shaped.error.issues) {
      const enBloque = i.path[0] === "bloques" && typeof i.path[1] === "number";
      if (enBloque) malos.add(i.path[1] as number);
      const at = enBloque ? `el bloque número ${(i.path[1] as number) + 1}, ` : "";
      const { mensaje, arreglo } = describir(i);
      problemas.push({ donde: ruta(i.path), mensaje: `${at}${where(i.path.slice(2)) || where(i.path) || "el tablero"}: ${mensaje}`, arreglo });
    }
    if (!Array.isArray((def as { bloques?: unknown } | null)?.bloques)) return { problemas, tablero: null, validos: [] };
  }
  const crudos = (shaped.success ? shaped.data.bloques : (def as { bloques: Record<string, unknown>[] }).bloques) as { id: string; tipo: string; ancho: number; opciones: Record<string, unknown>; plegado?: boolean }[];
  const todos = new Set(crudos.map((b) => b?.id).filter((x): x is string => typeof x === "string"));
  const seen = new Set<string>();
  const bloques: DashboardDef["bloques"] = [];
  const validos: Revisado["validos"] = [];
  crudos.forEach((b, n) => {
    if (malos.has(n)) return;
    const en = `bloques[${n}]`;
    if (seen.has(b.id)) {
      problemas.push({ donde: `${en}.id`, mensaje: `el id de bloque «${b.id}» está repetido`, arreglo: "dale a cada bloque un id propio (minúsculas, números y guiones)" });
      return;
    }
    seen.add(b.id);
    if (!BLOCK_TYPES.includes(b.tipo as BlockType)) {
      problemas.push({ donde: `${en}.tipo`, mensaje: `bloque «${b.id}», tipo: «${b.tipo}» no existe. Los tipos son ${BLOCK_TYPES.join(", ")}`, arreglo: `usa uno de: ${BLOCK_TYPES.join(", ")}` });
      return;
    }
    const t = b.tipo as BlockType;
    const parsed = OPCIONES[t].safeParse(b.opciones);
    if (!parsed.success) {
      for (const i of parsed.error.issues) {
        const { mensaje, arreglo } = describir(i, t);
        problemas.push({ donde: unir(`${en}.opciones`, ruta(i.path)), mensaje: `bloque «${b.id}», ${where(i.path) || "opciones"}: ${mensaje}`, arreglo });
      }
      return;
    }
    const normal = { id: b.id, tipo: t, ancho: b.ancho ?? 6, opciones: (parsed as { data: Record<string, any> }).data, ...(b.plegado ? { plegado: true } : {}) };
    bloques.push(normal);
    validos.push({ indice: n, bloque: normal });
  });
  const orden = (def as { orden_movil?: unknown }).orden_movil;
  if (Array.isArray(orden) && shaped.success) {
    const rep = new Set<string>();
    orden.forEach((id: string, n) => {
      if (!todos.has(id)) problemas.push({ donde: `orden_movil[${n}]`, mensaje: `orden_movil nombra un bloque que no existe: «${id}»`, arreglo: `usa el id de un bloque del tablero (${[...todos].slice(0, 8).join(", ")}) o quita «orden_movil»` });
      if (rep.has(id)) problemas.push({ donde: `orden_movil[${n}]`, mensaje: `orden_movil repite el bloque «${id}»`, arreglo: "nombra cada bloque una sola vez" });
      rep.add(id);
    });
  }
  const sinProblemas = problemas.length === 0;
  const normal: DashboardDef | null = sinProblemas ? (shaped.success && shaped.data.orden_movil ? { bloques, orden_movil: shaped.data.orden_movil } : { bloques }) : null;
  return { problemas, tablero: normal, validos };
}

const NUMERICO: FieldType[] = ["numero", "entero", "dinero"];
type Lookup = Schema | ((coleccion: string) => Schema | undefined);

/**
 * Los campos que nombra un bloque existen y son del tipo que su operación necesita. `donde` es la ruta del bloque
 * (por omisión, sus opciones); cada problema dice cuáles campos sí sirven.
 */
export function problemasDeBloque(bloque: { id: string; tipo: string; opciones: Record<string, any> }, esquemas: Lookup, donde = "opciones"): Problema[] {
  const out: Problema[] = [];
  const lookup = (id: string) => (typeof esquemas === "function" ? esquemas(id) : esquemas);

  const check = (o: Record<string, any>, label: string, base: string) => {
    const dice = (ruta: string, m: string, arreglo: string) => void out.push({ donde: `${base}.${ruta}`, mensaje: `bloque «${bloque.id}»: ${label}${m}`, arreglo });
    if (o.resumen) return;
    const schema = lookup(o.coleccion);
    if (!schema) return dice("coleccion", "la colección no existe o no la puedes ver", "usa la clave de una colección de esta área, o su id (herramientas «listar_areas» y «listar_colecciones»)");
    const vivos = Object.entries(schema.campos).filter(([, d]) => !d.oculto);
    const nombres = vivos.map(([k]) => k).join(", ");
    const field = (opcion: string, key: unknown, tipos?: FieldType[], para?: string, en = opcion): boolean => {
      const def = typeof key === "string" ? schema.campos[key] : undefined;
      if (!def) {
        dice(en, `«${opcion}» nombra el campo «${String(key)}», que no existe en la colección; los campos son: ${nombres}`, `usa uno de: ${nombres}`);
        return false;
      }
      if (tipos && !tipos.includes(def.tipo)) {
        const buenos = vivos.filter(([, d]) => tipos.includes(d.tipo)).map(([k]) => k);
        dice(en, `«${opcion}» (${key}) es de tipo ${def.tipo} y ${para ?? "aquí"} pide ${tipos.join(" o ")}`, buenos.length ? `usa uno de: ${buenos.join(", ")}` : `la colección no tiene campos de tipo ${tipos.join(" o ")}: añade uno con «cambiar_coleccion»`);
        return false;
      }
      return true;
    };
    (o.filtro ?? []).forEach((f: { campo: string; op: string }, j: number) => {
      if (field("filtro", f.campo, undefined, undefined, `filtro[${j}].campo`) && f.op !== "igual") field("filtro", f.campo, [...NUMERICO, "fecha"], `«${f.op}»`, `filtro[${j}].campo`);
    });
    switch (bloque.tipo === "tira" ? "cifra" : bloque.tipo) {
      case "progreso":
        if (o.campo_etiqueta !== undefined) {
          field("campo_etiqueta", o.campo_etiqueta);
          field("campo_valor", o.campo_valor, NUMERICO, "el avance");
          if (o.campo_meta !== undefined) field("campo_meta", o.campo_meta, NUMERICO, "la meta");
          break;
        }
      // eslint-disable-next-line no-fallthrough
      case "cifra":
        if (o.campo !== undefined) field("campo", o.campo, o.operacion === "cuenta" ? undefined : NUMERICO, `«${o.operacion}»`);
        if (o.tendencia?.campo_fecha !== undefined) field("tendencia", o.tendencia.campo_fecha, ["fecha"], undefined, "tendencia.campo_fecha");
        break;
      case "lista":
        o.campos.forEach((c: string, j: number) => field("campos", c, undefined, undefined, `campos[${j}]`));
        if (o.orden) field("orden", o.orden.campo, undefined, undefined, "orden.campo");
        break;
      case "fichas":
        field("campo_titulo", o.campo_titulo);
        o.campos.forEach((c: string, j: number) => field("campos", c, undefined, undefined, `campos[${j}]`));
        break;
      case "galeria":
        field("campo_imagen", o.campo_imagen, ["imagen"], "la foto");
        field("campo_titulo", o.campo_titulo);
        o.campos.forEach((c: string, j: number) => field("campos", c, undefined, undefined, `campos[${j}]`));
        if (o.campo_enlace !== undefined) field("campo_enlace", o.campo_enlace, ["enlace"], "el enlace");
        if (o.campo_alt !== undefined) field("campo_alt", o.campo_alt, ["texto"], "el texto alternativo");
        break;
      case "linea":
        field("campo_fecha", o.campo_fecha, ["fecha"]);
        field("campo_valor", o.campo_valor, NUMERICO, `«${o.operacion}»`);
        break;
      case "barras":
        if ("campo" in o.agrupar_por) field("agrupar_por", o.agrupar_por.campo, ["texto", "relacion"], undefined, "agrupar_por.campo");
        else field("agrupar_por", o.agrupar_por.campo_fecha, ["fecha"], undefined, "agrupar_por.campo_fecha");
        if (o.campo_valor !== undefined) field("campo_valor", o.campo_valor, NUMERICO, `«${o.operacion}»`);
        break;
      case "calendario":
        field("campo_fecha", o.campo_fecha, ["fecha"]);
        if (o.campo_hasta !== undefined) field("campo_hasta", o.campo_hasta, ["fecha"], "el fin del evento");
        field("campo_titulo", o.campo_titulo);
        if (o.color_por !== undefined) field("color_por", o.color_por, ["texto", "relacion"], "el color");
        break;
      case "composicion":
        field("agrupar_por", o.agrupar_por.campo, ["texto", "relacion"], undefined, "agrupar_por.campo");
        if (o.campo_valor !== undefined) field("campo_valor", o.campo_valor, NUMERICO, `«${o.operacion}»`);
        break;
      case "comparacion":
      case "mapa":
        field("campo_fecha", o.campo_fecha, ["fecha"]);
        if (o.campo_valor !== undefined) field("campo_valor", o.campo_valor, NUMERICO, "esta gráfica");
        break;
    }
  };

  if (bloque.tipo === "tira") (bloque.opciones.cifras as Record<string, any>[]).forEach((c, i) => check(c, `cifra ${i + 1}: `, `${donde}.cifras[${i}]`));
  else check(bloque.opciones, "", donde);
  return out;
}

/** El tablero entero, forma y esquemas, con todos los problemas a la vez. `lookup` da el esquema de una colección por su id. */
export function revisarTableroConEsquemas(def: unknown, lookup: (coleccion: string) => Schema | undefined): Revisado {
  const r = revisarTablero(def);
  const extra = r.validos.flatMap(({ indice, bloque }) => problemasDeBloque(bloque, lookup, `bloques[${indice}].opciones`));
  const problemas = [...r.problemas, ...extra];
  return { ...r, problemas, tablero: problemas.length ? null : r.tablero };
}

const canonico = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/**
 * Si dos definiciones son el mismo tablero. Un tablero guardado por «cambiar_tablero» trae los valores por omisión puestos y otro orden
 * de claves; por eso las dos pasan por el mismo validador antes de compararse (una que no valida se compara tal cual).
 */
export function mismoTablero(a: unknown, b: unknown): boolean {
  // «forma» (filas o columnas, línea o área) es cómo la persona prefiere ver la gráfica, no un cambio del tablero
  const sinForma = (def: any) => (def && Array.isArray(def.bloques) ? { ...def, bloques: def.bloques.map((b: any) => (b?.opciones && "forma" in b.opciones ? { ...b, opciones: { ...b.opciones, forma: undefined } } : b)) } : def);
  const normal = (def: unknown) => {
    const r = revisarTablero(def);
    return sinForma(r.problemas.length || !r.tablero ? def : r.tablero);
  };
  return canonico(normal(a)) === canonico(normal(b));
}
