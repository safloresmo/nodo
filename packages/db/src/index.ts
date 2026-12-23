import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { olvidarDinero } from "./dinero.ts";
import { fromInvariant } from "./errors.ts";

/** Quien actúa: una persona y, si entra con llave, la llave (que solo puede recortarle el permiso). */
export type Actor = { userId: string; keyId?: string };
export type Tx = pg.PoolClient;
export type Pool = pg.Pool;

/** Hoy en la zona de quien actúa (la de su perfil; UTC si no tiene), como AAAA-MM-DD. */
export async function hoyDe(tx: Tx, ahora: Date = new Date()): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return new Intl.DateTimeFormat("en-CA", { timeZone: rows[0]?.timezone ?? "UTC" }).format(ahora);
}

/** Aplica las migraciones pendientes (hasta la que empiece con `hasta`, si se da) como superusuario y fija las contraseñas de los roles que se den. */
export async function migrate(adminUrl: string, passwords: { app?: string; auth?: string } = {}, hasta?: string, carpeta = new URL("../migrations/", import.meta.url)): Promise<string[]> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const applied: string[] = [];
  try {
    await admin.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const dir = carpeta;
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql") && (!hasta || f.slice(0, hasta.length) <= hasta)).sort();
    for (const name of files) {
      const done = await admin.query("select 1 from schema_migrations where name = $1", [name]);
      if (done.rowCount) continue;
      await admin.query("begin");
      try {
        await admin.query(await readFile(new URL(name, dir), "utf8"));
        await admin.query("insert into schema_migrations (name) values ($1)", [name]);
        await admin.query("commit");
        applied.push(name);
      } catch (error) {
        await admin.query("rollback");
        throw error;
      }
    }
    for (const [role, password] of [["nodo_app", passwords.app], ["nodo_auth", passwords.auth]] as const) {
      if (password) await admin.query(`alter role ${role} password ${admin.escapeLiteral(password)}`);
    }
  } finally {
    await admin.end();
  }
  return applied;
}

/** Conexiones de la aplicación. La URL debe ser la de nodo_app, nunca la del superusuario. */
export function createPool(appUrl: string, max = 10, statementTimeoutMs = 60_000): pg.Pool {
  // una sentencia que tarda más de 60 s se corta (0: sin tope, para las herramientas de línea de comandos que importan todo en una transacción)
  return keepAlive(new pg.Pool({ connectionString: appUrl, max, statement_timeout: statementTimeoutMs }));
}

/**
 * Un pool sin quien escuche sus errores tumba el proceso cuando la base corta una conexión
 * en reposo (un reinicio de Postgres, por ejemplo). El pool ya descarta esa conexión solo.
 * Una conexión prestada no la escucha el pool: lleva su propio oyente, y la consulta que la usa recibe el error.
 */
export function keepAlive(pool: pg.Pool): pg.Pool {
  pool.on("connect", (client) => client.on("error", () => {}));
  pool.on("error", (error) => console.error("conexión con la base perdida:", error.message));
  return pool;
}

/**
 * La única forma de hablar con la base: una transacción con el actor fijado.
 * El actor vive solo dentro de la transacción (set_config local), así que una conexión
 * devuelta al pool no arrastra al usuario anterior.
 */
export async function withActor<T>(pool: pg.Pool, actor: Actor | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  olvidarDinero(tx);
  try {
    await tx.query("begin");
    if (actor) await tx.query("select set_config('app.user_id', $1, true), set_config('app.key_id', $2, true)", [actor.userId, actor.keyId ?? ""]);
    const result = await fn(tx);
    await tx.query("commit");
    return result;
  } catch (error) {
    await tx.query("rollback").catch(() => {});
    // una restricción diferida falla en el commit, no en la sentencia
    throw fromInvariant(error);
  } finally {
    tx.release();
  }
}

export * from "./changes.ts";
export * from "./errors.ts";
export * from "./definitions.ts";
export * from "./dinero.ts";
export * from "./tableros-de-fabrica.ts";
export * from "./keys.ts";
export * from "./secretos.ts";
export * from "./conexiones.ts";
export * from "./amigos.ts";
