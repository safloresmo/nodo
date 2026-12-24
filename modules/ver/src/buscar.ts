import { DomainError } from "@nodo/core";
import { type Descarga, type OpcionesDeRed, descargar } from "@nodo/plugin-sdk";

// Búsqueda de series y anime para llenar un título: TVmaze (series) y AniList (anime y sus películas), ambos sin llave. El servidor
// pregunta con tiempo y bytes acotados, recuerda lo pedido unos minutos y nunca manda datos de la persona, solo lo que se escribió
// para buscar. Un fallo nunca impide añadir el título a mano. TVmaze pide citarlo (CC BY-SA 4.0): cada candidato trae «fuente» y «enlace».

const AGENTE = "Nodo";
const TVMAZE = "https://api.tvmaze.com";
const ANILIST = "https://graphql.anilist.co";
const MINUTOS_EN_CACHE = 10;

export interface Candidato {
  nombre: string;
  tipo: "Serie" | "Película";
  fuente: "TVmaze" | "AniList";
  /** https, para que Nodo la baje al guardar; null si no hay. */
  portada: string | null;
  /** null cuando la fuente no lo sabe (una serie en emisión sin temporada cerrada). */
  total_capitulos: number | null;
  minutos_capitulo: number | null;
  /** AAAA-MM-DD del próximo capítulo, si ya está anunciado. */
  proximo: string | null;
  anio: number | null;
  enlace: string | null;
}

export type Pedir = (url: string, cuerpo?: string) => Promise<Pick<Descarga, "estado" | "cuerpo">>;

export const pedirDeVerdad = (red?: OpcionesDeRed): Pedir => (url, cuerpo) =>
  descargar(url, { tiempoMs: 8000, ...red }, { maxBytes: 400_000, parcial: false, agente: AGENTE, aceptar: "application/json", ...(cuerpo === undefined ? {} : { cuerpo }) });

const texto = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const entero = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= max ? v : null);
const https = (v: unknown): string | null => {
  const t = texto(v, 500);
  return t && /^https:\/\//.test(t) ? t : null;
};
const fechaDe = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const anioDe = (v: unknown): number | null => (typeof v === "string" && /^\d{4}/.test(v) ? Number(v.slice(0, 4)) : null);
const registro = (v: unknown): Record<string, any> | null => (v && typeof v === "object" ? (v as Record<string, any>) : null);

/** Una serie de TVmaze con sus temporadas y su próximo capítulo incrustados (`shows/<id>?embed[]=seasons&embed[]=nextepisode`). */
export function candidatoDeTvmaze(cuerpo: unknown): Candidato | null {
  const s = registro(cuerpo);
  const nombre = texto(s?.name);
  if (!s || !nombre) return null;
  const temporadas: unknown[] = Array.isArray(s._embedded?.seasons) ? s._embedded.seasons : [];
  const ordenes = temporadas.map((t) => entero(registro(t)?.episodeOrder, 5000));
  // solo se suma si todas las temporadas dicen cuántos capítulos tienen: una en emisión no lo sabe y un total a medias engaña
  const total = temporadas.length > 0 && ordenes.every((n) => n !== null) ? ordenes.reduce<number>((a, n) => a + (n ?? 0), 0) : null;
  return {
    nombre,
    tipo: "Serie",
    fuente: "TVmaze",
    portada: https(s.image?.medium),
    total_capitulos: total,
    minutos_capitulo: entero(s.averageRuntime, 600) ?? entero(s.runtime, 600),
    proximo: fechaDe(s._embedded?.nextepisode?.airdate),
    anio: anioDe(s.premiered),
    enlace: https(s.url),
  };
}

const diaDe = (segundos: number): string => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Mexico_City" }).format(new Date(segundos * 1000));

