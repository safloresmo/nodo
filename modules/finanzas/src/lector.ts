import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { ExportacionYo } from "./migracion.ts";

/**
 * Carga la exportación de «yo» (el volcado .sql de su base SQLite) en una base en memoria y saca el área de
 * Finanzas: sus registros, el esquema de cada colección y su libro. Solo consulta `areas(id, nombre)`,
 * `colecciones(id, area, nombre, esquema)`, `registros(id, coleccion, area, datos, archivado, huella)` y
 * `libro(id, cuando, quien, area, tipo, objeto, accion, antes, despues, motivo)`; nunca llaves ni conexiones.
 */
export function leerExportacionYo(sql: string, hoy: string, area = "finanzas"): ExportacionYo {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sql);
    const a = db.prepare("select id from areas where id = ? or lower(nombre) = lower(?)").get(area, area) as { id: string } | undefined;
    if (!a) throw new Error(`la exportación no tiene el área «${area}»`);
    const colecciones: ExportacionYo["colecciones"] = {};
    const esquemas: Record<string, unknown> = {};
    for (const c of db.prepare("select nombre, esquema from colecciones where area = ? order by rowid").all(a.id) as { nombre: string; esquema: string }[]) {
      colecciones[c.nombre] = [];
      esquemas[c.nombre] = JSON.parse(c.esquema);
    }
    const filas = db.prepare("select c.nombre as coleccion, r.id, r.datos, r.archivado, r.huella from registros r join colecciones c on c.id = r.coleccion where r.area = ? order by r.rowid").all(a.id) as { coleccion: string; id: string; datos: string; archivado: number; huella: string | null }[];
    for (const f of filas) colecciones[f.coleccion]!.push({ id: String(f.id), datos: JSON.parse(f.datos), archivado: Boolean(f.archivado), huella: f.huella });
    const json = (t: string | null) => (t ? JSON.parse(t) : null);
    const libro = (db.prepare("select id, cuando, quien, tipo, objeto, accion, antes, despues, motivo from libro where area = ? order by id").all(a.id) as Record<string, any>[]).map((l) => ({
      id: String(l.id),
      registro: l.tipo === "registro" ? String(l.objeto) : null,
      cuando: String(l.cuando),
      autor: String(l.quien),
      accion: String(l.accion),
      tipo: String(l.tipo),
      antes: json(l.antes),
      despues: json(l.despues),
      motivo: l.motivo ?? null,
    }));
    return { fecha: hoy, colecciones, esquemas, libro };
  } finally {
    db.close();
  }
}

export const leerArchivoYo = (ruta: string, hoy: string, area?: string) => leerExportacionYo(readFileSync(ruta, "utf8"), hoy, area);
