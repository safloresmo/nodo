import { type ImagenNormalizada, dominioDeEntrada, marcaPorId, normalizarImagen } from "@nodo/core";
import { type Llavero, type Pool, datosAsociados } from "@nodo/db";
import { type Ajustes, type ConnectorDef, type ConnectorRegistry, type OpcionesDeRed, descargar, ejecutarOperacion } from "@nodo/plugin-sdk";
import type { ContextoTrabajo, Manejador } from "./cola.ts";

// Busca el logotipo de una marca y lo guarda saneado (tabla `logos`, migraciones 0015 y 0025). La cadena: logo.dev por su
// API con la conexión de la librería (la de la persona o, si no tiene, la del operador) → el servicio por clave pública de
// entorno (NODO_LOGOS_TOKEN) → el icono del propio sitio; los iconos que viajan con el programa y la inicial los pone la API.
// Cada logotipo se pide una sola vez: lo guardado no se vuelve a pedir hasta que vence (180 días con logo.dev, repartidos).
// Corre como trabajo en segundo plano: la petición de la persona nunca espera a un tercero. Las descargas pasan por las mismas defensas que cualquier
// llamada saliente: solo https, nunca direcciones internas (se mira la dirección a la que de verdad se conecta, también
// tras cada redirección), sin cookies ni cabeceras de la persona, con tiempo y tamaño acotados.
// Las defensas viven en plugin-sdk/descarga.ts.

export { ErrorDeDescarga, descargar } from "@nodo/plugin-sdk";
export type { Descarga, OpcionesDeRed, TopeDeDescarga } from "@nodo/plugin-sdk";

// ------------------------------------------------------------------ dónde está el icono de un sitio

/** Los iconos que declara una página, del que mejor se ve al que peor, más los lugares de siempre. */
export function iconosDeHtml(html: string, base: URL): URL[] {
  const hallados = new Map<string, number>();
  for (const [etiqueta] of html.matchAll(/<link\b[^>]*>/gi)) {
    const atributo = (n: string) => etiqueta.match(new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))?.slice(1).find((v) => v !== undefined);
    const rel = (atributo("rel") ?? "").toLowerCase().split(/\s+/);
    const href = atributo("href");
    if (!href || !(rel.includes("icon") || rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed"))) continue;
    let url: URL;
    try {
      url = new URL(href.trim(), base);
    } catch {
      continue;
    }
    // nunca se baja de https a http (ni se acepta otro esquema)
    if (url.protocol !== base.protocol) continue;
    const lado = Math.max(0, ...[...(atributo("sizes") ?? "").matchAll(/(\d+)x\d+/g)].map((m) => Number(m[1])));
    const esSvg = /svg/i.test(atributo("type") ?? "") || /\.svg$/i.test(url.pathname);
    const puntos = Math.min(lado || 16, 512) + (esSvg ? 550 : 0) + (rel.some((r) => r.startsWith("apple")) ? 600 : 0);
    hallados.set(url.href, Math.max(hallados.get(url.href) ?? 0, puntos));
  }
  for (const [ruta, puntos] of [["/apple-touch-icon.png", 1] as const, ["/favicon.ico", 0] as const]) {
    const u = new URL(ruta, base).href;
    if (!hallados.has(u)) hallados.set(u, puntos);
  }
  return [...hallados].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([u]) => new URL(u));
}

export interface Hallazgo {
  imagen: ImagenNormalizada;
  fuente: "sitio" | "servicio";
}
export interface ResultadoDeBusqueda {
  hallazgo: Hallazgo | null;
  /** Falló la red, no la búsqueda: vale la pena reintentar. */
  transitorio: boolean;
  /** Qué dijo logo.dev: «sin» no se le preguntó, «si» dio la imagen, «no» no tiene la marca, «fallo» no se pudo saber (error, llave rechazada, aún indexando). */
  logoDev: "sin" | "si" | "no" | "fallo";
}

export interface LogoDev {
  def: ConnectorDef;
  /** La llave secreta ya abierta; solo vive en memoria durante la búsqueda. */
  secreto: string;
  ajustes?: Ajustes;
}

