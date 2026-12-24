import { DomainError } from "@nodo/core";
import { type Descarga, type OpcionesDeRed, descargar } from "@nodo/plugin-sdk";

// Datos de libros de Open Library (https://openlibrary.org/developers/api), pedidos por el servidor. Solo texto: título, autor, ISBN, páginas.
// Sus portadas no se usan (docs/estudio.md): el lomo se dibuja. La API pide identificarse con el nombre de la aplicación y no ser un servicio
// de alto tráfico: una petición a la vez, una por segundo, y la persona decide qué se guarda. Un fallo nunca impide añadir el libro a mano.

const BASE = "https://openlibrary.org";
const AGENTE = "Nodo";

export interface Candidato {
  titulo: string;
  autor: string | null;
  isbn: string | null;
  /** null cuando Open Library no la trae: la persona la escribe. */
  paginas: number | null;
  olid: string | null;
  anio: number | null;
}

export type Pedir = (url: string) => Promise<Pick<Descarga, "estado" | "cuerpo">>;

/** Un ISBN sin guiones ni espacios y con su dígito de control bueno; null si no lo es. */
export function isbnNormal(texto: string): string | null {
  const s = texto.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{13}$/.test(s)) {
    const suma = [...s].reduce((a, c, i) => a + Number(c) * (i % 2 === 0 ? 1 : 3), 0);
    return suma % 10 === 0 ? s : null;
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    const suma = [...s].reduce((a, c, i) => a + (c === "X" ? 10 : Number(c)) * (10 - i), 0);
    return suma % 11 === 0 ? s : null;
  }
  return null;
}

const texto = (v: unknown, max = 300): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const paginasDe = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 20000 ? v : null);

/** Lo que responde «api/books» para un ISBN, o null si no lo conoce. */
export function candidatoDeIsbn(isbn: string, cuerpo: unknown): Candidato | null {
  const libro = (cuerpo as Record<string, any> | null)?.[`ISBN:${isbn}`];
  const titulo = texto(libro?.title);
  if (!libro || !titulo) return null;
  const subtitulo = texto(libro.subtitle, 120);
  const autores = Array.isArray(libro.authors) ? libro.authors.map((a: any) => texto(a?.name, 80)).filter(Boolean) : [];
  const anio = /\d{4}/.exec(String(libro.publish_date ?? ""))?.[0];
  return { titulo: subtitulo ? `${titulo}: ${subtitulo}` : titulo, autor: autores.slice(0, 3).join(", ") || null, isbn, paginas: paginasDe(libro.number_of_pages), olid: texto(libro.key, 40), anio: anio ? Number(anio) : null };
}

/** Lo que responde «search.json» a una búsqueda por título. */
export function candidatosDeTitulo(cuerpo: unknown): Candidato[] {
  const docs = (cuerpo as { docs?: unknown } | null)?.docs;
  if (!Array.isArray(docs)) return [];
  const salida: Candidato[] = [];
  for (const d of docs.slice(0, 8)) {
    const titulo = texto(d?.title);
    if (!titulo) continue;
    const isbns: unknown[] = Array.isArray(d.isbn) ? d.isbn : [];
    const isbn = isbns.map((x) => (typeof x === "string" ? isbnNormal(x) : null)).find((x): x is string => x !== null) ?? null;
    const autores = Array.isArray(d.author_name) ? d.author_name.map((a: unknown) => texto(a, 80)).filter(Boolean) : [];
    salida.push({ titulo, autor: autores.slice(0, 3).join(", ") || null, isbn, paginas: paginasDe(d.number_of_pages_median), olid: texto(d.key, 40), anio: paginasDe(d.first_publish_year) });
  }
  return salida;
}

let siguiente = 0;
/** Una petición a la vez y una por segundo en todo el servidor, como pide Open Library. */
async function turno(): Promise<void> {
  const espera = Math.max(0, siguiente - Date.now());
  siguiente = Date.now() + espera + 1000;
  if (espera > 15_000) throw new DomainError("no_disponible", "hay muchas búsquedas de libros en espera: inténtalo en un momento");
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
}

export const pedirDeVerdad = (red?: OpcionesDeRed): Pedir => async (url) => {
  await turno();
  return descargar(url, { tiempoMs: 8000, ...red }, { maxBytes: 300_000, parcial: false, agente: AGENTE, aceptar: "application/json" });
};

const noDisponible = (): never => {
  throw new DomainError("no_disponible", "Open Library no respondió: añade el libro a mano, con su título y sus páginas");
};

async function json(pedir: Pedir, url: string): Promise<unknown> {
  let r: Awaited<ReturnType<Pedir>>;
  try {
    r = await pedir(url);
  } catch {
    return noDisponible();
  }
  if (r.estado !== 200) return noDisponible();
  try {
    return JSON.parse(new TextDecoder().decode(r.cuerpo));
  } catch {
    return noDisponible();
  }
}

/** Busca por ISBN (si lo que se escribió lo es) o por título. Un fallo de Open Library es «no_disponible», nunca un dato inventado. */
export async function buscarLibro(consulta: string, pedir: Pedir = pedirDeVerdad()): Promise<{ por: "isbn" | "titulo"; candidatos: Candidato[] }> {
  const q = consulta.trim();
  const isbn = isbnNormal(q);
  if (isbn) {
    const c = candidatoDeIsbn(isbn, await json(pedir, `${BASE}/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`));
    return { por: "isbn", candidatos: c ? [c] : [] };
  }
  if (/^[\d\s-]{9,}[\dXx]?$/.test(q)) throw new DomainError("invalido", "ese ISBN no es válido: revisa sus dígitos");
  const campos = "key,title,author_name,number_of_pages_median,isbn,first_publish_year";
  return { por: "titulo", candidatos: candidatosDeTitulo(await json(pedir, `${BASE}/search.json?title=${encodeURIComponent(q)}&limit=6&fields=${campos}`)) };
}
