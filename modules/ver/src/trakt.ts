import type { ContextoSync, RegistroExterno, ResultadoSync } from "@nodo/plugin-sdk";

// «Traer de Trakt» (conector `trakt`, sincronización `titulos`): usa el perfil público con la llave de la aplicación, sin iniciar sesión.
// Visto → Terminado; series a medias → Viendo (o En pausa si hace más de dos meses); pendientes → Quiero ver. El id externo es
// «serie-<id de Trakt>» o «pelicula-<id>», así volver a traer no duplica; uno escrito a mano con el mismo nombre y tipo se adopta.
// Los títulos de Ver y jugar no guardan TMDB ni IMDb, por eso se reconoce por el id de Trakt y, si no, por el nombre.
// Del servicio solo se actualiza el id y, cuando es claro, «Viendo» y «Terminado»: el resto se escribe al crear o si estaba vacío.
// Sin verificar contra una llave real: las formas salen de la documentación de la API v2 de Trakt.

export const MAX_TITULOS = 1000;
const DIAS_EN_PAUSA = 60;
const SIN_DATOS = "Trakt no devolvió datos: revisa que el Client ID sea el de tu aplicación y que el usuario sea el tuyo, con el perfil en público.";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const fecha = (iso: unknown, zona: string): string | null => {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(new Date(t));
};

/** Los episodios vistos sin contar los especiales (temporada 0). */
export function episodiosVistos(seasons: unknown): number {
  return lista(seasons).reduce((n, t) => (num(t.number) > 0 ? n + lista(t.episodes).length : n), 0);
}

function titulo(tipo: "Serie" | "Película", ficha: Obj, estado: string, extra: Obj, firme: boolean, zona: string, ultima: unknown): RegistroExterno | null {
  const trakt = num(obj(ficha.ids).trakt);
  const nombre = typeof ficha.title === "string" ? ficha.title.trim().slice(0, 120) : "";
  if (!trakt || !nombre) return null;
  const clave = `${tipo === "Serie" ? "serie" : "pelicula"}-${trakt}`;
  return {
    id: clave,
    igualA: ["nombre", "tipo"],
    // el estado solo lo manda Trakt cuando es claro; «En pausa» y «Quiero ver» no pisan lo que se eligió a mano
    propios: firme ? ["trakt_id", "estado"] : ["trakt_id"],
    datos: { nombre, tipo, estado, trakt_id: clave, tocado: fecha(ultima, zona), ...extra },
  };
}

export function convertirSerie(v: Obj, ahora: number, zona: string): RegistroExterno | null {
  const show = obj(v.show);
  const vistos = episodiosVistos(v.seasons);
  const emitidos = num(show.aired_episodes);
  const ultima = typeof v.last_watched_at === "string" ? Date.parse(v.last_watched_at) : NaN;
  const completa = emitidos > 0 && vistos >= emitidos;
  const reciente = !Number.isNaN(ultima) && ahora - ultima < DIAS_EN_PAUSA * 86_400_000;
  const estado = completa ? "Terminado" : reciente ? "Viendo" : "En pausa";
  return titulo("Serie", show, estado, { total_capitulos: emitidos > 0 && emitidos <= 5000 ? emitidos : null }, estado !== "En pausa", zona, v.last_watched_at);
}

export const convertirPelicula = (v: Obj, zona: string): RegistroExterno | null => titulo("Película", obj(v.movie), "Terminado", {}, true, zona, v.last_watched_at);
export const convertirPendiente = (tipo: "Serie" | "Película", v: Obj, zona: string): RegistroExterno | null => titulo(tipo, obj(tipo === "Serie" ? v.show : v.movie), "Quiero ver", {}, false, zona, null);

export async function traerDeTrakt(ctx: ContextoSync): Promise<ResultadoSync> {
  const usuario = String(ctx.ajustes.usuario ?? "").trim();
  const pedir = (operacion: string): Promise<unknown> =>
    ctx.llamar(operacion, { usuario }).catch((e: unknown) => {
      throw new Error(`${SIN_DATOS} (${e instanceof Error ? e.message : "sin respuesta"})`);
    });
  const [series, peliculas, pSeries, pPeliculas] = await Promise.all(["series_vistas", "peliculas_vistas", "pendientes_series", "pendientes_peliculas"].map(pedir));
  if (![series, peliculas, pSeries, pPeliculas].every(Array.isArray)) throw new Error(SIN_DATOS);
  const ahora = Date.now();
  const vistos = [
    ...lista(series).flatMap((v) => convertirSerie(v, ahora, ctx.zona) ?? []),
    ...lista(peliculas).flatMap((v) => convertirPelicula(v, ctx.zona) ?? []),
  ];
  const ya = new Set(vistos.map((r) => r.id));
  const pendientes = [
    ...lista(pSeries).flatMap((v) => convertirPendiente("Serie", v, ctx.zona) ?? []),
    ...lista(pPeliculas).flatMap((v) => convertirPendiente("Película", v, ctx.zona) ?? []),
  ].filter((r) => !ya.has(r.id));
  return { registros: [...vistos, ...pendientes].slice(0, MAX_TITULOS) };
}
