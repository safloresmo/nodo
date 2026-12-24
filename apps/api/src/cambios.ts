import { type Pool, withActor } from "@nodo/db";
import type { Hono } from "hono";
import pg from "pg";

/** Cambios en vivo: la web abierta se entera de lo que se escribió desde otro lado. Un solo LISTEN por proceso (migración 0094). */
export interface ConfigCambios {
  pool: Pool;
  /** El id de quien tiene sesión; null sin ella. */
  sesion: (headers: Headers) => Promise<string | null>;
  latidoMs?: number;
  topePorPersona?: number;
  topeTotal?: number;
}

type Visibles = { areas: Set<string>; espacios: Set<string>; en: number };
type Suscriptor = { userId: string; enviar: (dato: string) => void };

const CANAL = "nodo_cambios";
const VIGENCIA_MS = 30_000; // cuánto dura la lista de áreas que alguien lee
const ESPERA_AL_FALLAR_MS = 3_000; // un área desconocida solo vuelve a preguntarse pasado este rato
const AGRUPAR_MS = 200;

export function montarCambios(app: Hono, config: ConfigCambios): void {
  const { pool } = config;
  const latido = config.latidoMs ?? 25_000;
  const topePorPersona = config.topePorPersona ?? 6;
  const topeTotal = config.topeTotal ?? 500;
  const suscriptores = new Set<Suscriptor>();
  const visibles = new Map<string, Visibles>();
  const cargando = new Map<string, Promise<Visibles>>();

  // lo que la persona puede leer, preguntado a la base con sus propias políticas (areas y workspaces las filtran por RLS)
  const cargar = (userId: string): Promise<Visibles> => {
    let p = cargando.get(userId);
    if (!p) {
      p = withActor(pool, { userId }, async (tx) => ({
        areas: new Set((await tx.query<{ id: string }>("select id from areas")).rows.map((r) => r.id)),
        espacios: new Set((await tx.query<{ id: string }>("select id from workspaces")).rows.map((r) => r.id)),
        en: Date.now(),
      })).then((v) => (visibles.set(userId, v), v)).finally(() => cargando.delete(userId));
      cargando.set(userId, p);
    }
    return p;
  };
  const puede = async (userId: string, espacio: string | null, area: string | null): Promise<boolean> => {
    const ve = (v: Visibles) => (area ? v.areas.has(area) : !!espacio && v.espacios.has(espacio));
    let v = visibles.get(userId);
    if (!v || Date.now() - v.en > VIGENCIA_MS) v = await cargar(userId);
    // un área que no estaba: puede ser nueva o recién compartida
    if (!ve(v) && Date.now() - v.en > ESPERA_AL_FALLAR_MS) v = await cargar(userId);
    return ve(v);
  };

  let pendientes = new Map<string, { w: string | null; a: string | null }>();
  let agrupando: ReturnType<typeof setTimeout> | undefined;
  const repartir = async (lote: { w: string | null; a: string | null }[]) => {
    for (const s of [...suscriptores]) {
      for (const { w, a } of lote) {
        if (!(await puede(s.userId, w, a).catch(() => false))) continue;
        s.enviar(JSON.stringify({ a }));
      }
    }
  };
  const recibir = (payload: string | undefined) => {
    let dato: { w?: string | null; a?: string | null };
    try {
      dato = JSON.parse(payload ?? "");
    } catch {
      return;
    }
    pendientes.set(`${dato.w}:${dato.a}`, { w: dato.w ?? null, a: dato.a ?? null });
    agrupando ??= setTimeout(() => {
      const lote = [...pendientes.values()];
      pendientes = new Map();
      agrupando = undefined;
      void repartir(lote);
    }, AGRUPAR_MS);
  };

  // la conexión de escucha existe solo mientras haya alguien conectado
  let escucha: pg.Client | null = null;
  let reintento: ReturnType<typeof setTimeout> | undefined;
  const conectar = async (tras: boolean) => {
    const c = new pg.Client({ connectionString: pool.options.connectionString, keepAlive: true });
    escucha = c;
    let caida = false;
    const caer = () => {
      if (caida) return;
      caida = true;
      if (escucha === c) escucha = null;
      c.end().catch(() => {});
      if (suscriptores.size) reintento = setTimeout(() => ((reintento = undefined), void conectar(true)), 2_000);
    };
    c.on("notification", (m) => m.channel === CANAL && recibir(m.payload));
    c.on("error", caer);
    c.on("end", caer);
    try {
      await c.connect();
      await c.query(`listen ${CANAL}`);
      // lo que pasó mientras no se escuchaba no se sabe: se avisa sin decir de qué
      if (tras) for (const s of suscriptores) s.enviar("{}");
    } catch {
      caer();
    }
  };
  const asegurar = () => {
    if (!escucha && !reintento) void conectar(false);
  };
  const soltar = () => {
    if (suscriptores.size) return;
    clearTimeout(reintento);
    reintento = undefined;
    const c = escucha;
    escucha = null;
    void c?.end().catch(() => {});
  };

  app.get("/api/v1/cambios", async (c) => {
    // solo la sesión de la web: una llave no escucha
    if (c.req.header("authorization")) return c.json({ error: "sin_sesion", mensaje: "este canal es solo para la sesión de la web" }, 401);
    const userId = await config.sesion(c.req.raw.headers);
    if (!userId) return c.json({ error: "sin_sesion", mensaje: "inicia sesión para continuar" }, 401);
    const suyos = [...suscriptores].filter((s) => s.userId === userId).length;
    if (suyos >= topePorPersona || suscriptores.size >= topeTotal) return c.json({ error: "limite", mensaje: "demasiadas pantallas abiertas a la vez" }, 429, { "retry-after": "30" });

    const cod = new TextEncoder();
    let cerrar = () => {};
    const cuerpo = new ReadableStream<Uint8Array>({
      start(ctrl) {
        const sus: Suscriptor = { userId, enviar: (dato) => escribir(`event: cambio\ndata: ${dato}\n\n`) };
        const temporizadores: ReturnType<typeof setInterval>[] = [];
        const escribir = (t: string) => {
          try {
            ctrl.enqueue(cod.encode(t));
          } catch {
            cerrar();
          }
        };
        cerrar = () => {
          if (!suscriptores.delete(sus)) return;
          temporizadores.forEach(clearInterval);
          if (![...suscriptores].some((s) => s.userId === userId)) visibles.delete(userId);
          try {
            ctrl.close();
          } catch {}
          soltar();
        };
        suscriptores.add(sus);
        asegurar();
        escribir("retry: 5000\n: listo\n\n");
        temporizadores.push(setInterval(() => escribir(": latido\n\n"), latido));
        // la sesión se vuelve a mirar: al cerrarla o vencer, el canal se corta
        temporizadores.push(setInterval(() => void config.sesion(c.req.raw.headers).then((u) => u !== userId && cerrar(), () => {}), 60_000));
        // la lista de áreas se calienta antes del primer cambio
        void cargar(userId).catch(() => {});
        c.req.raw.signal.addEventListener("abort", cerrar);
      },
      cancel: () => cerrar(),
    });
    return new Response(cuerpo, {
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", connection: "keep-alive" },
    });
  });
}
