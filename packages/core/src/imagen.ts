// Imágenes de terceros (logotipos) que Nodo guarda y sirve: se comprueba qué son de verdad por sus bytes, no por lo
// que diga quien las manda, y se reescriben sin metadatos. Nada aquí usa el sistema: son funciones puras.
// shortcut: no se vuelve a muestrear (sin decodificador); una imagen mayor que el tope se rechaza en vez de reducirse.

export type TipoDeImagen = "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml";
export type TipoDetectado = "png" | "jpeg" | "webp" | "gif" | "ico" | "svg" | "desconocido";

export interface ImagenNormalizada {
  tipo: TipoDeImagen;
  bytes: Uint8Array;
}

export interface OpcionesDeImagen {
  /** Tamaño máximo de lo que se guarda. */
  maxBytes?: number;
  /** Ancho y alto máximos en píxeles de una imagen de mapa de bits. */
  maxLado?: number;
}

const MAX_BYTES = 150_000;
const MAX_LADO = 1024;
const MAX_SVG_ENTRADA = 200_000;

const igual = (b: Uint8Array, desde: number, esperado: number[]) => esperado.every((v, i) => b[desde + i] === v);
const ascii = (b: Uint8Array, desde: number, n: number) => String.fromCharCode(...b.subarray(desde, desde + n));
const be32 = (b: Uint8Array, p: number) => ((b[p]! * 2 ** 24) + (b[p + 1]! << 16) + (b[p + 2]! << 8) + b[p + 3]!) >>> 0;
const le32 = (b: Uint8Array, p: number) => ((b[p]!) + (b[p + 1]! << 8) + (b[p + 2]! << 16) + b[p + 3]! * 2 ** 24) >>> 0;
const le16 = (b: Uint8Array, p: number) => b[p]! | (b[p + 1]! << 8);
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function unir(trozos: Uint8Array[]): Uint8Array {
  const salida = new Uint8Array(trozos.reduce((n, t) => n + t.length, 0));
  let p = 0;
  for (const t of trozos) {
    salida.set(t, p);
    p += t.length;
  }
  return salida;
}

/** Qué es de verdad, mirando solo los bytes. */
export function detectarTipo(b: Uint8Array): TipoDetectado {
  if (b.length >= 8 && igual(b, 0, PNG)) return "png";
  if (b.length >= 3 && igual(b, 0, [0xff, 0xd8, 0xff])) return "jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 6 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) return "gif";
  if (b.length >= 6 && igual(b, 0, [0, 0, 1, 0])) return "ico";
  const cabeza = new TextDecoder().decode(b.subarray(0, 2048)).replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>\[]*(\[[\s\S]*?\])?\s*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(cabeza)) return "svg";
  return "desconocido";
}

// ------------------------------------------------------------------ SVG