export interface OpcionesDeBusqueda {
  red?: OpcionesDeRed;
  /** La conexión de logo.dev de la librería: tiene prioridad sobre todo lo demás. */
  logoDev?: LogoDev;
  /** Alternativa antigua: clave publicable de logo.dev de entorno; solo se usa si no hay conexión. */
  token?: string;
  /** Solo para pruebas: dónde vive el servicio con clave. */
  servicio?: string;
  /** Solo para pruebas: la dirección de la página de un servidor. */
  sitio?: (servidor: string) => string;
  /** Tiempo total de una búsqueda, sumadas todas sus descargas (20 s por omisión). */
  plazoMs?: number;
}

async function imagenDe(url: URL, red?: OpcionesDeRed): Promise<ImagenNormalizada | null> {
  const r = await descargar(url, red);
  return r.estado === 200 ? normalizarImagen(r.cuerpo) : null;
}

/**
 * Pide a logo.dev por su API (`data.url`, una dirección temporal firmada) y baja esa imagen sin la llave, con las mismas
 * defensas de red. Solo una imagen real se acepta: una página de error o un marcador que no sea imagen no se guarda.
 */
async function pedirALogoDev(dominio: string, l: LogoDev, red: OpcionesDeRed): Promise<{ imagen: ImagenNormalizada | null; estado: "no" | "fallo" | "si" }> {
  try {
    const r = await ejecutarOperacion(l.def, "logo", { domain: dominio }, l.ajustes ?? {}, l.secreto, red);
    if (r.estado === 404) return { imagen: null, estado: "no" };
    if (!r.ok || !r.conforme) return { imagen: null, estado: "fallo" };
    const url = new URL((r.contenido as { data: { url: string } }).data.url);
    url.searchParams.set("format", "webp");
    url.searchParams.set("size", "256");
    const d = await descargar(url, red);
    const imagen = d.estado === 200 ? normalizarImagen(d.cuerpo) : null;
    return imagen ? { imagen, estado: "si" } : { imagen: null, estado: "fallo" };
  } catch {
    return { imagen: null, estado: "fallo" };
  }
}

/** El logotipo de un dominio: logo.dev por la conexión si la hay, luego la clave de entorno y, si no, el icono del propio sitio. */
export async function buscarLogo(dominio: string, opciones: OpcionesDeBusqueda = {}): Promise<ResultadoDeBusqueda> {
  let fallos = 0;
  let intentos = 0;
  const limite = Date.now() + (opciones.plazoMs ?? 20_000);
  // cada descarga cuenta con lo que queda del plazo total, no con uno propio
  const red = (): OpcionesDeRed => ({ ...opciones.red, tiempoMs: Math.max(1, Math.min(opciones.red?.tiempoMs ?? 8_000, limite - Date.now())) });
  const agotado = () => Date.now() >= limite;
  const probar = async (f: () => Promise<ImagenNormalizada | null>) => {
    intentos++;
    try {
      return await f();
    } catch {
      fallos++;
      return null;
    }
  };
  let logoDev: ResultadoDeBusqueda["logoDev"] = "sin";
  if (opciones.logoDev) {
    const r = await pedirALogoDev(dominio, opciones.logoDev, red());
    logoDev = r.estado;
    if (r.imagen) return { hallazgo: { imagen: r.imagen, fuente: "servicio" }, transitorio: false, logoDev };
    // un «no» de logo.dev es una respuesta; solo un fallo suyo cuenta como fallo de red
    if (r.estado === "fallo") {
      intentos++;
      fallos++;
    }
  } else if (opciones.token) {
    const url = new URL(`${opciones.servicio ?? "https://img.logo.dev"}/${encodeURIComponent(dominio)}`);
    url.search = new URLSearchParams({ token: opciones.token, size: "128", format: "png", fallback: "404" }).toString();
    const imagen = await probar(() => imagenDe(url, red()));
    if (imagen) return { hallazgo: { imagen, fuente: "servicio" }, transitorio: false, logoDev };
  }
  for (const servidor of [dominio, `www.${dominio}`]) {
    if (agotado()) break;
    const pagina = new URL(opciones.sitio?.(servidor) ?? `https://${servidor}/`);
    let candidatos: URL[] = [];
    intentos++;
    try {
      const r = await descargar(pagina, red(), { maxBytes: 200_000, parcial: true });
      candidatos = iconosDeHtml(r.estado === 200 ? new TextDecoder().decode(r.cuerpo) : "", r.url);
    } catch {
      fallos++;
      // sin página se prueba al menos donde suelen estar
      candidatos = iconosDeHtml("", pagina);
    }
    for (const c of candidatos) {
      if (agotado()) break;
      const imagen = await probar(() => imagenDe(c, red()));
      if (imagen) return { hallazgo: { imagen, fuente: "sitio" }, transitorio: false, logoDev };
    }
  }
  // sin plazo no se sabe si había: se cuenta como un fallo de red y la cola decide si reintenta
  return { hallazgo: null, transitorio: agotado() || (intentos > 0 && fallos === intentos), logoDev };
}

