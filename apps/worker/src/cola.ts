import { type Pool, type Tx, withActor } from "@nodo/db";

// Trabajos en segundo plano dentro del proceso de la API. La cola es la tabla `jobs`
// (migración 0013): se toma un trabajo con FOR UPDATE SKIP LOCKED y un arrendamiento, así que dos procesos a la
// vez nunca hacen el mismo y uno que muere a medias lo suelta solo. Es «al menos una vez»: lo que hace un trabajo
// debe poder repetirse sin daño (por eso cada aviso se anota por dispositivo).

export interface Trabajo {
  id: string;
  kind: string;
  userId: string;
  key: string;
  intento: number;
}

export interface ContextoTrabajo extends Trabajo {
  ahora: Date;
  /** La única puerta a la base de un trabajo: una transacción con la identidad de su persona (RLS incluida). */
  actuar<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export type Manejador = (trabajo: ContextoTrabajo) => Promise<void>;

export interface OpcionesDeCola {
  pool: Pool;
  manejadores: Record<string, Manejador>;
  /** El reloj; las pruebas lo adelantan. */
  reloj?: () => Date;
  /** Cada cuánto busca trabajo listo cuando no hay nada. */
  cadaMs?: number;
  /** Cada cuánto mira a quién le toca un trabajo programado. */
  programarCadaMs?: number;
  /** Cuánto se queda un trabajo tomado antes de que otro proceso pueda recogerlo. */
  arrendamientoMs?: number;
  /** Trabajos que toma por vuelta; se ejecutan de uno en uno. */
  lote?: number;
  /** Tiempo duro de un trabajo: pasado, se da por fallido aunque su manejador siga (120 s por omisión). */
  plazoMs?: number;
  /** La huella de cada módulo (la de '' vale para los demás) que la puesta al día automática compara con la ya aplicada en cada área. */
  huellas?: Record<string, string>;
  /** Cada cuánto vuelve a buscar áreas por poner al día (cada hora por omisión; la primera vez, de inmediato). */
  alDiaCadaMs?: number;
}

export interface Cola {
  /** Mira a quién le toca algo y lo encola (una vez por ventana). */
  programar(): Promise<number>;
  /** Toma y ejecuta lo que esté listo; devuelve cuántos salieron bien y cuántos fallaron. */
  procesar(): Promise<{ hechos: number; fallidos: number }>;
  iniciar(): void;
  /** Deja de tomar trabajo y espera (hasta `esperaMs`) al que corre. Lo que quede a medias lo recoge otro por su arrendamiento. */
  detener(esperaMs?: number): Promise<void>;
}

const sinActor = <T>(pool: Pool, fn: (tx: Tx) => Promise<T>) => withActor(pool, null, fn);
const unaHora = 3_600_000;

/**
 * Lo que se guarda de un fallo: el nombre del error y, solo si es de los que escribe este código (`Error` a secas),
 * su mensaje sin direcciones, textos entre comillas ni cifras largas, en una línea y corto. Un error de la base o de
 * una biblioteca puede traer valores de un registro: de esos solo va el nombre.
 */
export function motivoDeFallo(error: unknown): string {
  if (!(error instanceof Error)) return "error";
  const nombre = error.name.replace(/[^\w]/g, "").slice(0, 40) || "Error";
  if (error.name !== "Error" && error.name !== "ErrorDeDescarga") return nombre;
  const mensaje = error.message
    .replace(/https?:\/\/\S+/g, "[dirección]")
    .replace(/["“«'][^"”»']*["”»']/g, "«…»")
    .replace(/\d{4,}/g, "…")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .slice(0, 120);
  return `${nombre}: ${mensaje}`;
}

export function crearCola(o: OpcionesDeCola): Cola {
  // la base guarda microsegundos y Date solo milisegundos: sin redondear hacia arriba, lo recién encolado parece del futuro
  const reloj = o.reloj ?? (() => new Date(Date.now() + 1));
  const lote = o.lote ?? 5;
  const plazo = o.plazoMs ?? 120_000;
  const arrendamiento = `${Math.round((o.arrendamientoMs ?? 300_000) / 1000)} seconds`;
  const tipos = Object.keys(o.manejadores);
  let parar = false;
  let ultimaPoda = 0;
  let ultimaProgramacion = 0;
  let ultimaAlDia = -Infinity;
  let temporizador: NodeJS.Timeout | undefined;
  let vuelta: Promise<void> = Promise.resolve();
  let fallosSeguidos = 0;

  async function programar(): Promise<number> {
    // sin quien haga un trabajo (faltan las claves de los avisos o de las conexiones) no se encola nada que se quede esperando
    let n = 0;
    if (o.manejadores.resumen) n += (await sinActor(o.pool, (tx) => tx.query("select app.schedule_jobs($1) as n", [reloj()]))).rows[0].n;
    if (o.manejadores.sincronizar) n += (await sinActor(o.pool, (tx) => tx.query("select app.schedule_sync_jobs($1) as n", [reloj()]))).rows[0].n;
    if (o.manejadores.webhook_leer) n += (await sinActor(o.pool, (tx) => tx.query("select app.schedule_webhook_jobs($1) as n", [reloj()]))).rows[0].n;
    if (o.manejadores.borrar_cuenta) n += (await sinActor(o.pool, (tx) => tx.query("select app.schedule_account_jobs($1) as n", [reloj()]))).rows[0].n;
    if (o.manejadores.area_al_dia && o.huellas && reloj().getTime() - ultimaAlDia >= (o.alDiaCadaMs ?? unaHora)) {
      ultimaAlDia = reloj().getTime();
      n += (await sinActor(o.pool, (tx) => tx.query("select app.schedule_area_updates($1, $2::jsonb) as n", [reloj(), JSON.stringify(o.huellas)]))).rows[0].n;
    }
    return n;
  }

  async function ejecutar(t: Trabajo): Promise<boolean> {
    const ahora = reloj();
    try {
      const manejador = o.manejadores[t.kind];
      if (!manejador) throw new Error(`no hay quien haga «${t.kind}»`);
      let corte: NodeJS.Timeout | undefined;
      const limite = new Promise<never>((_, no) => (corte = setTimeout(() => no(new Error("tiempo agotado")), plazo)));
      try {
        await Promise.race([manejador({ ...t, ahora, actuar: (fn) => withActor(o.pool, { userId: t.userId }, fn) }), limite]);
      } finally {
        clearTimeout(corte);
      }
    } catch (error) {
      // el mensaje puede traer datos de la persona: al registro va el motivo ya limpio (sin direcciones, comillas ni cifras largas) y el tipo de trabajo
      const motivo = motivoDeFallo(error);
      console.error(`trabajo «${t.kind}» falló (intento ${t.intento}): ${motivo}`);
      await sinActor(o.pool, (tx) => tx.query("select app.fail_job($1, $2, $3, $4)", [t.id, t.intento, motivo, reloj()]));
      return false;
    }
    await sinActor(o.pool, (tx) => tx.query("select app.finish_job($1, $2, $3)", [t.id, t.intento, reloj()]));
    return true;
  }

  async function procesar() {
    let hechos = 0;
    let fallidos = 0;
    while (!parar) {
      const { rows } = await sinActor(o.pool, (tx) => tx.query("select * from app.claim_jobs($1, $2, $3::interval, $4)", [reloj(), lote, arrendamiento, tipos]));
      for (const r of rows) {
        if (await ejecutar({ id: r.id, kind: r.kind, userId: r.user_id, key: r.key, intento: r.attempts })) hechos++;
        else fallidos++;
        if (parar) break;
      }
      // con el reparto una toma puede traer menos de un lote aunque quede trabajo: se sigue hasta que no haya nada
      if (rows.length === 0) break;
    }
    return { hechos, fallidos };
  }

  async function ciclo(): Promise<void> {
    let espera = o.cadaMs ?? 15_000;
    try {
      const ahora = reloj().getTime();
      if (ahora - ultimaProgramacion >= (o.programarCadaMs ?? 60_000)) {
        ultimaProgramacion = ahora;
        await programar();
      }
      await procesar();
      if (ahora - ultimaPoda >= unaHora) {
        ultimaPoda = ahora;
        await sinActor(o.pool, (tx) => tx.query("select app.prune_jobs($1)", [reloj()]));
        if (o.manejadores.imagen || o.manejadores.vista) await sinActor(o.pool, (tx) => tx.query("select app.imagenes_limpiar($1)", [reloj()]));
      }
    } catch (error) {
      // la base no contesta: se espera más cada vez, hasta cinco minutos, sin tumbar el proceso
      fallosSeguidos++;
      espera = Math.min(espera * 2 ** fallosSeguidos, 300_000);
      console.error(`trabajos: ${error instanceof Error ? error.message : "error"} (reintento en ${Math.round(espera / 1000)} s)`);
      if (!parar) temporizador = setTimeout(() => void arrancar(), espera).unref();
      return;
    }
    fallosSeguidos = 0;
    if (!parar) temporizador = setTimeout(() => void arrancar(), espera).unref();
  }
  const arrancar = () => (vuelta = ciclo());

  return {
    programar,
    procesar,
    iniciar() {
      parar = false;
      void arrancar();
    },
    async detener(esperaMs = 10_000) {
      parar = true;
      clearTimeout(temporizador);
      await Promise.race([vuelta, new Promise((r) => setTimeout(r, esperaMs).unref())]);
    },
  };
}

/** Cuántos trabajos esperan y cuántos fallaron: lo único que sale por /estado. */
export async function estadoDeTrabajos(pool: Pool): Promise<{ pendientes: number; fallidos: number }> {
  const { rows } = await sinActor(pool, (tx) => tx.query("select * from app.job_stats()"));
  return { pendientes: rows[0].pending, fallidos: rows[0].failed };
}
