import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { migrate } from "../src/index.ts";

export type Base = { appUrl: string; authUrl: string; adminUrl: string; admin: () => Promise<pg.Client>; stop: () => Promise<void>; /** Aplica las migraciones que faltan (cuando se arrancó con `hasta`). */ migrar: () => Promise<string[]> };

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** Un Postgres real, desechable, con las migraciones aplicadas. Vive en una carpeta temporal. */
export async function startDatabase(hasta?: string): Promise<Base> {
  const dir = await mkdtemp(join(tmpdir(), "nodo-pg-"));
  const adminPassword = randomBytes(12).toString("hex");
  const appPassword = randomBytes(12).toString("hex");
  const authPassword = randomBytes(12).toString("hex");
  // entre elegir un puerto libre y usarlo, otra corrida simultánea puede tomarlo: Postgres sale y la librería falla sin
  // mensaje. Se elige justo antes de arrancar y se reintenta con otro.
  let server!: EmbeddedPostgres;
  let port = 0;
  for (let intento = 0; ; intento++) {
    port = await freePort();
    server = new EmbeddedPostgres({ databaseDir: join(dir, "data"), user: "postgres", password: adminPassword, port, persistent: false, onLog: () => {} });
    if (intento === 0) await server.initialise();
    try {
      await server.start();
      break;
    } catch (causa) {
      if (intento === 2) throw new Error(`la base de pruebas no arrancó (último puerto probado: ${port})`, { cause: causa });
    }
  }
  await server.createDatabase("nodo");
  const adminUrl = `postgres://postgres:${adminPassword}@127.0.0.1:${port}/nodo`;
  await migrate(adminUrl, { app: appPassword, auth: authPassword }, hasta);
  return {
    appUrl: `postgres://nodo_app:${appPassword}@127.0.0.1:${port}/nodo`,
    authUrl: `postgres://nodo_auth:${authPassword}@127.0.0.1:${port}/nodo`,
    adminUrl,
    admin: async () => {
      const client = new pg.Client({ connectionString: adminUrl });
      await client.connect();
      return client;
    },
    migrar: () => migrate(adminUrl),
    stop: async () => {
      await server.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