/** Lo que responde AniList a `Page.media`. */
export function candidatosDeAnilist(cuerpo: unknown): Candidato[] {
  const lista = registro(cuerpo)?.data?.Page?.media;
  if (!Array.isArray(lista)) return [];
  const salida: Candidato[] = [];
  for (const m of lista.slice(0, 5)) {
    const nombre = texto(m?.title?.english) ?? texto(m?.title?.romaji);
    if (!nombre) continue;
    const sig = m.nextAiringEpisode?.airingAt;
    salida.push({
      nombre,
      tipo: m.format === "MOVIE" ? "Película" : "Serie",
      fuente: "AniList",
      portada: https(m.coverImage?.large),
      total_capitulos: m.format === "MOVIE" ? null : entero(m.episodes, 5000),
      minutos_capitulo: entero(m.duration, 600),
      proximo: typeof sig === "number" && sig > 0 ? diaDe(sig) : null,
      anio: entero(m.startDate?.year, 2200),
      enlace: https(m.siteUrl),
    });
  }
  return salida;
}

const CONSULTA = "query($q:String){Page(perPage:5){media(search:$q,type:ANIME,sort:SEARCH_MATCH){title{romaji english}format episodes duration coverImage{large}nextAiringEpisode{airingAt}startDate{year}siteUrl}}}";

async function json(pedir: Pedir, url: string, cuerpo?: string): Promise<unknown> {
  const r = await pedir(url, cuerpo);
  if (r.estado !== 200) throw new Error(`respondió ${r.estado}`);
  return JSON.parse(new TextDecoder().decode(r.cuerpo));
}

// TVmaze admite 20 peticiones cada 10 s por dirección: una búsqueda gasta hasta 4, así que se frena aquí antes de pasarse.
const marcas: number[] = [];
function hayCupo(gasto: number): boolean {
  const ahora = Date.now();
  while (marcas.length && ahora - marcas[0]! > 10_000) marcas.shift();
  if (marcas.length + gasto > 18) return false;
  for (let i = 0; i < gasto; i++) marcas.push(ahora);
  return true;
}

async function deTvmaze(q: string, pedir: Pedir): Promise<Candidato[]> {
  if (!hayCupo(4)) throw new Error("demasiadas búsquedas seguidas");
  const encontrados = await json(pedir, `${TVMAZE}/search/shows?q=${encodeURIComponent(q)}`);
  const ids = (Array.isArray(encontrados) ? encontrados : []).slice(0, 3).map((x) => registro(x)?.show?.id).filter((id): id is number => Number.isInteger(id));
  const detalle = await Promise.all(ids.map((id) => json(pedir, `${TVMAZE}/shows/${id}?embed[]=seasons&embed[]=nextepisode`).catch(() => null)));
  return detalle.map(candidatoDeTvmaze).filter((c): c is Candidato => c !== null);
}

const deAnilist = async (q: string, pedir: Pedir): Promise<Candidato[]> => candidatosDeAnilist(await json(pedir, ANILIST, JSON.stringify({ query: CONSULTA, variables: { q } })));

const recordadas = new Map<string, { hasta: number; valor: Candidato[] }>();

/** Series (TVmaze) y anime (AniList) que coinciden con lo escrito. Si una fuente falla, responde con la otra; si fallan las dos, «no_disponible». */
export async function buscarTitulo(consulta: string, pedir: Pedir = pedirDeVerdad()): Promise<{ candidatos: Candidato[]; sin_respuesta: string[] }> {
  const q = consulta.trim();
  const guardada = recordadas.get(q.toLowerCase());
  if (guardada && guardada.hasta > Date.now()) return { candidatos: guardada.valor, sin_respuesta: [] };
  const [tv, ani] = await Promise.allSettled([deTvmaze(q, pedir), deAnilist(q, pedir)]);
  if (tv.status === "rejected" && ani.status === "rejected") throw new DomainError("no_disponible", "TVmaze y AniList no respondieron: añade el título a mano");
  const candidatos = [...(tv.status === "fulfilled" ? tv.value : []), ...(ani.status === "fulfilled" ? ani.value : [])];
  const sin_respuesta = [...(tv.status === "rejected" ? ["TVmaze"] : []), ...(ani.status === "rejected" ? ["AniList"] : [])];
  if (!sin_respuesta.length) {
    if (recordadas.size >= 200) recordadas.clear();
    recordadas.set(q.toLowerCase(), { hasta: Date.now() + MINUTOS_EN_CACHE * 60_000, valor: candidatos });
  }
  return { candidatos, sin_respuesta };
}