// ------------------------------------------------------------------ el trabajo

export interface ConfigDeLogos extends OpcionesDeBusqueda {
  pool: Pool;
  /** Con estos dos el trabajo puede usar la conexión de logo.dev de la librería; sin ellos, solo lo demás. */
  conectores?: ConnectorRegistry;
  llavero?: Llavero | null;
  /** Solo para pruebas: el reparto al azar de los vencimientos (0 a 1). */
  azar?: () => number;
}
const dias = (n: number) => `${n} days`;

/** La conexión de logo.dev que le toca a este trabajo (la base decide cuál: la de la persona o la del operador). */
async function conexionDeLogos(config: ConfigDeLogos, t: ContextoTrabajo): Promise<LogoDev | undefined> {
  const def = config.conectores?.get("logo_dev");
  if (!def || !config.llavero) return undefined;
  const f = (await t.actuar((tx) => tx.query("select * from app.logo_connection()"))).rows[0];
  if (!f) return undefined;
  try {
    return { def, ajustes: f.out_settings, secreto: config.llavero.abrir(f.out_secret, f.out_version, datosAsociados(f.out_user, f.out_connector, f.out_id)) };
  } catch {
    // la clave del servidor cambió: sin la llave no se puede preguntar; lo guardado sigue sirviendo
    return undefined;
  }
}

/** El dominio que se busca para una clave: el de una marca del catálogo o el dominio mismo. */
export function dominioDeClave(clave: string): string | null {
  return marcaPorId(clave)?.dominio ?? (dominioDeEntrada(clave) === clave ? clave : null);
}

export function manejadorDeLogo(config: ConfigDeLogos): Manejador {
  const azar = config.azar ?? Math.random;
  return async (t) => {
    const clave = t.key.replace(/^logo:/, "");
    const guardar = (imagen: ImagenNormalizada | null, fuente: string | null, vigencia: string) =>
      t.actuar((tx) => tx.query("select app.logo_put($1, $2, $3, $4, $5, $6::interval)", [clave, imagen?.tipo ?? null, imagen ? Buffer.from(imagen.bytes) : null, fuente, t.ahora, vigencia]));
    const conservar = (vigencia: string) => t.actuar((tx) => tx.query("select app.logo_keep($1, $2, $3::interval)", [clave, t.ahora, vigencia]));
    const dominio = dominioDeClave(clave);
    if (!dominio) return void (await guardar(null, null, dias(3)));
    // lo guardado no se vuelve a pedir, lo pida quien lo pida: solo se busca si no hay nada o ya venció
    const actual = (await t.actuar((tx) => tx.query("select * from app.logo_get($1, $2)", [clave, t.ahora]))).rows[0];
    if (actual && !actual.vencido) return;
    const logoDev = await conexionDeLogos(config, t);
    const { hallazgo, transitorio, logoDev: dijo } = await buscarLogo(dominio, { ...config, logoDev });
    // lo ya guardado de logo.dev no se cambia por algo peor (si quitaron la conexión, por ejemplo)
    const previo = actual?.hallado ? actual : null;
    if (hallazgo && !(previo?.fuente === "servicio" && hallazgo.fuente !== "servicio")) {
      // con logo.dev: 180 días y unos 30 más al azar para que no venzan todos el mismo día; un icono del sitio se renueva
      // en 30 días si logo.dev dijo que no tiene la marca, y al día siguiente si no se pudo preguntarle
      const vigencia = hallazgo.fuente === "servicio" ? dias(180 + Math.floor(azar() * 30)) : dijo === "no" ? dias(30) : dijo === "fallo" ? dias(1) : dias(90);
      return void (await guardar(hallazgo.imagen, hallazgo.fuente, vigencia));
    }
    // si la renovación falla se conserva la imagen anterior
    if (previo) return void (await conservar(transitorio || dijo === "fallo" ? dias(1) : dias(30)));
    // la red falló: la cola reintenta; al último intento se anota para no insistir cada vez que alguien lo pida
    if (transitorio && t.intento < 3) throw new Error("sin respuesta del sitio");
    await guardar(null, null, dias(1));
  };
}
