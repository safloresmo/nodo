import { isHttpsUrl } from "./schema.ts";

// Lo que una página de producto dice de sí misma: título, foto, precio, sitio y descripción, de sus metadatos (Open Graph,
// JSON-LD, twitter y <title>, en ese orden). Es un lector mínimo y defensivo, no un analizador de HTML: no ejecuta ni carga
// nada, cada paso avanza y hay topes en el tamaño de lo que mira. Todo lo que sale es dato de un tercero: texto sin
// etiquetas y de largo acotado, y una foto que es una dirección https válida del mismo modo que el campo «imagen».
// shortcut: solo UTF-8 y sin microdatos (itemprop); ampliar si una tienda lo pide.

export type FuenteDeDato = "open_graph" | "json_ld" | "twitter" | "html";

export interface PropuestaDeEnlace {
  titulo: string | null;
  imagen: string | null;
  /** Solo si el precio es un número inequívoco con una moneda conocida; si no, no está. */
  precio?: { monto: string; moneda: string };
  sitio: string;
  descripcion?: string;
}

export interface LecturaDeEnlace {
  propuesta: PropuestaDeEnlace;
  /** De dónde salió cada dato; null si la página no lo dice. */
  fuentes: { titulo: FuenteDeDato | null; imagen: FuenteDeDato | null; precio: FuenteDeDato | null; descripcion: FuenteDeDato | null };
  /** Una página de verificación o de bloqueo de la tienda: no trae un producto, y su propuesta va vacía. */
  bloqueado: boolean;
}

/** Las monedas que se reconocen en un precio; cualquier otro código se ignora. */
export const MONEDAS_DE_PRECIO: ReadonlySet<string> = new Set(
  "MXN USD EUR GBP CAD JPY CNY BRL ARS CLP COP PEN UYU CHF AUD NZD SEK NOK DKK PLN CZK HUF INR KRW HKD SGD TWD THB ZAR TRY ILS AED SAR".split(" "),
);

export const TOPES_DE_ENLACE = { titulo: 200, sitio: 80, descripcion: 300 } as const;

const MAX_ETIQUETA = 6_000;
const MAX_ATRIBUTOS = 40;
const MAX_METAS = 400;
const MAX_BLOQUES = 8;
const MAX_BLOQUE = 200_000;
const MAX_TITULO = 2_000;
const MAX_FOTOS = 12;

// ------------------------------------------------------------------ texto

const ENTIDADES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", iexcl: "¡", iquest: "¿", ntilde: "ñ", Ntilde: "Ñ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  uuml: "ü", Uuml: "Ü", agrave: "à", egrave: "è", ccedil: "ç", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£",
  mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", deg: "°",
};

/** Una sola pasada: lo que ya se decodificó no se vuelve a decodificar (`&amp;lt;` queda como `&lt;`). */
function decodificar(t: string): string {
  return t.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,10});/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTIDADES[e] ?? m;
    const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
  });
}

/** Texto para mostrar: sin etiquetas, sin caracteres de control ni de dirección oculta, en una línea y de largo acotado; null si queda vacío. */
export function limpiarTexto(crudo: unknown, max: number): string | null {
  if (typeof crudo !== "string") return null;
  let t = decodificar(crudo.slice(0, max * 8 + 200))
    .replace(/<[^<>]*>/g, " ")
    .replace(/[<>]/g, "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > max) {
    t = t.slice(0, max - 1);
    if (/[\ud800-\udbff]$/.test(t)) t = t.slice(0, -1);
    t = `${t.trimEnd()}…`;
  }
  return t || null;
}

