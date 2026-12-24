import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { CLAVES, COLORES_DE_LOMO, ESTADOS_DE_LIBRO, TIPOS_DE_ENTREGA, TIPOS_DE_MATERIA } from "./esquema.ts";

// Leer lo vivo de un área de Estudio. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}

export interface MateriaD {
  id: string;
  materia: string;
  profesor: string | null;
  avance: number | null;
  calificacion: number | null;
  tipo: string;
}
export interface EntregaD {
  id: string;
  entrega: string;
  materia: string;
  fecha: string;
  tipo: string;
  hecha: boolean;
}
export interface ApunteD {
  id: string;
  titulo: string;
  materia: string | null;
  fecha: string | null;
}
export interface SesionD {
  id: string;
  fecha: string;
  materia: string;
  minutos: number;
  tema: string | null;
}
export interface LibroD {
  id: string;
  titulo: string;
  autor: string | null;
  isbn: string | null;
  paginas: number;
  leidas: number;
  estado: string;
  color: string | null;
  empezado: string | null;
  terminado: string | null;
  calificacion: number | null;
  olid: string | null;
  deseado: string | null;
  nota: string | null;
}
export interface LecturaD {
  id: string;
  libro: string;
  fecha: string;
  paginas: number;
}
export interface FraseD {
  id: string;
  libro: string;
  texto: string;
  pagina: number | null;
  fecha: string | null;
}
export interface LeccionD {
  id: string;
  materia: string;
  titulo: string;
  hecha: boolean;
  hecha_el: string | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  materias: Reg<MateriaD>[];
  entregas: Reg<EntregaD>[];
  apuntes: Reg<ApunteD>[];
  sesiones: Reg<SesionD>[];
  libros: Reg<LibroD>[];
  lecturas: Reg<LecturaD>[];
  frases: Reg<FraseD>[];
  lecciones: Reg<LeccionD>[];
}

export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'estudio' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Estudio: conviértela con «convertir_estudio»");
  return mapa;
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const opcion = (v: unknown, lista: readonly string[], otra: string): string => (typeof v === "string" && lista.includes(v) ? v : otra);

export interface Fila {
  id: string;
  collection_id: string;
  version: number;
  data: Record<string, unknown>;
}

/** Arma los datos de un área con sus filas ya leídas (separado de la lectura para poder probarlo sin base). */
export function desdeFilas(area: string, colecciones: Record<string, string>, rows: Fila[]): Datos {
  const clave = new Map(Object.entries(colecciones).map(([k, id]) => [id, k]));
  const datos: Datos = { area, colecciones, materias: [], entregas: [], apuntes: [], sesiones: [], libros: [], lecturas: [], frases: [], lecciones: [] };
  for (const r of rows) {
    const d = r.data;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    switch (clave.get(r.collection_id)) {
      case "materias":
        datos.materias.push(reg({ id: r.id, materia: String(d.materia ?? ""), profesor: t(d.profesor), avance: n(d.avance), calificacion: n(d.calificacion), tipo: opcion(d.tipo, TIPOS_DE_MATERIA, "Materia") }));
        break;
      case "entregas":
        datos.entregas.push(reg({ id: r.id, entrega: String(d.entrega ?? ""), materia: String(d.materia ?? ""), fecha: String(d.fecha ?? ""), tipo: opcion(d.tipo, TIPOS_DE_ENTREGA, "Tarea"), hecha: d.hecha === true }));
        break;
      case "apuntes":
        datos.apuntes.push(reg({ id: r.id, titulo: String(d.titulo ?? ""), materia: t(d.materia), fecha: t(d.fecha) }));
        break;
      case "sesiones":
        datos.sesiones.push(reg({ id: r.id, fecha: String(d.fecha ?? ""), materia: String(d.materia ?? ""), minutos: n(d.minutos) ?? 0, tema: t(d.tema) }));
        break;
      case "libros": {
        const paginas = n(d.paginas) ?? 1;
        datos.libros.push(reg({ id: r.id, titulo: String(d.titulo ?? ""), autor: t(d.autor), isbn: t(d.isbn), paginas, leidas: Math.min(paginas, n(d.leidas) ?? 0), estado: opcion(d.estado, ESTADOS_DE_LIBRO, "Por leer"), color: typeof d.color === "string" && (COLORES_DE_LOMO as readonly string[]).includes(d.color) ? d.color : null, empezado: t(d.empezado), terminado: t(d.terminado), calificacion: n(d.calificacion), olid: t(d.olid), deseado: t(d.deseado), nota: t(d.nota) }));
        break;
      }
      case "lecturas":
        datos.lecturas.push(reg({ id: r.id, libro: String(d.libro ?? ""), fecha: String(d.fecha ?? ""), paginas: n(d.paginas) ?? 0 }));
        break;
      case "frases":
        datos.frases.push(reg({ id: r.id, libro: String(d.libro ?? ""), texto: String(d.texto ?? ""), pagina: n(d.pagina), fecha: t(d.fecha) }));
        break;
      case "lecciones":
        datos.lecciones.push(reg({ id: r.id, materia: String(d.materia ?? ""), titulo: String(d.titulo ?? ""), hecha: d.hecha === true, hecha_el: t(d.hecha_el) }));
        break;
    }
  }
  return datos;
}

/** Todo lo vivo del área. */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, Object.values(colecciones)]);
  return desdeFilas(area, colecciones, rows as Fila[]);
}

export { hoyDe } from "@nodo/db";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Un registro por su id o por su nombre (sin importar mayúsculas ni acentos); dos con el mismo nombre no se adivinan. */
export function registroDe<T>(lista: Reg<T>[], texto: string, nombre: (d: T) => string, que: string): Reg<T> {
  if (UUID.test(texto)) {
    const por = lista.find((r) => r.id === texto);
    if (por) return por;
  }
  const buscado = normalizeConcept(texto);
  const hallados = lista.filter((r) => normalizeConcept(nombre(r.d)) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} ${que} que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay ${que} «${texto}» en esta área; los que hay: ${lista.slice(0, 20).map((r) => nombre(r.d)).join(", ") || "ninguno"}`);
}
