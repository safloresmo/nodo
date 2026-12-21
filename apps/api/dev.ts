// Arranque local: un Postgres 18 persistente en .datos/ y el servidor encima.
// Solo para desarrollar. En producción la base y los secretos llegan de fuera (ver .env.schema).
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { migrate } from "@nodo/db";
import EmbeddedPostgres from "embedded-postgres";
import { generarClavesVapid } from "@nodo/worker";
import { migrateAuth } from "./src/auth.ts";

// NODO_DATOS permite tener varias bases locales a la vez (una por tarea en curso)
const datos = process.env.NODO_DATOS ?? join(import.meta.dirname, "..", "..", ".datos");
const pgDir = join(datos, "pg");
const dbPort = Number(process.env.NODO_DB_PORT ?? 54329);
const nueva = !existsSync(pgDir);
await mkdir(datos, { recursive: true });

// Las contraseñas de la base se renuevan en cada arranque; el secreto de sesiones se guarda
// para que reiniciar no cierre las sesiones abiertas.
const clave = () => randomBytes(18).toString("hex");
const archivo = async (nombre: string) => {
  const ruta = join(datos, nombre);
  if (!existsSync(ruta)) await writeFile(ruta, clave(), { mode: 0o600 });
  return (await readFile(ruta, "utf8")).trim();
};
const admin = await archivo("clave-admin");
const [app, auth] = [clave(), clave()];

const servidor = new EmbeddedPostgres({ databaseDir: pgDir, user: "postgres", password: admin, port: dbPort, persistent: true, onLog: () => {} });
if (nueva) await servidor.initialise();
await servidor.start();
if (nueva) await servidor.createDatabase("nodo");

const url = (rol: string, pass: string) => `postgres://${rol}:${pass}@127.0.0.1:${dbPort}/nodo`;
await migrate(url("postgres", admin), { app, auth });
await migrateAuth(url("postgres", admin));

process.env.DATABASE_URL_APP = url("nodo_app", app);
process.env.DATABASE_URL_AUTH = url("nodo_auth", auth);
process.env.AUTH_SECRET = await archivo("secreto-sesiones");
process.env.NODO_URL ??= `http://localhost:${process.env.PORT ?? 3000}`;
process.env.NODO_INVITACION ??= "desarrollo";
// la clave de las conexiones con servicios externos: una por carpeta de datos, para que lo conectado sobreviva a los reinicios
process.env.NODO_CLAVE_CONECTORES ??= createHash("sha256").update(await archivo("clave-conectores")).digest("base64");
// las exportaciones de datos de cada persona, junto a la base local
process.env.NODO_EXPORTACIONES ??= join(datos, "exportaciones");
// avisos y trabajos en local: claves de usar y tirar si no hay unas de verdad
process.env.NODO_TRABAJOS ??= "si";
if (!process.env.VAPID_PUBLICA || !process.env.VAPID_PRIVADA) {
  const { publica, privada } = await generarClavesVapid();
  Object.assign(process.env, { VAPID_PUBLICA: publica, VAPID_PRIVADA: privada, VAPID_ASUNTO: "mailto:desarrollo@localhost" });
}

for (const senal of ["SIGINT", "SIGTERM"] as const) {
  process.once(senal, async () => {
    await servidor.stop();
    process.exit(0);
  });
}

await import("./src/server.ts");
console.log(`Código de invitación para registrarse: ${process.env.NODO_INVITACION}`);
