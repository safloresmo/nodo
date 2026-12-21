import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { AreaYo, ColeccionYo, ExportacionYo, RegistroYo, RenglonYo, TableroYo } from "./tipos.ts";

// Credenciales y cosas propias de «yo»: ninguna consulta de este archivo las nombra y `consulta` lo impide.
export const TABLAS_PROHIBIDAS = ["llaves", "withings", "fatsecret", "suscripciones", "enlaces", "chat", "gustos", "fiscales", "avisos_enviados", "permisos", "permisos_personas", "personas"] as const;
const PROHIBIDA = new RegExp(`\\b(${TABLAS_PROHIBIDAS.join("|")})\\b`, "i");

function consulta(db: DatabaseSync, sql: string) {
  if (PROHIBIDA.test(sql)) throw new Error("el lector no consulta tablas de llaves, conexiones ni personas");
  return db.prepare(sql);
}

/** Un `.sql` (volcado de D1) se carga en memoria; un archivo SQLite se abre de solo lectura. */
export function abrirExportacion(ruta: string): DatabaseSync {
  if (/\.sql$/i.test(ruta)) {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(ruta, "utf8"));
    return db;
  }
  return new DatabaseSync(ruta, { readOnly: true });
}

const json = (texto: unknown, que: string, id: unknown): any => {
  if (texto === null || texto === undefined || texto === "") return null;
  try {
    return JSON.parse(String(texto));
  } catch {
    throw new Error(`${que} ${String(id)}: su contenido no es JSON`);
  }
};
const norma = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

export interface OpcionesLector {
  /** Solo estas áreas (por id o nombre). Sin ella, todas menos Finanzas y las personales. */
  areas?: string[] | undefined;
  hoy: string;
}

/**
 * Entrega áreas, colecciones, registros (archivados incluidos), tableros y libro. Finanzas no pasa por aquí:
 * tiene su importador. Las áreas personales («de» con nombre) son de otra persona y tampoco.
 */
export function leerExportacion(db: DatabaseSync, o: OpcionesLector): ExportacionYo {
  const tiene = (tabla: string, columna: string) => (db.prepare(`pragma table_info(${tabla})`).all() as { name: string }[]).some((c) => c.name === columna);
  const conDe = tiene("areas", "de");
  const filtro = o.areas?.map(norma);
  const omitidas: ExportacionYo["omitidas"] = [];
  const areas: AreaYo[] = [];

  const filasArea = consulta(db, `select id, nombre, cerrada${conDe ? ", de" : ""} from areas order by rowid`).all() as { id: string; nombre: string; cerrada: number; de?: string | null }[];
  for (const a of filasArea) {
    if (norma(a.id) === "finanzas" || norma(a.nombre) === "finanzas") {
      omitidas.push({ area: a.id, motivo: "finanzas" });
      continue;
    }
    if (conDe && a.de) {
      omitidas.push({ area: a.id, motivo: "personal" });
      continue;
    }
    if (filtro && !filtro.includes(norma(a.id)) && !filtro.includes(norma(a.nombre))) {
      omitidas.push({ area: a.id, motivo: "pedida" });
      continue;
    }

    const colecciones: ColeccionYo[] = [];
    const sinHuella = !tiene("registros", "huella");
    for (const c of consulta(db, "select id, nombre, esquema, archivado from colecciones where area = ? order by rowid").all(a.id) as { id: string; nombre: string; esquema: string; archivado: number }[]) {
      const registros = (consulta(db, `select id, datos, archivado${sinHuella ? "" : ", huella"} from registros where coleccion = ? order by rowid`).all(c.id) as { id: string; datos: string; archivado: number; huella?: string | null }[]).map(
        (r): RegistroYo => ({ id: String(r.id), datos: json(r.datos, "el registro", r.id) ?? {}, archivado: Boolean(r.archivado), huella: r.huella ?? null }),
      );
      colecciones.push({ id: String(c.id), nombre: c.nombre, esquema: json(c.esquema, "la colección", c.id), archivada: Boolean(c.archivado), registros });
    }
    const tableros = (consulta(db, "select id, nombre, definicion, archivado from tableros where area = ? order by rowid").all(a.id) as { id: string; nombre: string; definicion: string; archivado: number }[]).map(
      (t): TableroYo => ({ id: String(t.id), nombre: t.nombre, definicion: json(t.definicion, "el tablero", t.id), archivado: Boolean(t.archivado) }),
    );
    const libro = (consulta(db, "select id, cuando, quien, tipo, objeto, accion, antes, despues, motivo from libro where area = ? order by id").all(a.id) as Record<string, any>[]).map(
      (l): RenglonYo => ({
        id: String(l.id),
        registro: l.tipo === "registro" ? String(l.objeto) : null,
        cuando: String(l.cuando),
        autor: String(l.quien),
        accion: String(l.accion),
        tipo: String(l.tipo),
        antes: json(l.antes, "el renglón del libro", l.id),
        despues: json(l.despues, "el renglón del libro", l.id),
        motivo: l.motivo ?? null,
      }),
    );
    let fotos = 0;
    try {
      fotos = Number((consulta(db, "select count(*) as n from fotos where area = ?").get(a.id) as { n: number }).n);
    } catch {
      // una exportación vieja sin la tabla
    }
    areas.push({ id: String(a.id), nombre: a.nombre, cerrada: Boolean(a.cerrada), colecciones, tableros, libro, fotos });
  }
  return { fecha: o.hoy, areas, omitidas };
}

export function leerArchivo(ruta: string, o: OpcionesLector): ExportacionYo {
  const db = abrirExportacion(ruta);
  try {
    return leerExportacion(db, o);
  } finally {
    db.close();
  }
}
