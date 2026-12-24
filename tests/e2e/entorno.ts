// El entorno de las pruebas con navegador: una base temporal, la API real sirviendo la web compilada
// y un Chromium sin ventana. Cada archivo de pruebas levanta el suyo y lo apaga al terminar.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesViajes } from "@nodo/viajes";
import { acciones as accionesMascotas } from "@nodo/mascotas";
import { accionesEstudio } from "@nodo/estudio";
import { accionesPersonas } from "@nodo/personas";
import { accionesRecuerdos } from "@nodo/recuerdos";
import { acciones as accionesVer } from "@nodo/ver";
import { acciones as accionesCasa } from "@nodo/casa";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { accionesRecetario } from "@nodo/recetario";
import { acciones as accionesImpuestos } from "@nodo/impuestos";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones, exportarDatos } from "@nodo/nucleo";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { createRegistry } from "@nodo/plugin-sdk";
import { almacenEnDisco, crearTrabajos } from "@nodo/worker";
import type { Hono } from "hono";
import { type Browser, type BrowserContext, type Page, chromium } from "playwright-core";
import { createApp } from "../../apps/api/src/app.ts";
import { authPool, createAuth, migrateAuth } from "../../apps/api/src/auth.ts";
import { serveWeb } from "../../apps/api/src/web.ts";
import { conVoz } from "../../apps/api/src/voz.ts";

// la zona de las cuentas nuevas: en una máquina en UTC, de noche el navegador ya iría en el día siguiente
process.env.TZ = "America/Mexico_City";

const RAIZ = join(import.meta.dirname, "..", "..");
const WEB = join(RAIZ, "apps", "web");
const DIST = join(WEB, "dist");

export const CODIGO = "codigo-de-prueba-e2e";
export const CLAVE = "una-clave-larga-de-prueba";

function masNuevo(dir: string): number {
  let max = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name);
    max = Math.max(max, e.isDirectory() ? masNuevo(ruta) : statSync(ruta).mtimeMs);
  }
  return max;
}

const alDia = () => existsSync(join(DIST, "index.html")) && statSync(join(DIST, "index.html")).mtimeMs >= masNuevo(join(WEB, "src"));

