import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createPool, llaveroDeEntorno, reencriptarConexiones } from "@nodo/db";
import { acciones as accionesAuto, modulo as moduloAuto } from "@nodo/auto";
import { acciones as accionesViajes, modulo as moduloViajes } from "@nodo/viajes";
import { acciones as accionesMascotas, modulo as moduloMascotas } from "@nodo/mascotas";
import { accionesEstudio, modulo as moduloEstudio } from "@nodo/estudio";
import { accionesPersonas } from "@nodo/personas";
import { accionesRecuerdos } from "@nodo/recuerdos";
import { acciones as accionesVer, modulo as moduloVer } from "@nodo/ver";
import { acciones as accionesCasa, modulo as moduloCasa } from "@nodo/casa";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { accionesRecetario } from "@nodo/recetario";
import { acciones as accionesImpuestos, modulo as moduloImpuestos } from "@nodo/impuestos";
import { acciones as accionesFinanzas, modulo as moduloFinanzas } from "@nodo/finanzas";
import { acciones as accionesProyectos, modulo as moduloProyectos } from "@nodo/proyectos";
import { acciones as accionesSalud, modulo as moduloSalud } from "@nodo/salud";
import { acciones as accionesTrabajo, modulo as moduloTrabajo } from "@nodo/trabajo";
import { acciones, catalogo, configurarConexiones, exportarDatos } from "@nodo/nucleo";
import { createHash } from "node:crypto";
import { createRegistry, huellaDeModulo, listarPlantillas } from "@nodo/plugin-sdk";
import { conVoz } from "./voz.ts";
import { almacenEnDisco, crearTrabajos, estadoDeTrabajos } from "@nodo/worker";
import { createApp } from "./app.ts";
import { authPool, createAuth, olvidarClienteOAuth } from "./auth.ts";
import { horasDesdeElLatido, horasDesdeLaCopiaRemota } from "./latido.ts";
import { serveWeb } from "./web.ts";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`falta la variable ${name} (ver .env.schema)`);
  return value;
}

/** El nombre y el correo de quien responde por la instancia (aviso de privacidad); con uno solo no se publica nada a medias. */
function responsableDeLaInstancia(): { nombre: string; correo: string } | null {
  const nombre = process.env.NODO_RESPONSABLE_NOMBRE?.trim();
  const correo = process.env.NODO_RESPONSABLE_CORREO?.trim();
  return nombre && correo ? { nombre, correo } : null;
}

const baseURL = env("NODO_URL");
const appDb = createPool(env("DATABASE_URL_APP"));
const authDb = authPool(env("DATABASE_URL_AUTH"));
// las conexiones de OAuth renuevan sus tokens con la base y arman su dirección de retorno con el origen público
configurarConexiones({ pool: appDb, origen: new URL(baseURL).origin });
const auth = createAuth({
  authDb,
  appDb,
  baseURL,
  secret: env("AUTH_SECRET"),
  invitation: process.env.REGISTRO === "abierto" ? null : env("NODO_INVITACION"),
  rateLimit: true,
  registro: true,
  ipHeader: process.env.NODO_CABECERA_IP || undefined,
});
// los archivos de exportación: disco local con acceso solo del propio usuario; R2 usaría la misma interfaz
const almacen = almacenEnDisco(process.env.NODO_EXPORTACIONES || "/var/lib/nodo/exportaciones");
const registro = createRegistry(conVoz([...acciones, ...accionesFinanzas, ...accionesSalud, ...accionesCasa, ...accionesTrabajo, ...accionesProyectos, ...accionesDeseados, ...accionesRecetario(accionesCasa), ...accionesImpuestos, ...accionesAuto, ...accionesViajes, ...accionesMascotas, ...accionesEstudio(accionesDeseados), ...accionesPersonas([...acciones, ...accionesCasa, ...accionesFinanzas]), ...accionesRecuerdos(), ...accionesVer]));
// lo que siembra cada módulo, en una huella: cuando cambia, sus áreas se ponen al día solas (la de '' es la de las plantillas, para los demás)
const huellas: Record<string, string> = {
  "": createHash("sha256").update(JSON.stringify(listarPlantillas())).digest("hex").slice(0, 16),
  ...Object.fromEntries([moduloAuto, moduloViajes, moduloMascotas, moduloEstudio, moduloVer, moduloCasa, moduloImpuestos, moduloFinanzas, moduloProyectos, moduloSalud, moduloTrabajo].map((m) => [m.id, huellaDeModulo(m)])),
};
const app = createApp({ pool: appDb, auth, registry: registro, origin: new URL(baseURL).origin, responsable: responsableDeLaInstancia(), ipHeader: process.env.NODO_CABECERA_IP || undefined, registro: true, trabajos: () => estadoDeTrabajos(appDb), respaldo: () => horasDesdeElLatido(process.env.NODO_LATIDO_RESPALDO ?? "/var/lib/nodo-latido/respaldo"), respaldoRemoto: () => horasDesdeLaCopiaRemota(process.env.NODO_LATIDO_RESPALDO_REMOTO ?? "/var/lib/nodo-latido/respaldo-remoto", process.env.NODO_LATIDO_RESPALDO_REMOTO_DESDE ?? "/var/lib/nodo-latido/respaldo-remoto-desde"), exportaciones: almacen, olvidarCliente: (usuario, cliente, borrar) => olvidarClienteOAuth(authDb, usuario, cliente, borrar) });
// la web compilada: sin ella (desarrollo) la API sola responde, y la web va por Vite
const dist = process.env.NODO_WEB_DIST || join(import.meta.dirname, "..", "..", "web", "dist");
if (serveWeb(app, dist)) console.log(`Sirviendo la web de ${dist}`);
const port = Number(process.env.PORT ?? 3000);