const ELEMENTOS = new Map(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "defs", "linearGradient", "radialGradient", "stop", "clipPath"].map((n) => [n.toLowerCase(), n]));
const ATRIBUTOS = new Map(
  ["d", "fill", "fill-rule", "clip-rule", "clip-path", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "opacity", "fill-opacity", "stroke-opacity", "transform", "cx", "cy", "r", "rx", "ry", "x", "y", "width", "height", "x1", "y1", "x2", "y2", "points", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "fx", "fy", "spreadMethod", "clipPathUnits", "id"].map((n) => [n.toLowerCase(), n]),
);
const ETIQUETA = /<(\/?)([A-Za-z][A-Za-z0-9:_-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATRIBUTO = /([^\s=\/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const GEOMETRIA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]*$/;

/** Un valor de atributo que no puede llevar nada más que su dato: sin entidades, comillas, referencias a otros archivos ni código. */
function valorSeguro(nombre: string, valor: string): boolean {
  if (nombre === "d" || nombre === "points") return valor.length <= 30_000 && GEOMETRIA.test(valor);
  if (valor.length > 200 || /[<>&"'\\`;\u0000-\u001f]/.test(valor)) return false;
  if (nombre === "id") return /^[A-Za-z][\w-]{0,39}$/.test(valor);
  if (/url\(/i.test(valor)) return (nombre === "fill" || nombre === "stroke" || nombre === "clip-path") && /^url\(#[A-Za-z][\w-]{0,39}\)$/.test(valor);
  return !/javascript|expression|data:|import|\/\//i.test(valor);
}

const COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * Reescribe un SVG dejando solo formas, degradados y recortes con atributos de una lista cerrada: sin guiones, estilos,
 * imágenes ni enlaces externos, eventos, entidades, texto ni comentarios. Lo que no se reconoce se descarta; si no queda
 * una imagen con tamaño, devuelve null. `relleno` (#RRGGBB) pinta lo que no trae color propio.
 */
export function sanearSvg(texto: string, opciones: { relleno?: string } = {}): string | null {
  if (texto.length > MAX_SVG_ENTRADA) return null;
  const limpio = texto.replace(/<!--[\s\S]*?-->/g, "");
  const pila: { nombre: string; emite: boolean }[] = [];
  let salida = "";
  let raiz = false;
  let nivelRaiz = -1;
  let elementos = 0;
  for (const [, cierre, crudo, resto] of limpio.matchAll(ETIQUETA)) {
    const canon = ELEMENTOS.get(crudo!.toLowerCase());
    const minuscula = crudo!.toLowerCase();
    if (cierre) {
      // se cierra el más reciente con ese nombre; un cierre sin apertura se ignora
      const i = pila.findLastIndex((e) => e.nombre === minuscula);
      if (i < 0) continue;
      while (pila.length > i) {
        const e = pila.pop()!;
        if (e.emite) salida += `</${ELEMENTOS.get(e.nombre)}>`;
      }
      // lo que venga después de cerrarse el svg no es parte de la imagen
      if (raiz && i <= nivelRaiz) break;
      continue;
    }
    const autocierre = resto!.trimEnd().endsWith("/");
    // de un elemento que no está en la lista no pasa ni la etiqueta; sus hijos se siguen mirando uno por uno
    const emite = canon !== undefined && (raiz ? canon !== "svg" : canon === "svg");
    if (emite && ++elementos > 500) return null;
    if (emite && pila.length > 16) return null;
    if (emite) {
      const atributos = new Map<string, string>();
      for (const [, n, a, b, c] of resto!.replace(/\/\s*$/, "").matchAll(ATRIBUTO)) atributos.set(n!.toLowerCase(), a ?? b ?? c ?? "");
      if (canon === "svg") {
        let caja = atributos.get("viewbox");
        if (caja === undefined && /^\d+(\.\d+)?$/.test(atributos.get("width") ?? "") && /^\d+(\.\d+)?$/.test(atributos.get("height") ?? "")) caja = `0 0 ${atributos.get("width")} ${atributos.get("height")}`;
        const numeros = caja?.trim().split(/[\s,]+/).map(Number);
        if (!caja || !numeros || numeros.length !== 4 || numeros.some((n) => !Number.isFinite(n)) || numeros[2]! <= 0 || numeros[3]! <= 0) return null;
        if (autocierre) return null;
        const propio = atributos.get("fill");
        const relleno = opciones.relleno ?? (propio !== undefined && valorSeguro("fill", propio) ? propio : undefined);
        if (opciones.relleno !== undefined && !COLOR.test(opciones.relleno)) return null;
        salida += `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${numeros.join(" ")}"${relleno ? ` fill="${relleno}"` : ""}>`;
        raiz = true;
        nivelRaiz = pila.length;
      } else {
        salida += `<${canon}`;
        for (const [n, v] of atributos) {
          const nombre = ATRIBUTOS.get(n);
          if (nombre && valorSeguro(nombre, v)) salida += ` ${nombre}="${v}"`;
        }
        salida += autocierre ? "/>" : ">";
      }
    }
    if (!autocierre) pila.push({ nombre: minuscula, emite });
    if (salida.length > 100_000) return null;
  }
  while (pila.length) {
    const e = pila.pop()!;
    if (e.emite) salida += `</${ELEMENTOS.get(e.nombre)}>`;
  }
  return raiz ? salida : null;
}

// ------------------------------------------------------------------ mapas de bits

/** PNG: solo los bloques que dibujan; fuera texto, fecha, perfil de color, miniaturas y todo lo demás. */
function normalizarPng(b: Uint8Array, maxLado: number): Uint8Array | null {
  const guardar = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
  const trozos: Uint8Array[] = [b.subarray(0, 8)];
  let p = 8;
  let primero = true;
  let hayDatos = false;
  let cerrado = false;
  while (p + 12 <= b.length) {
    const largo = be32(b, p);
    const tipo = ascii(b, p + 4, 4);
    const fin = p + 12 + largo;
    if (fin > b.length) return null;
    if (primero) {
      if (tipo !== "IHDR" || largo !== 13) return null;
      const ancho = be32(b, p + 8);
      const alto = be32(b, p + 12);
      if (ancho < 1 || alto < 1 || ancho > maxLado || alto > maxLado) return null;
      primero = false;
    }
    if (guardar.has(tipo)) trozos.push(b.subarray(p, fin));
    if (tipo === "IDAT") hayDatos = true;
    if (tipo === "IEND") {
      cerrado = true;
      break;
    }
    p = fin;
  }
  return hayDatos && cerrado ? unir(trozos) : null;
}

/** JPEG: se quitan los segmentos de aplicación (EXIF, XMP, perfiles) y los comentarios que van antes de la imagen. */
function normalizarJpeg(b: Uint8Array, maxLado: number): Uint8Array | null {
  const trozos: Uint8Array[] = [b.subarray(0, 2)];
  let p = 2;
  let tamano = false;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1]!;
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0xd9 || m === 0x00) return null;
    const largo = (b[p + 2]! << 8) | b[p + 3]!;
    const fin = p + 2 + largo;
    if (largo < 2 || fin > b.length) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const alto = (b[p + 5]! << 8) | b[p + 6]!;
      const ancho = (b[p + 7]! << 8) | b[p + 8]!;
      if (ancho < 1 || alto < 1 || ancho > maxLado || alto > maxLado) return null;
      tamano = true;
    }
    const metadatos = (m >= 0xe0 && m <= 0xed) || m === 0xef || m === 0xfe;
    if (m === 0xda) {
      // desde aquí van los datos de la imagen: se copian tal cual, hasta el final
      const resto = b.subarray(p);
      return tamano && resto[resto.length - 2] === 0xff && resto[resto.length - 1] === 0xd9 ? unir([...trozos, resto]) : null;
    }
    if (!metadatos) trozos.push(b.subarray(p, fin));
    p = fin;
  }
  return null;
}

/** WebP: solo imagen y transparencia; sin animación ni EXIF, XMP o perfil de color. */
function normalizarWebp(b: Uint8Array, maxLado: number): Uint8Array | null {
  const fin = Math.min(b.length, le32(b, 4) + 8);
  const trozos: Uint8Array[] = [];
  let p = 12;
  let ancho = 0;
  let alto = 0;
  let datos = false;
  while (p + 8 <= fin) {
    const tipo = ascii(b, p, 4);
    const largo = le32(b, p + 4);
    const final = p + 8 + largo;
    if (final > fin) return null;
    const cuerpo = b.subarray(p + 8, final);
    const relleno = largo & 1 ? new Uint8Array(1) : new Uint8Array(0);
    const cabecera = b.subarray(p, p + 8);
    if (tipo === "VP8X") {
      if (largo < 10 || (cuerpo[0]! & 0x02)) return null;
      ancho = 1 + (cuerpo[4]! | (cuerpo[5]! << 8) | (cuerpo[6]! << 16));
      alto = 1 + (cuerpo[7]! | (cuerpo[8]! << 8) | (cuerpo[9]! << 16));
      const limpio = cuerpo.slice();
      limpio[0] = limpio[0]! & ~(0x20 | 0x08 | 0x04);
      trozos.push(cabecera, limpio, relleno);
    } else if (tipo === "VP8 ") {
      if (largo < 10 || !igual(cuerpo, 3, [0x9d, 0x01, 0x2a])) return null;
      if (!ancho) {
        ancho = le16(cuerpo, 6) & 0x3fff;
        alto = le16(cuerpo, 8) & 0x3fff;
      }
      datos = true;
      trozos.push(cabecera, cuerpo, relleno);
    } else if (tipo === "VP8L") {
      if (largo < 5 || cuerpo[0] !== 0x2f) return null;
      if (!ancho) {
        const bits = le32(cuerpo, 1);
        ancho = (bits & 0x3fff) + 1;
        alto = ((bits >>> 14) & 0x3fff) + 1;
      }
      datos = true;
      trozos.push(cabecera, cuerpo, relleno);
    } else if (tipo === "ALPH") trozos.push(cabecera, cuerpo, relleno);
    else if (tipo === "ANIM" || tipo === "ANMF") return null;
    p = final + (largo & 1);
  }
  if (!datos || ancho < 1 || alto < 1 || ancho > maxLado || alto > maxLado) return null;
  const cuerpo = unir(trozos);
  const cabecera = new Uint8Array(12);
  cabecera.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(cabecera.buffer).setUint32(4, cuerpo.length + 4, true);
  cabecera.set([0x57, 0x45, 0x42, 0x50], 8);
  return unir([cabecera, cuerpo]);
}

/** ICO: el icono más grande que venga como PNG (los de mapa de bits antiguos no se aceptan). */
function pngDeIco(b: Uint8Array): Uint8Array | null {
  const n = le16(b, 4);
  if (n < 1 || n > 64 || b.length < 6 + 16 * n) return null;
  let mejor: { area: number; datos: Uint8Array } | null = null;
  for (let i = 0; i < n; i++) {
    const o = 6 + 16 * i;
    const area = (b[o]! || 256) * (b[o + 1]! || 256);
    const inicio = le32(b, o + 12);
    const largo = le32(b, o + 8);
    if (inicio + largo > b.length || !igual(b, inicio, PNG)) continue;
    if (!mejor || area > mejor.area) mejor = { area, datos: b.subarray(inicio, inicio + largo) };
  }
  return mejor?.datos ?? null;
}

/**
 * Lo que se guarda de una imagen que llegó de fuera: el tipo se decide por los bytes, se quitan los metadatos y se
 * rechaza lo que pasa de tamaño. GIF, BMP y cualquier otra cosa dan null.
 */
export function normalizarImagen(bytes: Uint8Array, opciones: OpcionesDeImagen = {}): ImagenNormalizada | null {
  const maxBytes = opciones.maxBytes ?? MAX_BYTES;
  const maxLado = opciones.maxLado ?? MAX_LADO;
  if (bytes.length === 0 || bytes.length > Math.max(maxBytes * 4, MAX_SVG_ENTRADA)) return null;
  const tipo = detectarTipo(bytes);
  let resultado: ImagenNormalizada | null = null;
  try {
    if (tipo === "png") {
      const b = normalizarPng(bytes, maxLado);
      if (b) resultado = { tipo: "image/png", bytes: b };
    } else if (tipo === "jpeg") {
      const b = normalizarJpeg(bytes, maxLado);
      if (b) resultado = { tipo: "image/jpeg", bytes: b };
    } else if (tipo === "webp") {
      const b = normalizarWebp(bytes, maxLado);
      if (b) resultado = { tipo: "image/webp", bytes: b };
    } else if (tipo === "ico") {
      const png = pngDeIco(bytes);
      const b = png && normalizarPng(png, maxLado);
      if (b) resultado = { tipo: "image/png", bytes: b };
    } else if (tipo === "svg") {
      const s = sanearSvg(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ""));
      if (s) resultado = { tipo: "image/svg+xml", bytes: new TextEncoder().encode(s) };
    }
  } catch {
    return null;
  }
  return resultado && resultado.bytes.length <= maxBytes ? resultado : null;
}

// ------------------------------------------------------------------ fotos de los registros (campo «imagen»)

export type TipoDeFoto = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/avif";
export interface FotoNormalizada {
  tipo: TipoDeFoto;
  bytes: Uint8Array;
  ancho: number;
  alto: number;
}
/** Por qué una imagen no se guarda; el texto sale tal cual en la ficha, así que nunca lleva nada de la imagen ni de su dirección. */
export const MOTIVOS_DE_FOTO = {
  no_imagen: "El archivo no es una imagen que Nodo acepte (solo PNG, JPEG, WebP, GIF o AVIF).",
  svg: "Un SVG no se guarda: es código, no una foto.",
  danada: "La imagen está dañada o incompleta.",
  pesada: "La imagen pesa más de 5 MB.",
  enorme: "La imagen tiene demasiados píxeles (máximo 8192 por lado y 40 millones en total).",
} as const;
export type MotivoDeFoto = keyof typeof MOTIVOS_DE_FOTO;

export const FOTO_MAX_BYTES = 5 * 1024 * 1024;
export const FOTO_MAX_LADO = 8192;
export const FOTO_MAX_PIXELES = 40_000_000;

type Medidas = { ancho: number; alto: number } | null;

function medidasDeJpeg(b: Uint8Array): Medidas {
  let p = 2;
  while (p + 9 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1]!;
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { alto: (b[p + 5]! << 8) | b[p + 6]!, ancho: (b[p + 7]! << 8) | b[p + 8]! };
    if (m === 0xd9 || m === 0xda) return null;
    p += 2 + ((b[p + 2]! << 8) | b[p + 3]!);
  }
  return null;
}

function medidasDeWebp(b: Uint8Array): Medidas {
  for (let p = 12; p + 8 <= b.length; ) {
    const tipo = ascii(b, p, 4);
    const largo = le32(b, p + 4);
    const c = b.subarray(p + 8, p + 8 + largo);
    if (tipo === "VP8X" && c.length >= 10) return { ancho: 1 + (c[4]! | (c[5]! << 8) | (c[6]! << 16)), alto: 1 + (c[7]! | (c[8]! << 8) | (c[9]! << 16)) };
    if (tipo === "VP8 " && c.length >= 10) return { ancho: le16(c, 6) & 0x3fff, alto: le16(c, 8) & 0x3fff };
    if (tipo === "VP8L" && c.length >= 5) {
      const bits = le32(c, 1);
      return { ancho: (bits & 0x3fff) + 1, alto: ((bits >>> 14) & 0x3fff) + 1 };
    }
    p += 8 + largo + (largo & 1);
  }
  return null;
}

/** AVIF es ISO-BMFF: marca `avif` o `avis` en `ftyp` y las medidas en las cajas `ispe` (la mayor manda). */
function medidasDeAvif(b: Uint8Array): Medidas | "no" {
  if (b.length < 16 || ascii(b, 4, 4) !== "ftyp") return "no";
  const fin = Math.min(b.length, be32(b, 0));
  const marcas = [ascii(b, 8, 4)];
  for (let p = 16; p + 4 <= fin; p += 4) marcas.push(ascii(b, p, 4));
  if (!marcas.some((m) => m === "avif" || m === "avis")) return "no";
  let mejor: Medidas = null;
  const cabeza = b.subarray(0, Math.min(b.length, 65_536));
  for (let p = 0; p + 16 <= cabeza.length; p++) {
    if (cabeza[p] === 0x69 && ascii(cabeza, p, 4) === "ispe") {
      const m = { ancho: be32(cabeza, p + 8), alto: be32(cabeza, p + 12) };
      if (!mejor || m.ancho * m.alto > mejor.ancho * mejor.alto) mejor = m;
    }
  }
  return mejor;
}

/**
 * Lo que se guarda de la foto de un registro. El tipo sale de los bytes (PNG, JPEG, WebP, GIF o AVIF; un SVG es código y
 * no entra) y las medidas, de la propia cabecera: nada se decodifica aquí, así que una imagen que dice ser enorme se rechaza
 * antes de que alguien la abra. PNG, JPEG y WebP salen sin metadatos (GIF y AVIF se guardan tal cual). No se reduce: sin un decodificador, lo que cabe en el tope
 * se guarda tal cual.
 */
export function normalizarFoto(bytes: Uint8Array): { foto: FotoNormalizada } | { motivo: MotivoDeFoto } {
  if (bytes.length > FOTO_MAX_BYTES) return { motivo: "pesada" };
  const detectado = detectarTipo(bytes);
  if (detectado === "svg") return { motivo: "svg" };
  if (detectado === "ico") return { motivo: "no_imagen" };
  let tipo: TipoDeFoto;
  let medidas: Medidas | "no";
  if (detectado === "png") {
    tipo = "image/png";
    medidas = bytes.length >= 24 ? { ancho: be32(bytes, 16), alto: be32(bytes, 20) } : null;
  } else if (detectado === "jpeg") {
    tipo = "image/jpeg";
    medidas = medidasDeJpeg(bytes);
  } else if (detectado === "webp") {
    tipo = "image/webp";
    medidas = medidasDeWebp(bytes);
  } else if (detectado === "gif") {
    tipo = "image/gif";
    medidas = bytes.length >= 11 && bytes[bytes.length - 1] === 0x3b ? { ancho: le16(bytes, 6), alto: le16(bytes, 8) } : null;
  } else {
    // detectarTipo no conoce AVIF: llega como «desconocido» y se reconoce por su cajón `ftyp`
    tipo = "image/avif";
    medidas = medidasDeAvif(bytes);
    if (medidas === "no") return { motivo: "no_imagen" };
  }
  if (!medidas || medidas.ancho < 1 || medidas.alto < 1) return { motivo: "danada" };
  if (medidas.ancho > FOTO_MAX_LADO || medidas.alto > FOTO_MAX_LADO || medidas.ancho * medidas.alto > FOTO_MAX_PIXELES) return { motivo: "enorme" };
  const limpio = tipo === "image/gif" || tipo === "image/avif" ? bytes : normalizarImagen(bytes, { maxBytes: FOTO_MAX_BYTES, maxLado: FOTO_MAX_LADO })?.bytes;
  return limpio ? { foto: { tipo, bytes: limpio, ancho: medidas.ancho, alto: medidas.alto } } : { motivo: "danada" };
}

/** Valida la foto ya re-codificada por el navegador; no acepta formatos activos ni confía en su MIME. */
export function validarFotoDePerfil(bytes: Uint8Array): { tipo: "image/webp" | "image/jpeg"; ancho: number; alto: number } | { error: string } {
  if (bytes.length > 200 * 1024) return { error: "La foto pesa más de 200 KB." };
  const tipo = detectarTipo(bytes);
  let medidas: Medidas = null;
  if (tipo === "jpeg") medidas = medidasDeJpeg(bytes);
  if (tipo === "webp") medidas = medidasDeWebp(bytes);
  if (!medidas) return { error: "El archivo no es una imagen WebP o JPEG válida." };
  if (medidas.ancho < 1 || medidas.alto < 1 || medidas.ancho > 512 || medidas.alto > 512) return { error: "La foto debe medir como máximo 512 × 512 píxeles." };
  return { tipo: tipo === "webp" ? "image/webp" : "image/jpeg", ...medidas };
}