/** Compila la web si falta o está más vieja que su código. Varios archivos de pruebas arrancan a la vez: un candado evita compilar dos veces. */
async function compilarWeb(): Promise<void> {
  const candado = join(tmpdir(), "nodo-e2e-compilar.lock");
  const fin = Date.now() + 180_000;
  while (!alDia()) {
    if (Date.now() > fin) throw new Error("la web no terminó de compilarse");
    try {
      await mkdir(candado);
    } catch {
      // otro archivo compila; un candado de más de 3 minutos es de una corrida que murió
      if (Date.now() - statSync(candado).mtimeMs > 180_000) await rm(candado, { recursive: true, force: true });
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    try {
      if (alDia()) return;
      await new Promise<void>((resolve, reject) => {
        const hijo = spawn(process.execPath, [join(RAIZ, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: WEB, stdio: "ignore" });
        hijo.once("error", reject);
        hijo.once("exit", (codigo) => (codigo === 0 ? resolve() : reject(new Error(`vite build terminó con ${codigo}`))));
      });
    } finally {
      await rm(candado, { recursive: true, force: true });
    }
  }
}

export interface Entorno {
  /** Origen de la app, por ejemplo http://localhost:41234. */
  url: string;
  navegador: Browser;
  /** La base temporal, para lo que solo se hace con SQL de administrador. */
  base: Base;
  /** Corre una vuelta de los trabajos en segundo plano (la exportación de datos y el borrado de cuentas). */
  trabajos: () => Promise<void>;
  /** Un contexto limpio: sesión, almacenamiento y passkeys propios. */
  contexto: (opciones?: Parameters<Browser["newContext"]>[0]) => Promise<BrowserContext>;
  parar: () => Promise<void>;
}

/** `ahora` fija el reloj de las acciones: lo que dependa del día (Hoy, los avisos) no cambia con la fecha real. */
/** `finanzasDeInicio` deja que cada cuenta nueva traiga su Finanzas; por omisión se apaga para que las pruebas cuenten solo las áreas que crean. */
export async function levantar({ ahora, finanzasDeInicio = false }: { ahora?: () => Date; finanzasDeInicio?: boolean } = {}): Promise<Entorno> {
  const paradas: (() => Promise<unknown>)[] = [];
  const parar = async () => {
    for (const f of paradas.reverse()) await f().catch(() => {});
  };
  try {
    await compilarWeb();
    const base = await startDatabase();
    paradas.push(() => base.stop());
    await migrateAuth(base.adminUrl);
    const appDb = createPool(base.appUrl, 6);
    const authDb = authPool(base.authUrl);
    paradas.push(() => appDb.end(), () => authDb.end());

    // el puerto se conoce al escuchar, y el origen (las passkeys lo exigen exacto) depende de él
    let app: Hono | undefined;
    const servidor = serve({ fetch: (req) => (app ? app.fetch(req) : new Response("arrancando", { status: 503 })), port: 0 });
    paradas.push(
      () =>
        new Promise((resolve) => {
          servidor.close(resolve);
          (servidor as Server).closeAllConnections();
        }),
    );
    await new Promise<void>((resolve) => (servidor.listening ? resolve() : servidor.once("listening", resolve)));
    const url = `http://localhost:${(servidor.address() as AddressInfo).port}`;
    const auth = createAuth({ authDb, appDb, baseURL: url, secret: randomBytes(32).toString("hex"), invitation: CODIGO, rateLimit: false });
    // el límite de acciones por minuto no es lo que se prueba aquí
    // las exportaciones se arman en un trabajo; aquí no corre solo: la prueba lo mueve con `trabajos()`
    const carpeta = await mkdtemp(join(tmpdir(), "nodo-e2e-exportaciones-"));
    paradas.push(() => rm(carpeta, { recursive: true, force: true }));
    const almacen = almacenEnDisco(carpeta);
    const cola = crearTrabajos({ pool: appDb, vapid: null, exportaciones: { pool: appDb, almacen, exportador: exportarDatos, identidad: async (id) => ({ correo: (await authDb.query('select email from "user" where id::text = $1', [id])).rows[0]?.email ?? null }) } });
    const trabajos = async () => {
      await cola.programar();
      await cola.procesar();
    };
    app = createApp({ pool: appDb, auth, registry: createRegistry(conVoz([...acciones, ...accionesFinanzas, ...accionesCasa, ...accionesSalud, ...accionesTrabajo, ...accionesProyectos, ...accionesDeseados, ...accionesRecetario(accionesCasa), ...accionesImpuestos, ...accionesAuto, ...accionesViajes, ...accionesMascotas, ...accionesEstudio(accionesDeseados), ...accionesPersonas([...acciones, ...accionesCasa, ...accionesFinanzas]), ...accionesRecuerdos(), ...accionesVer])), origin: url, maxPerMinute: 1_000_000, exportaciones: almacen, ahora, sinFinanzasDeInicio: !finanzasDeInicio });
    if (!serveWeb(app, DIST)) throw new Error("falta apps/web/dist");

    const navegador = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium", headless: true, args: process.env.CI ? ["--no-sandbox"] : [] });
    paradas.push(() => navegador.close());
    return { url, navegador, base, trabajos, // sin animaciones de entrada: medir una caja a media animación da alturas como 43.99997
    contexto: (o) => navegador.newContext({ baseURL: url, reducedMotion: "reduce", ...o }), parar };
  } catch (error) {
    await parar();
    throw error;
  }
}

let contador = 0;
/** Un nombre de usuario que no se repite dentro de la corrida. */
export const usuarioNuevo = (prefijo: string) => `${prefijo}_${Date.now().toString(36)}${++contador}`;

/** Se registra por la interfaz, con el código general o con un enlace de invitación. */
export async function registrarse(page: Page, usuario: string, { enlace }: { enlace?: string } = {}): Promise<void> {
  await page.goto(enlace ? `/registro?enlace=${encodeURIComponent(enlace)}` : "/registro");
  await page.getByLabel("Nombre", { exact: true }).fill(usuario);
  await page.getByLabel("Nombre de usuario").fill(usuario);
  await page.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await page.getByLabel("Contraseña").fill(CLAVE);
  if (!enlace) await page.getByLabel("Código de invitación").fill(CODIGO);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
}

/** Llama a una acción como cualquier cliente de la API, con la sesión del navegador. */
export async function accion<T = any>(page: Page, id: string, entrada: unknown): Promise<T> {
  const res = await page.request.post(`/api/v1/acciones/${id}`, { data: entrada });
  const cuerpo = await res.json();
  if (!res.ok()) throw new Error(`${id}: ${res.status()} ${JSON.stringify(cuerpo)}`);
  return cuerpo as T;
}

/** El espacio personal de la cuenta con sesión abierta. */
export async function espacioPersonal(page: Page): Promise<string> {
  const { espacios } = await accion<{ espacios: { espacio: string; tipo: string }[] }>(page, "nucleo.listar_espacios", {});
  return espacios.find((e) => e.tipo === "personal")!.espacio;
}

const MENU = "summary[aria-label='Más opciones del área']";
/** Abre el menú de tres puntos de la cabecera de un área, si no está abierto. */
export async function abrirMenuDelArea(page: Page): Promise<void> {
  const resumen = page.locator(MENU);
  if (!(await resumen.evaluate((e) => (e.parentElement as HTMLDetailsElement).open))) await resumen.click();
}
/** Elige un renglón del menú de la cabecera de un área (administrar, notas, compartir…). */
export async function delMenu(page: Page, nombre: string, rol: "button" | "link" = "button"): Promise<void> {
  await abrirMenuDelArea(page);
  await page.getByRole(rol, { name: nombre, exact: true }).click();
}
