// Aplica las migraciones en un servidor. Lo corre el usuario postgres del sistema, por el
// socket local, así que no hace falta ninguna contraseña de administrador.
import { migrate } from "@nodo/db";
import { marcarOperador, migrateAuth } from "./src/auth.ts";

const admin = process.env.DATABASE_URL_ADMIN ?? "postgres:///nodo?host=/var/run/postgresql";
const clave = (url?: string) => (url ? decodeURIComponent(new URL(url).password) : undefined);

const aplicadas = await migrate(admin, { app: clave(process.env.DATABASE_URL_APP), auth: clave(process.env.DATABASE_URL_AUTH) });
await migrateAuth(admin);
console.log(aplicadas.length ? `migraciones aplicadas: ${aplicadas.join(", ")}` : "la base ya estaba al día");

// Sin verificación de correo en el registro, la garantía es que la cuenta ya exista: nadie más puede repetir ese correo.
const operador = process.env.NODO_OPERADOR?.trim();
if (operador) console.log((await marcarOperador(admin, operador)) ? "operador: cuenta marcada" : "operador: no hay cuenta con ese correo todavía");
