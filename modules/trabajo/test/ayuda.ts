import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { lunesDe, sumarDias } from "../src/calculos.ts";
import { acciones } from "../src/index.ts";

// Lo que comparten las pruebas con Postgres real: tres cuentas y una ajena, un área de Trabajo con las dos partes, y cómo
// correr una acción como alguien (con la confirmación que pide el dinero, como la daría la persona en pantalla).

export const Z = "America/Mexico_City";
export const HOY = new Intl.DateTimeFormat("en-CA", { timeZone: Z }).format(new Date());
export const LUNES = lunesDe(HOY);
/** Un día relativo al lunes de esta semana: d(-7) es el lunes pasado, d(2) el miércoles de esta semana. */
export const d = (n: number): string => sumarDias(LUNES, n);
export const registro = createRegistry(acciones);

export interface Mundo {
  base: Base;
  pool: Pool;
  ana: Actor;
  beto: Actor;
  carla: Actor;
  ajena: Actor;
  espacio: string;
  area: string;
  cols: Record<string, string>;
  tableros: string[];
  correr: (actor: Actor, id: string, entrada?: unknown) => Promise<any>;
  /** Como la persona en pantalla: si la acción pide confirmación, la repite con el código. */
  confirmada: (actor: Actor, id: string, entrada?: unknown) => Promise<any>;
  sql: <T = any>(texto: string, params?: unknown[]) => Promise<T[]>;
  registrosDe: (clave: string) => Promise<any[]>;
  cerrar: () => Promise<void>;
}

export const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));

export async function preparar(partes: ("turnos" | "tareas" | "nomina")[] = ["turnos", "tareas", "nomina"]): Promise<Mundo> {
  const base = await startDatabase();
  const pool = createPool(base.appUrl, 8);
  const ana: Actor = { userId: randomUUID() };
  const beto: Actor = { userId: randomUUID() };
  const carla: Actor = { userId: randomUUID() };
  const ajena: Actor = { userId: randomUUID() };
  const espacio = await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[beto, "beto", "Beto"], [carla, "carla", "Carla"], [ajena, "ajena", "Ajena"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const nueva = (await runAction(pool, registro, ana, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes, motivo: "preparo la prueba" })) as any;
  const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
    const admin = await base.admin();
    try {
      return (await admin.query(texto, params)).rows;
    } finally {
      await admin.end();
    }
  };
  for (const [quien, nivel] of [[beto, "write"], [carla, "read"]] as const) {
    await sql("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, quien.userId]);
    await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, $4)", [nueva.area, espacio, quien.userId, nivel]);
  }
  const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, `trabajo.${id}`, { area: nueva.area, ...(entrada as object) }) as Promise<any>;
  const confirmada = async (actor: Actor, id: string, entrada: unknown = {}) => {
    try {
      return await correr(actor, id, entrada);
    } catch (e) {
      const codigo = e instanceof DomainError && e.code === "invalido" ? (e.detail as { confirmacion?: string } | undefined)?.confirmacion : undefined;
      if (codigo) return correr(actor, id, { ...(entrada as object), confirmacion: codigo });
      throw e;
    }
  };
  return {
    base,
    pool,
    ana,
    beto,
    carla,
    ajena,
    espacio,
    area: nueva.area,
    cols: nueva.colecciones,
    tableros: nueva.tableros,
    correr,
    confirmada,
    sql,
    registrosDe: (clave) => sql("select id, version, data, archived, created_by from records where collection_id = $1 order by id", [nueva.colecciones[clave]]),
    cerrar: async () => {
      await pool.end();
      await base.stop();
    },
  };
}

/**
 * Un área de Finanzas de mentira con un ingreso (lo único que «ligar_recibo» lee de ella): el módulo de Finanzas no está en este
 * registro. Se escribe saltando los disparadores de Finanzas, que piden cuentas que aquí no hacen falta.
 */
export async function ingresoDeFinanzas(m: Mundo, importe: number, extra: Record<string, unknown> = {}, huella?: string): Promise<{ area: string; id: string; colecciones: string }> {
  const admin = await m.base.admin();
  try {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const area = (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [m.espacio])).rows[0].id;
    const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'movimientos', 'Movimientos', '{\"campos\":{}}', 'finanzas') returning id", [m.espacio, area])).rows[0].id;
    const id = (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by, fingerprint) values ($1, $2, $3, $4, $5, $6) returning id", [m.espacio, area, col, JSON.stringify({ clase: "ingreso", importe, moneda: "MXN", fecha: HOY, ...extra }), m.ana.userId, huella ?? null])).rows[0].id;
    await admin.query("commit");
    return { area, id, colecciones: col };
  } finally {
    await admin.end();
  }
}

/**
 * Un área de Finanzas de mentira con una cuenta y, si se quiere, un ingreso en ella: lo único que «ligar_fondo» y la entrega del
 * fondo leen de Finanzas. Se escribe saltando los disparadores de Finanzas, que piden cuentas completas que aquí no hacen falta.
 */
export async function cuentaDeFinanzas(m: Mundo, nombre = "Fondo de ahorro", clase = "inversion", moneda = "MXN", area?: string): Promise<{ area: string; cuenta: string; movimientos: string }> {
  const admin = await m.base.admin();
  try {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const a = area ?? (await admin.query("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [m.espacio])).rows[0].id;
    const cols = (await admin.query("select key, id from collections where area_id = $1", [a])).rows;
    const col = async (key: string) => cols.find((c) => c.key === key)?.id ?? (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, '{\"campos\":{}}', 'finanzas') returning id", [m.espacio, a, key])).rows[0].id;
    const cuentas = await col("cuentas");
    const movimientos = await col("movimientos");
    const cuenta = (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [m.espacio, a, cuentas, JSON.stringify({ nombre, clase, moneda }), m.ana.userId])).rows[0].id;
    await admin.query("commit");
    return { area: a, cuenta, movimientos };
  } finally {
    await admin.end();
  }
}

/** Un movimiento de Finanzas de mentira (un depósito) en un área de las que hace «cuentaDeFinanzas». */
export async function movimientoDeFinanzas(m: Mundo, f: { area: string; cuenta: string; movimientos: string }, importe: number, fecha: string, extra: Record<string, unknown> = {}, huella?: string): Promise<string> {
  const admin = await m.base.admin();
  try {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    const id = (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by, fingerprint) values ($1, $2, $3, $4, $5, $6) returning id", [m.espacio, f.area, f.movimientos, JSON.stringify({ clase: "ingreso", importe, moneda: "MXN", fecha, cuenta: f.cuenta, ...extra }), m.ana.userId, huella ?? null])).rows[0].id;
    await admin.query("commit");
    return id;
  } finally {
    await admin.end();
  }
}
