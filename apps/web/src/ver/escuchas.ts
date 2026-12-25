// Lo que contesta Last.fm (user.getRecentTracks, getTopArtists, getTopTracks), reducido a lo que se dibuja. Nada se guarda en Nodo.

export interface Escuchado {
  nombre: string;
  /** El artista de una canción; null en un artista. */
  de: string | null;
  veces: number | null;
}
export interface Sonando {
  nombre: string;
  de: string | null;
  /** Suena ahora mismo. */
  ahora: boolean;
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const lista = (v: unknown): Record<string, any>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : v && typeof v === "object" ? [v as Record<string, any>] : []);

/** Last.fm responde con `{ error, message }` cuando algo falla (usuario inexistente, llave mala). */
export const errorDeLastfm = (r: unknown): string | null => {
  const e = r as { error?: unknown; message?: unknown } | null;
  return e && e.error !== undefined ? (texto(e.message) ?? "Last.fm no pudo responder.") : null;
};

/** Los reproducidos de un periodo: artistas (`topartists.artist`) o canciones (`toptracks.track`). */
export function masEscuchados(r: unknown, clave: "topartists" | "toptracks"): Escuchado[] {
  const c = (r as Record<string, any> | null)?.[clave];
  return lista(c?.[clave === "topartists" ? "artist" : "track"]).flatMap((x) => {
    const nombre = texto(x.name);
    const veces = Number(x.playcount);
    return nombre ? [{ nombre, de: clave === "toptracks" ? texto(x.artist?.name ?? x.artist?.["#text"]) : null, veces: Number.isFinite(veces) ? veces : null }] : [];
  });
}

/** Lo último que sonó: la primera canción de `recenttracks.track`, con la marca de «suena ahora» (`@attr.nowplaying`). */
export function ultimaSonada(r: unknown): Sonando | null {
  const x = lista((r as Record<string, any> | null)?.recenttracks?.track)[0];
  const nombre = texto(x?.name);
  return x && nombre ? { nombre, de: texto(x.artist?.["#text"] ?? x.artist?.name), ahora: x["@attr"]?.nowplaying === "true" } : null;
}
