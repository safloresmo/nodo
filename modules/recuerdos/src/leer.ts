import { type Tx, hoyDe } from "@nodo/db";
import { type RenglonDelDia, avisosRegistrados } from "@nodo/plugin-sdk";
import { MAX_COMO_HOY, aniosEntre, haceAnios } from "./calculos.ts";

export { hoyDe };

export interface DeOtraArea extends RenglonDelDia {
  area: string;
  nombre: string;
  modulo: string;
}

/**
 * Lo que la persona hizo entre `desde` y `hasta` en sus otras áreas, solo leyendo: cada módulo que declara `delDia` lo cuenta de lo suyo
 * (los módulos no se importan entre sí) y aquí no se copia nada. Un área que falla no calla a las demás.
 * shortcut: solo Viajes y entrenos de Salud; los hitos cumplidos de Proyectos y los libros terminados de Estudio aún no declaran `delDia`,
 * súmalo en su avisos.ts cuando se pidan.
 */
export async function deOtrasAreas(tx: Tx, userId: string, desde: string, hasta: string): Promise<DeOtraArea[]> {
  const porModulo = new Map(avisosRegistrados().filter(([, a]) => a.delDia));
  if (!porModulo.size) return [];
  const { rows: areas } = await tx.query("select id, name, module from areas where not archived and module = any($1::text[]) order by workspace_id, position, name limit 40", [[...porModulo.keys()]]);
  const salida: DeOtraArea[] = [];
  for (const a of areas) {
    await tx.query("savepoint recuerdos_area");
    try {
      for (const r of await porModulo.get(a.module)!.delDia!({ tx, userId, area: a.id, desde, hasta })) salida.push({ ...r, area: a.id, nombre: a.name, modulo: a.module });
      await tx.query("release savepoint recuerdos_area");
    } catch {
      await tx.query("rollback to savepoint recuerdos_area");
    }
  }
  return salida;
}

export interface Recuerdo {
  id: string;
  version: number;
  dia: string;
  texto: string;
  foto: boolean;
}

/** Los días con línea entre dos fechas. `conFotos` es false con una llave: una llave nunca ve fotos. */
export async function leerRango(tx: Tx, desde: string, hasta: string, conFotos: boolean): Promise<Recuerdo[]> {
  const { rows } = await tx.query("select id, version, to_char(day, 'YYYY-MM-DD') as dia, body from memories where day between $1 and $2 order by day", [desde, hasta]);
  return conFotos ? await conFoto(tx, rows) : rows.map((r) => armar(r, false));
}

const armar = (r: { id: string; version: number; dia: string; body: string }, foto: boolean): Recuerdo => ({ id: r.id, version: r.version, dia: r.dia, texto: r.body, foto });

async function conFoto(tx: Tx, rows: { id: string; version: number; dia: string; body: string }[]): Promise<Recuerdo[]> {
  if (!rows.length) return [];
  const con = new Set((await tx.query("select memory_id from app.recuerdo_fotos_propias() where memory_id = any ($1)", [rows.map((r) => r.id)])).rows.map((r) => r.memory_id as string));
  return rows.map((r) => armar(r, con.has(r.id)));
}

/** Lo escrito esta misma fecha (mes y día) en años anteriores, del más reciente al más antiguo. */
export async function leerComoHoy(tx: Tx, hoy: string, conFotos: boolean): Promise<(Recuerdo & { anio: number; hace: string })[]> {
  const { rows } = await tx.query(
    `select id, version, to_char(day, 'YYYY-MM-DD') as dia, body from memories
      where to_char(day, 'MM-DD') = $1 and day < $2 order by day desc limit ${MAX_COMO_HOY}`,
    [hoy.slice(5), hoy],
  );
  const lista = conFotos ? await conFoto(tx, rows) : rows.map((r) => armar(r, false));
  return lista.map((r) => ({ ...r, anio: Number(r.dia.slice(0, 4)), hace: haceAnios(aniosEntre(r.dia, hoy)) }));
}
