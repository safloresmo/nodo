import type { ContextoSync, RegistroExterno, ResultadoSync } from "@nodo/plugin-sdk";

// La sincronización de Hevy hacia Salud (conector `hevy`, sincronización `entrenos`).
// El conector de la librería la declara y delega aquí. Cada entrenamiento de Hevy son tres niveles de registros con id
// externo estable: `<id>` (entrenamiento), `<id>:<i>` (el i-ésimo ejercicio) y `<id>:<i>:<j>` (su j-ésima serie), de
// modo que traerlo otra vez no duplica nada, un cambio en Hevy se aplica con la versión leída y lo que Hevy quitó se
// archiva. Las huellas de «yo» (`hevy|<id>`, `hevy|<id>|<i>`) se reconocen como las mismas.
//
// Sin verificar contra una llave real de Hevy: la forma de las respuestas (páginas de 10, `events` con `updated` y
// `deleted`) sale de la documentación y de lo que el proyecto anterior ya leía.

/** Cuántas páginas de 10 se piden por corrida: con el tope de 30 llamadas por minuto de la conexión sobra. */
export const PAGINAS_POR_CORRIDA = 6;

type Sets = { type?: string; weight_kg?: unknown; reps?: unknown; rpe?: unknown; duration_seconds?: unknown; distance_meters?: unknown }[];
export interface EntrenoDeHevy {
  id?: unknown;
  title?: unknown;
  start_time?: unknown;
  end_time?: unknown;
  exercises?: { title?: unknown; exercise_template_id?: unknown; sets?: Sets }[];
}
/** Hevy a veces manda los números como texto: «80» vale 80; lo que no es número queda en null. */
const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const rango = (v: number | null, minimo: number, maximo: number): number | null => (v !== null && v >= minimo && v <= maximo ? v : null);
const TIPO_DE_SERIE: Record<string, string> = { warmup: "calentamiento", failure: "fallo", dropset: "descenso", normal: "normal" };
const texto = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null);

/** Un entrenamiento de Hevy a los registros de Salud: el entrenamiento, sus ejercicios y sus series, en ese orden. null si no trae id o fecha. */
export function convertirEntreno(w: EntrenoDeHevy, zona: string): RegistroExterno[] | null {
  const id = texto(w.id, 64);
  const inicio = typeof w.start_time === "string" ? new Date(w.start_time) : null;
  if (!id || !inicio || Number.isNaN(inicio.getTime())) return null;
  const fin = typeof w.end_time === "string" ? new Date(w.end_time) : null;
  const minutos = fin && !Number.isNaN(fin.getTime()) ? rango(Math.round((fin.getTime() - inicio.getTime()) / 60000), 1, 1440) : null;
  const ejercicios = w.exercises ?? [];

  const registros: RegistroExterno[] = [];
  const idsEjercicio: string[] = [];
  const idsSerie: string[] = [];
  let conCarga = false;
  ejercicios.forEach((x, i) => {
    const eid = `${id}:${i}`;
    idsEjercicio.push(eid);
    registros.push({
      id: eid,
      coleccion: "ejercicios",
      refs: { entreno: { coleccion: "entrenos", id } },
      huellasAnteriores: [`hevy|${id}|${i}`],
      igualA: ["entreno", "orden"],
      datos: { orden: Math.min(i + 1, 200), nombre: texto(x.title, 120) ?? "Ejercicio", plantilla: texto(x.exercise_template_id, 64) },
    });
    (x.sets ?? []).forEach((s, j) => {
      const peso = rango(num(s.weight_kg), 0, 1000);
      const reps = rango(num(s.reps) === null ? null : Math.round(num(s.reps)!), 0, 1000);
      const rpeBruto = num(s.rpe);
      const rpe = rpeBruto !== null && rpeBruto >= 1 && rpeBruto <= 10 && rpeBruto * 2 === Math.round(rpeBruto * 2) ? rpeBruto : null;
      const duracion = rango(num(s.duration_seconds) === null ? null : Math.round(num(s.duration_seconds)!), 0, 86400);
      const distancia = rango(num(s.distance_meters), 0, 1_000_000);
      // una serie sin nada medido no es una serie (la base la rechazaría)
      if (peso === null && reps === null && duracion === null && distancia === null) return;
      if ((peso ?? 0) > 0 || (reps ?? 0) > 0) conCarga = true;
      const sid = `${eid}:${j}`;
      idsSerie.push(sid);
      registros.push({
        id: sid,
        coleccion: "series",
        refs: { ejercicio: { coleccion: "ejercicios", id: eid } },
        huellasAnteriores: [],
        igualA: ["ejercicio", "orden"],
        datos: { orden: Math.min(j + 1, 200), tipo: TIPO_DE_SERIE[s.type ?? "normal"] ?? "normal", peso_kg: peso, repeticiones: reps, rpe, duracion_seg: duracion, distancia_m: distancia },
      });
    });
  });

  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(inicio);
  const entreno: RegistroExterno = {
    id,
    coleccion: "entrenos",
    huellasAnteriores: [`hevy|${id}`],
    igualA: ["inicio", "origen"],
    datos: { fecha: dia, actividad: texto(w.title, 120) ?? "Entrenamiento", tipo: conCarga || !idsSerie.length ? "Fuerza" : "Cardio", minutos, inicio: inicio.toISOString().replace(/\.\d{3}Z$/, "Z"), origen: "hevy" },
    quita: [{ coleccion: "ejercicios", prefijo: `${id}:`, menos: idsEjercicio }, { coleccion: "series", prefijo: `${id}:`, menos: idsSerie }],
  };
  return [entreno, ...registros];
}