/** La dirección de una foto: resuelta contra la página, https y válida como el campo «imagen»; null si no lo es. */
export function direccionDeImagen(crudo: unknown, base: URL): string | null {
  if (typeof crudo !== "string" || crudo.length > 4_000) return null;
  const t = decodificar(crudo).trim();
  if (!t || /[\s\u0000-\u001f]/.test(t)) return null;
  try {
    const u = new URL(t, base);
    return isHttpsUrl(u.href) ? u.href : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ precio

/** «1499», «1499.5» o «1499.00»: nada de separadores de miles ni de comas decimales (son ambiguos) ni de cero. */
export function precioInequivoco(monto: unknown, moneda: unknown): { monto: string; moneda: string } | null {
  const m = typeof monto === "number" ? String(monto) : typeof monto === "string" ? monto.trim() : "";
  const c = typeof moneda === "string" ? moneda.trim().toUpperCase() : "";
  if (!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(m) || !MONEDAS_DE_PRECIO.has(c)) return null;
  const [entero, decimales = ""] = m.split(".");
  if (Number(entero) === 0 && Number(decimales || 0) === 0) return null;
  return { monto: `${entero}.${decimales.padEnd(2, "0")}`, moneda: c };
}

// ------------------------------------------------------------------ las etiquetas de la página

interface Meta {
  clave: string;
  valor: string;
}
export interface Etiquetas {
  metas: Meta[];
  /** Fotos que la página pone en el cuerpo (`link rel=image_src`, `<img data-src>` de galería): el último recurso. */
  fotos: string[];
  titulo: string | null;
  bloques: string[];
}

const BLANCO = /\s/;

/** Los atributos de una etiqueta que empieza en `desde` (tras su nombre). null si no se cierra dentro del tope. */
function atributos(h: string, desde: number): { attrs: Map<string, string>; fin: number } | null {
  const attrs = new Map<string, string>();
  const limite = Math.min(h.length, desde + MAX_ETIQUETA);
  let p = desde;
  while (p < limite) {
    const c = h[p]!;
    if (c === ">") return { attrs, fin: p + 1 };
    // una «<» dentro de una etiqueta rota es el comienzo de la siguiente
    if (c === "<") return { attrs, fin: p };
    if (c === "/" || BLANCO.test(c)) {
      p++;
      continue;
    }
    let q = p;
    while (q < limite && !BLANCO.test(h[q]!) && h[q] !== "=" && h[q] !== ">" && h[q] !== "/" && h[q] !== "<") q++;
    if (q === p) {
      p++;
      continue;
    }
    const nombre = h.slice(p, q).toLowerCase();
    p = q;
    while (p < limite && BLANCO.test(h[p]!)) p++;
    let valor = "";
    if (h[p] === "=") {
      p++;
      while (p < limite && BLANCO.test(h[p]!)) p++;
      const comilla = h[p];
      if (comilla === '"' || comilla === "'") {
        const cierre = h.indexOf(comilla, p + 1);
        if (cierre < 0 || cierre >= limite) return null;
        valor = h.slice(p + 1, cierre);
        p = cierre + 1;
      } else {
        const ini = p;
        while (p < limite && !BLANCO.test(h[p]!) && h[p] !== ">") p++;
        valor = h.slice(ini, p);
      }
    }
    if (attrs.size < MAX_ATRIBUTOS && !attrs.has(nombre)) attrs.set(nombre, valor);
  }
  return null;
}

/** Recorre la página una sola vez: los <meta>, el <title> y los bloques JSON-LD. Los scripts y estilos no se miran por dentro, salvo el JSON-LD. */
export function leerEtiquetas(h: string): Etiquetas {
  const metas: Meta[] = [];
  const bloques: string[] = [];
  const fotos: string[] = [];
  let titulo: string | null = null;
  const cierreScript = /<\/script/gi;
  const cierreEstilo = /<\/style/gi;
  const cierreTitulo = /<\/title/gi;
  let tituloSinCierre = false;
  let i = 0;
  while (i < h.length) {
    const lt = h.indexOf("<", i);
    if (lt < 0) break;
    if (h.startsWith("<!--", lt)) {
      const fin = h.indexOf("-->", lt + 4);
      if (fin < 0) break;
      i = fin + 3;
      continue;
    }
    const inicial = h.charCodeAt(lt + 1) | 32;
    if (inicial < 97 || inicial > 122) {
      i = lt + 1;
      continue;
    }
    let j = lt + 1;
    while (j < h.length && j < lt + 20 && /[A-Za-z0-9:-]/.test(h[j]!)) j++;
    const nombre = h.slice(lt + 1, j).toLowerCase();
    if (nombre !== "meta" && nombre !== "title" && nombre !== "script" && nombre !== "style" && nombre !== "link" && nombre !== "img") {
      i = j;
      continue;
    }
    const t = atributos(h, j);
    if (!t) {
      i = lt + 1;
      continue;
    }
    i = t.fin;
    if (nombre === "meta") {
      const clave = (t.attrs.get("property") ?? t.attrs.get("name") ?? "").trim().toLowerCase();
      const valor = t.attrs.get("content");
      if (clave && valor !== undefined && metas.length < MAX_METAS) metas.push({ clave, valor });
    } else if (nombre === "link") {
      if (/(^|\s)image_src(\s|$)/i.test(t.attrs.get("rel") ?? "") && t.attrs.get("href") && fotos.length < MAX_FOTOS) fotos.push(t.attrs.get("href")!);
    } else if (nombre === "img") {
      // solo las de galería o de producto, y por su atributo perezoso o el normal: un logotipo o un icono no sirve de foto
      const pista = `${t.attrs.get("class") ?? ""} ${t.attrs.get("id") ?? ""} ${t.attrs.get("itemprop") ?? ""}`;
      const src = t.attrs.get("data-zoom") || t.attrs.get("data-src") || t.attrs.get("data-original") || t.attrs.get("src");
      if (src && !src.startsWith("data:") && /zoom|gallery|galer|main|hero|primary|pdp|product|producto|image/i.test(pista) && fotos.length < MAX_FOTOS) fotos.push(src);
    } else if (nombre === "title") {
      if (titulo !== null || tituloSinCierre) continue;
      cierreTitulo.lastIndex = i;
      const c = cierreTitulo.exec(h);
      if (!c) tituloSinCierre = true;
      else if (c.index - i <= MAX_TITULO) titulo = h.slice(i, c.index);
    } else {
      const cierre = nombre === "script" ? cierreScript : cierreEstilo;
      cierre.lastIndex = i;
      const c = cierre.exec(h);
      // un script o estilo sin cierre se come el resto de la página, como en un navegador
      if (!c) break;
      if (nombre === "script" && /^application\/ld\+json/i.test((t.attrs.get("type") ?? "").trim()) && bloques.length < MAX_BLOQUES && c.index - i <= MAX_BLOQUE) bloques.push(h.slice(i, c.index));
      i = c.index;
    }
  }
  return { metas, fotos, titulo, bloques };
}

// ------------------------------------------------------------------ JSON-LD

type Objeto = Record<string, unknown>;
const esObjeto = (x: unknown): x is Objeto => typeof x === "object" && x !== null && !Array.isArray(x);

const esProducto = (n: Objeto): boolean => {
  const tipos = Array.isArray(n["@type"]) ? n["@type"] : [n["@type"]];
  return tipos.some((t) => typeof t === "string" && /^(?:https?:\/\/schema\.org\/)?product(?:group)?$/i.test(t));
};

/** Los Product de primer nivel (o dentro de @graph) de todos los bloques; un JSON inválido o demasiado hondo se ignora. */
function productosDe(bloques: string[]): Objeto[] {
  const hallados: Objeto[] = [];
  let visitas = 0;
  const ver = (n: unknown, prof: number): void => {
    if (visitas++ > 500 || prof > 4) return;
    if (Array.isArray(n)) return n.slice(0, 100).forEach((x) => ver(x, prof + 1));
    if (!esObjeto(n)) return;
    if (esProducto(n)) hallados.push(n);
    else if (Array.isArray(n["@graph"])) ver(n["@graph"], prof + 1);
  };
  for (const b of bloques) {
    try {
      ver(JSON.parse(b), 0);
    } catch {
      // un bloque que no es JSON no dice nada
    }
  }
  return hallados;
}

function imagenesDe(x: unknown): unknown[] {
  if (typeof x === "string") return [x];
  if (Array.isArray(x)) return x.slice(0, 10).flatMap((e) => (typeof e === "string" ? [e] : esObjeto(e) ? [e.url ?? e.contentUrl] : []));
  return esObjeto(x) ? [x.url ?? x.contentUrl] : [];
}

/** El precio de las ofertas del producto, solo si todas dicen lo mismo. */
function precioDeOfertas(ofertas: unknown): { monto: string; moneda: string } | null {
  const lista = (Array.isArray(ofertas) ? ofertas.slice(0, 20) : [ofertas]).filter(esObjeto);
  if (lista.length === 0) return null;
  const precios = lista.map((o) => precioInequivoco(o.price, o.priceCurrency));
  const primero = precios[0];
  return primero && precios.every((p) => p?.monto === primero.monto && p.moneda === primero.moneda) ? primero : null;
}

// ------------------------------------------------------------------ bloqueos

const sinAcentos = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase();

// Frases de páginas de verificación («Robot or human?», «Verifica que eres humano», captcha, «Access denied»…).
const SENALES_DE_BLOQUEO = [
  /captcha/,
  /robot or human|robot o humano/,
  /(are you|you are|you're|eres|eres un|verifica que eres|verifica que no eres) (a |un )?(human|humano|robot)/,
  /access denied|acceso denegado|pardon (our|the) interruption/,
  /(enable|activa|habilita) javascript/,
  /verify (that )?you|just a moment|attention required/,
];

/** Lo que se ve de la página, sin scripts, estilos ni el aviso de `noscript`. */
function textoVisible(html: string): string {
  return sinAcentos(html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]+>/g, " "));
}

// A dónde mandan las tiendas a un programa: la página de verificación (Mercado Libre: /gz/account-verification; Walmart: /blocked).
const DIRECCION_DE_BLOQUEO = /\/(?:gz\/)?(?:account-verification|blocked|captcha|challenge|px-captcha)(?:\/|$)/i;
const MARCA_DE_BLOQUEO = /suspicious-traffic|account-verification/i;

const hayBloqueo = (texto: string) => SENALES_DE_BLOQUEO.some((p) => p.test(texto));

// ------------------------------------------------------------------ enlaces

const RASTREO = /^(utm_[a-z_]+|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;

/** La forma de un enlace para compararlo: sin rastreo, sin fragmento ni barra final, con el host en minúsculas. */
export function normalizarEnlace(texto: string): string | null {
  let u: URL;
  try {
    u = new URL(texto.trim());
  } catch {
    return null;
  }
  for (const k of [...new Set(u.searchParams.keys())]) if (RASTREO.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  const query = u.searchParams.toString();
  return `${u.host}${u.pathname.replace(/\/+$/, "")}${query ? `?${query}` : ""}`;
}

// ------------------------------------------------------------------ la propuesta

/** El valor de las etiquetas con estas claves, si todas dicen lo mismo; con dos distintos no hay cuál elegir. */
const unico = (valores: string[]): string | null => {
  const v = valores.map((x) => x.trim()).filter(Boolean);
  return v.length > 0 && v.every((x) => x.toLowerCase() === v[0]!.toLowerCase()) ? v[0]! : null;
};

export function proponerDeHtml(html: string, base: URL): LecturaDeEnlace {
  const { metas, fotos, titulo: deTitulo, bloques } = leerEtiquetas(html);
  const de = (...claves: string[]) => metas.filter((m) => claves.includes(m.clave)).map((m) => m.valor);
  const productos = productosDe(bloques);
  const producto = productos[0];
  const primero = <T>(...pasos: [FuenteDeDato, () => T | null | undefined][]): { valor: T | null; fuente: FuenteDeDato | null } => {
    for (const [fuente, f] of pasos) {
      const valor = f();
      if (valor !== null && valor !== undefined) return { valor, fuente };
    }
    return { valor: null, fuente: null };
  };
  const texto = (max: number, valores: unknown[]): string | null => valores.map((v) => limpiarTexto(v, max)).find((v) => v !== null) ?? null;
  const imagen = (valores: unknown[]): string | null => valores.map((v) => direccionDeImagen(v, base)).find((v) => v !== null) ?? null;

  const titulo = primero(
    ["open_graph", () => texto(TOPES_DE_ENLACE.titulo, de("og:title"))],
    ["json_ld", () => texto(TOPES_DE_ENLACE.titulo, [producto?.name])],
    ["twitter", () => texto(TOPES_DE_ENLACE.titulo, de("twitter:title"))],
    ["html", () => texto(TOPES_DE_ENLACE.titulo, [deTitulo])],
  );
  const foto = primero(
    ["open_graph", () => imagen(de("og:image", "og:image:secure_url", "og:image:url"))],
    ["json_ld", () => imagen(imagenesDe(producto?.image))],
    ["twitter", () => imagen(de("twitter:image", "twitter:image:src"))],
    ["html", () => imagen(fotos)],
  );
  const precio = primero(
    ["open_graph", () => precioInequivoco(unico(de("product:price:amount")), unico(de("product:price:currency", "og:price:currency")))],
    ["open_graph", () => precioInequivoco(unico(de("og:price:amount")), unico(de("og:price:currency", "product:price:currency")))],
    // con varios Product en la página no se sabe de cuál es la oferta
    ["json_ld", () => (productos.length === 1 ? precioDeOfertas(producto?.offers) : null)],
  );
  const descripcion = primero(
    ["open_graph", () => texto(TOPES_DE_ENLACE.descripcion, de("og:description"))],
    ["json_ld", () => texto(TOPES_DE_ENLACE.descripcion, [producto?.description])],
    ["twitter", () => texto(TOPES_DE_ENLACE.descripcion, de("twitter:description"))],
    ["html", () => texto(TOPES_DE_ENLACE.descripcion, de("description"))],
  );
  const sitio = texto(TOPES_DE_ENLACE.sitio, de("og:site_name")) ?? base.hostname.replace(/^www\./, "");

  // sin precio, sin foto ni datos de producto, y con el título ausente o de bloqueo: no hay producto que proponer
  const sinProducto = !precio.valor && !foto.valor && productos.length === 0;
  const bloqueado = DIRECCION_DE_BLOQUEO.test(base.pathname) || (sinProducto && MARCA_DE_BLOQUEO.test(html.slice(0, 4_000))) || hayBloqueo(sinAcentos(titulo.valor ?? "")) || (sinProducto && (titulo.valor === null || hayBloqueo(textoVisible(html))));
  if (bloqueado) {
    return { propuesta: { titulo: null, imagen: null, sitio }, fuentes: { titulo: null, imagen: null, precio: null, descripcion: null }, bloqueado };
  }

  return {
    propuesta: { titulo: titulo.valor, imagen: foto.valor, ...(precio.valor ? { precio: precio.valor } : {}), sitio, ...(descripcion.valor ? { descripcion: descripcion.valor } : {}) },
    fuentes: { titulo: titulo.fuente, imagen: foto.fuente, precio: precio.fuente, descripcion: descripcion.fuente },
    bloqueado,
  };
}

/** Una dirección https con host y sin usuario ni espacios: lo único que se acepta como enlace a la fuente de una receta. */
export function esEnlaceHttps(texto: string): boolean {
  if (/\s/.test(texto)) return false;
  try {
    const u = new URL(texto);
    return u.protocol === "https:" && u.hostname !== "" && !u.username && !u.password;
  } catch {
    return false;
  }
}