// solo el propio equipo: el túnel entra por 127.0.0.1 y la IP del cliente viene de una cabecera que cualquiera podría falsear
const hostname = process.env.NODO_HOST || "127.0.0.1";

// la clave de las conexiones con servicios externos; sin ella esa parte queda apagada (docs/adr/0010-credenciales-de-conectores.md)
const llavero = llaveroDeEntorno();
if (!llavero) console.warn("conexiones: falta NODO_CLAVE_CONECTORES; no se pueden conectar servicios externos");
// tras rotar la clave, lo cifrado con la anterior se vuelve a cifrar con la nueva
else if (process.env.NODO_CLAVE_CONECTORES_ANTERIOR) void reencriptarConexiones(appDb, llavero).then((r) => console.log(`conexiones: ${r.hechas} vueltas a cifrar, ${r.fallidas} sin la clave anterior`), (e) => console.error("conexiones: no se pudo rotar la clave:", e instanceof Error ? e.name : "error"));

const servidor = serve({ fetch: app.fetch, port, hostname }, () => console.log(`Nodo escucha en ${hostname}:${port}`));

// los trabajos en segundo plano corren en este mismo proceso (docs/adr/0008-trabajos-en-segundo-plano.md)
const { VAPID_PUBLICA, VAPID_PRIVADA, VAPID_ASUNTO } = process.env;
const trabajos =
  process.env.NODO_TRABAJOS === "si"
    ? crearTrabajos({ pool: appDb, huellas, alDia: { registro }, vapid: VAPID_PUBLICA && VAPID_PRIVADA && VAPID_ASUNTO ? { publica: VAPID_PUBLICA, privada: VAPID_PRIVADA, asunto: VAPID_ASUNTO } : null, conectores: catalogo, llavero, logoToken: process.env.NODO_LOGOS_TOKEN || undefined, imagenes: { topePorPersona: Number(process.env.NODO_IMAGENES_MAX_MB || 100) * 1024 * 1024 }, exportaciones: { pool: appDb, almacen, exportador: exportarDatos, identidad: async (id) => ({ correo: (await authDb.query('select email from "user" where id::text = $1', [id])).rows[0]?.email ?? null }), topeDeArchivo: Number(process.env.NODO_EXPORTACION_MAX_MB || 200) * 1024 * 1024, topeTotal: Number(process.env.NODO_EXPORTACIONES_MAX_MB || 500) * 1024 * 1024 } })
    : null;
trabajos?.iniciar();

// un apagado ordenado: se deja de aceptar peticiones, el trabajo en curso termina y se cierran las conexiones
let apagando = false;
for (const senal of ["SIGINT", "SIGTERM"] as const) {
  process.once(senal, async () => {
    if (apagando) return;
    apagando = true;
    setTimeout(() => process.exit(1), 15_000).unref();
    servidor.close();
    await trabajos?.detener();
    await appDb.end();
    process.exit(0);
  });
}