/** Hevy borró un entrenamiento: se archiva con todo lo suyo. */
const borrado = (id: string): RegistroExterno => ({ id, coleccion: "entrenos", datos: {}, archivado: true, huellasAnteriores: [`hevy|${id}`], quita: [{ coleccion: "ejercicios", prefijo: `${id}:`, menos: [] }, { coleccion: "series", prefijo: `${id}:`, menos: [] }] });

interface Posicion {
  /** Desde cuándo se piden los cambios; null mientras la primera carga no termina. */
  desde: string | null;
  /** La página por la que sigue la carga o la lectura de cambios. */
  pagina: number;
  /** Cuándo empezó la carga inicial: los cambios se piden desde ahí. */
  inicio?: string;
}
const posicionDe = (p: unknown): Posicion => {
  const o = (p ?? {}) as Partial<Posicion>;
  return { desde: typeof o.desde === "string" ? o.desde : null, pagina: Number.isInteger(o.pagina) && o.pagina! >= 1 ? o.pagina! : 1, ...(typeof o.inicio === "string" ? { inicio: o.inicio } : {}) };
};

/**
 * La primera vez trae los entrenamientos de más nuevo a más viejo, hasta 6 páginas por corrida; cuando acaban, pide solo
 * los cambios desde que empezó la carga. Una corrida que no alcanza a leer todo guarda la página por la que sigue.
 */
export async function traerDeHevy(ctx: ContextoSync): Promise<ResultadoSync> {
  const p = posicionDe(ctx.posicion);
  const registros: RegistroExterno[] = [];
  const ahora = ctx.ahora.toISOString().replace(/\.\d{3}Z$/, "Z");
  const inicio = p.inicio ?? ahora;
  let pagina = p.pagina;
  let quedan = false;
  for (let n = 0; n < PAGINAS_POR_CORRIDA; n++) {
    if (p.desde) {
      const r = (await ctx.llamar("cambios_desde", { page: pagina, pageSize: 10, since: p.desde })) as { page_count?: number; events?: { type?: string; workout?: EntrenoDeHevy; id?: unknown }[] };
      for (const ev of r.events ?? []) {
        if (ev.type === "deleted") {
          const id = texto(ev.id ?? ev.workout?.id, 64);
          if (id) registros.push(borrado(id));
        } else if (ev.workout) {
          const c = convertirEntreno(ev.workout, ctx.zona);
          if (c) registros.push(...c);
        }
      }
      quedan = pagina < (r.page_count ?? 1);
    } else {
      const r = (await ctx.llamar("listar_entrenos", { page: pagina, pageSize: 10 })) as { page_count?: number; workouts?: EntrenoDeHevy[] };
      for (const w of r.workouts ?? []) {
        const c = convertirEntreno(w, ctx.zona);
        if (c) registros.push(...c);
      }
      quedan = pagina < (r.page_count ?? 1);
    }
    if (!quedan) break;
    pagina++;
  }
  if (quedan) return { registros, posicion: { desde: p.desde, pagina, inicio } satisfies Posicion };
  // todo leído: la próxima vez solo los cambios desde que empezó esta lectura (lo escrito dos veces no duplica: tiene huella)
  return { registros, posicion: { desde: p.desde ? ahora : inicio, pagina: 1 } satisfies Posicion };
}
