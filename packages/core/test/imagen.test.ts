import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { test } from "node:test";
import { detectarTipo, normalizarImagen, sanearSvg } from "../src/imagen.ts";

const bytes = (...partes: (number[] | Uint8Array | string)[]) => Uint8Array.from(partes.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : [...p])));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const trozo = (tipo: string, datos: number[] | Uint8Array) => {
  const cuerpo = bytes(tipo, datos);
  return bytes(be32(datos.length), cuerpo, be32(crc32(cuerpo)));
};
const FIRMA = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Un PNG de verdad (se abre en cualquier visor) con los bloques extra que se pidan. */
function png(ancho = 2, alto = 2, extras: [string, number[]][] = []) {
  const fila = bytes([0], new Array(ancho * 4).fill(255));
  const datos = deflateSync(bytes(...Array.from({ length: alto }, () => fila)));
  return bytes(FIRMA, trozo("IHDR", [...be32(ancho), ...be32(alto), 8, 6, 0, 0, 0]), ...extras.map(([t, d]) => trozo(t, d)), trozo("IDAT", datos), trozo("IEND", []));
}
const tiposDe = (p: Uint8Array) => {
  const salida: string[] = [];
  for (let i = 8; i < p.length; ) {
    const largo = ((p[i]! << 24) | (p[i + 1]! << 16) | (p[i + 2]! << 8) | p[i + 3]!) >>> 0;
    salida.push(String.fromCharCode(...p.subarray(i + 4, i + 8)));
    i += 12 + largo;
  }
  return salida;
};

// ---------------------------------------------------------------- tipo real

test("el tipo sale de los bytes, no del nombre ni de lo que diga quien lo manda", () => {
  assert.equal(detectarTipo(png()), "png");
  assert.equal(detectarTipo(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0])), "jpeg");
  assert.equal(detectarTipo(bytes("RIFF", le32(4), "WEBP")), "webp");
  assert.equal(detectarTipo(bytes("GIF89a", [0, 0])), "gif");
  assert.equal(detectarTipo(bytes([0, 0, 1, 0, 1, 0])), "ico");
  assert.equal(detectarTipo(bytes('<?xml version="1.0"?>\n<!-- x -->\n<svg viewBox="0 0 1 1"></svg>')), "svg");
  assert.equal(detectarTipo(new TextEncoder().encode("\uFEFF  <svg viewBox='0 0 1 1'/>")), "svg");
  // una página que solo menciona un svg, un script o un ejecutable no son imágenes
  assert.equal(detectarTipo(bytes("<html><body><svg></svg></body></html>")), "desconocido");
  assert.equal(detectarTipo(bytes("<script>alert(1)</script>")), "desconocido");
  assert.equal(detectarTipo(bytes("MZ\u0090\u0000")), "desconocido");
  assert.equal(detectarTipo(new Uint8Array(0)), "desconocido");
});

test("un archivo disfrazado se rechaza o se trata por lo que es", () => {
  assert.equal(normalizarImagen(bytes("<html><script>alert(1)</script></html>")), null);
  assert.equal(normalizarImagen(bytes("GIF89a", new Array(40).fill(0))), null);
  assert.equal(normalizarImagen(bytes("BM", new Array(60).fill(0))), null);
  assert.equal(normalizarImagen(new Uint8Array(0)), null);
  // un PNG con otra cabecera de contenido sigue siendo un PNG: lo dice la firma
  assert.equal(normalizarImagen(png())?.tipo, "image/png");
  // un PNG con una firma que no cierra no es nada
  assert.equal(normalizarImagen(bytes(FIRMA.slice(0, 5), [1, 2, 3])), null);
});

// ---------------------------------------------------------------- PNG

test("PNG: se quitan texto, fecha y perfiles y se conserva lo que dibuja", () => {
  const sucio = png(4, 4, [["tEXt", [...Buffer.from("Author\0alguien")]], ["tIME", [7, 234, 12, 13, 1, 2, 3]], ["eXIf", [1, 2, 3, 4]], ["iCCP", [112, 0, 0, 1, 2]], ["tRNS", [0, 0]]]);
  const limpio = normalizarImagen(sucio)!;
  assert.equal(limpio.tipo, "image/png");
  assert.deepEqual(tiposDe(limpio.bytes), ["IHDR", "tRNS", "IDAT", "IEND"]);
  assert.ok(limpio.bytes.length < sucio.length);
});

test("PNG: tamaño de imagen, cortes y estructuras raras", () => {
  assert.equal(normalizarImagen(png(1025, 1))?.tipo, undefined);
  assert.equal(normalizarImagen(png(1024, 1))?.tipo, "image/png");
  assert.equal(normalizarImagen(png(1, 1), { maxLado: 0 }), null);
  const p = png();
  assert.equal(normalizarImagen(p.subarray(0, p.length - 20)), null);
  // sin IEND
  assert.equal(normalizarImagen(p.subarray(0, p.length - 12)), null);
  // un bloque que declara más largo del que hay
  assert.equal(normalizarImagen(bytes(FIRMA, be32(9999), "IHDR", [0, 0])), null);
  // el primer bloque no es IHDR
  assert.equal(normalizarImagen(bytes(FIRMA, trozo("IDAT", [1, 2]), trozo("IEND", []))), null);
  // tope de bytes
  assert.equal(normalizarImagen(p, { maxBytes: 10 }), null);
});

// ---------------------------------------------------------------- JPEG

function jpeg(extras: number[][] = [], ancho = 8, alto = 8) {
  const seg = (marca: number, datos: number[]) => [0xff, marca, (datos.length + 2) >> 8, (datos.length + 2) & 255, ...datos];
  return bytes([0xff, 0xd8], ...extras, seg(0xdb, new Array(65).fill(1)), seg(0xc0, [8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0]), seg(0xda, [1, 1, 0, 0, 63, 0]), [1, 2, 3, 4], [0xff, 0xd9]);
}
const seg = (marca: number, datos: number[]) => [0xff, marca, (datos.length + 2) >> 8, (datos.length + 2) & 255, ...datos];

test("JPEG: fuera EXIF, perfiles y comentarios; la imagen queda igual", () => {
  const exif = seg(0xe1, [...Buffer.from("Exif\0\0"), 1, 2, 3, 4]);
  const icc = seg(0xe2, [...Buffer.from("ICC_PROFILE\0"), 1]);
  const comentario = seg(0xfe, [...Buffer.from("escrito en la oficina de alguien")]);
  const jfif = seg(0xe0, [...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const adobe = seg(0xee, [...Buffer.from("Adobe"), 0, 100, 0, 0, 0, 0, 1]);
  const sucio = jpeg([jfif, exif, icc, comentario, adobe]);
  const limpio = normalizarImagen(sucio)!;
  assert.equal(limpio.tipo, "image/jpeg");
  const texto = Buffer.from(limpio.bytes).toString("latin1");
  assert.ok(!texto.includes("Exif") && !texto.includes("ICC_PROFILE") && !texto.includes("oficina") && !texto.includes("JFIF"));
  assert.ok(texto.includes("Adobe"), "el segmento que decide los colores se queda");
  assert.deepEqual([...limpio.bytes.subarray(limpio.bytes.length - 6)], [...sucio.subarray(sucio.length - 6)]);
});

test("JPEG: sin tamaño, demasiado grande, sin final o cortado se rechaza", () => {
  assert.equal(normalizarImagen(jpeg([], 2000, 10)), null);
  assert.equal(normalizarImagen(jpeg().subarray(0, 30)), null);
  const sinFin = jpeg();
  assert.equal(normalizarImagen(sinFin.subarray(0, sinFin.length - 2)), null);
  assert.equal(normalizarImagen(bytes([0xff, 0xd8, 0xff, 0xd9])), null);
});

// ---------------------------------------------------------------- WebP

const trozoWebp = (tipo: string, datos: number[]) => bytes(tipo, le32(datos.length), datos, datos.length & 1 ? [0] : []);
const webp = (...trozos: Uint8Array[]) => {
  const cuerpo = bytes(...trozos);
  return bytes("RIFF", le32(cuerpo.length + 4), "WEBP", cuerpo);
};
const vp8l = (ancho: number, alto: number) => trozoWebp("VP8L", [0x2f, ...le32((ancho - 1) | ((alto - 1) << 14)), 0, 0, 0]);

test("WebP: se conserva la imagen y se quitan EXIF, XMP y perfil, con el tamaño de la cabecera al día", () => {
  const sucio = webp(trozoWebp("VP8X", [0x20 | 0x10 | 0x08 | 0x04, 0, 0, 0, 3, 0, 0, 3, 0, 0]), trozoWebp("ICCP", [1, 2, 3]), vp8l(4, 4), trozoWebp("EXIF", [1, 2, 3]), trozoWebp("XMP ", [1, 2, 3, 4, 5]));
  const limpio = normalizarImagen(sucio)!;
  assert.equal(limpio.tipo, "image/webp");
  const t = Buffer.from(limpio.bytes).toString("latin1");
  assert.ok(!t.includes("EXIF") && !t.includes("XMP ") && !t.includes("ICCP"));
  assert.ok(t.includes("VP8L") && t.includes("VP8X"));
  const dv = new DataView(limpio.bytes.buffer, limpio.bytes.byteOffset);
  assert.equal(dv.getUint32(4, true) + 8, limpio.bytes.length);
  // el indicador de EXIF, XMP y perfil de VP8X quedó apagado y el de transparencia sigue
  assert.equal(limpio.bytes[20], 0x10);
});

test("WebP: animado, sin imagen o enorme se rechaza", () => {
  assert.equal(normalizarImagen(webp(trozoWebp("VP8X", [0x02, 0, 0, 0, 3, 0, 0, 3, 0, 0]), vp8l(4, 4))), null);
  assert.equal(normalizarImagen(webp(trozoWebp("EXIF", [1, 2]))), null);
  assert.equal(normalizarImagen(webp(vp8l(5000, 5))), null);
  assert.equal(normalizarImagen(webp(vp8l(16, 16)))?.tipo, "image/webp");
  assert.equal(normalizarImagen(webp(trozoWebp("VP8L", [0x00, 0, 0, 0, 0, 0]))), null);
});

// ---------------------------------------------------------------- ICO

function ico(...entradas: Uint8Array[]) {
  const cabecera = bytes([0, 0, 1, 0, entradas.length, 0]);
  let desplazamiento = 6 + 16 * entradas.length;
  const directorio = entradas.map((e, i) => {
    const lado = i === 0 ? 16 : 32;
    const d = bytes([lado, lado, 0, 0, 1, 0, 32, 0], le32(e.length), le32(desplazamiento));
    desplazamiento += e.length;
    return d;
  });
  return bytes(cabecera, ...directorio, ...entradas);
}

test("ICO: sale el PNG más grande, sin metadatos; uno de mapa de bits antiguo no se acepta", () => {
  const grande = png(32, 32, [["tEXt", [65, 0, 66]]]);
  const resultado = normalizarImagen(ico(png(16, 16), grande))!;
  assert.equal(resultado.tipo, "image/png");
  assert.deepEqual(tiposDe(resultado.bytes), ["IHDR", "IDAT", "IEND"]);
  const ancho = new DataView(resultado.bytes.buffer, resultado.bytes.byteOffset).getUint32(16);
  assert.equal(ancho, 32);
  assert.equal(normalizarImagen(ico(bytes([40, 0, 0, 0], new Array(60).fill(0)))), null);
  assert.equal(normalizarImagen(bytes([0, 0, 1, 0, 200, 0])), null);
});

// ---------------------------------------------------------------- SVG

/** Nada de esto puede quedar en un SVG ya saneado. */
const PELIGROSO = /<\s*(script|style|foreignObject|use|image|a|iframe|object|embed|animate|set|text|title|html|body|link|meta)\b|\bon[a-z]+\s*=|javascript:|href|xlink|<!|<\?|&|url\(\s*[^#\s]|@import|expression\(|data:|\bstyle\s*=|\bclass\s*=/i;
const SANO = '<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>';

function seguro(entrada: string, opciones?: { relleno?: string }) {
  const salida = sanearSvg(entrada, opciones);
  if (salida !== null) {
    assert.doesNotMatch(salida, PELIGROSO, `quedó algo peligroso en: ${salida}`);
    assert.match(salida, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[-\d. ]+"/);
    assert.ok(salida.endsWith("</svg>"));
  }
  return salida;
}

test("SVG: un icono normal pasa y sale con lo mismo que entró", () => {
  assert.equal(seguro('<?xml version="1.0"?><svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Visa</title><path d="M9.1 8.2L5.9 15.7z"/></svg>'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M9.1 8.2L5.9 15.7z"/></svg>');
  assert.equal(seguro('<svg width="48" height="48"><circle cx="24" cy="24" r="20" fill="#E50914"/></svg>'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#E50914"/></svg>');
  const degradado = seguro('<svg viewBox="0 0 10 10"><defs><linearGradient id="g1" gradientUnits="userSpaceOnUse" x1="0" x2="10"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="10" height="10" fill="url(#g1)"/></svg>')!;
  assert.match(degradado, /<linearGradient id="g1" gradientUnits="userSpaceOnUse"/);
  assert.match(degradado, /fill="url\(#g1\)"/);
});

test("SVG: el relleno pedido pinta lo que no tiene color y solo acepta #RRGGBB", () => {
  assert.match(seguro(SANO, { relleno: "#F1F3F5" })!, /<svg [^>]*fill="#F1F3F5"/);
  assert.equal(sanearSvg(SANO, { relleno: 'red" onload="x' }), null);
  assert.equal(sanearSvg(SANO, { relleno: "url(#a)" }), null);
});

test("SVG: guiones, eventos, estilos y todo lo activo se quitan", () => {
  const casos = [
    '<svg viewBox="0 0 1 1"><script>alert(1)</script><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1" onload="alert(1)"><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" onclick="alert(1)" OnMouseOver=alert(1)/></svg>',
    '<svg viewBox="0 0 1 1"><SCRIPT>alert(1)</SCRIPT><PATH D="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><style>@import url(https://evil.example/x.css); path{fill:url(https://evil.example/a)}</style><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" style="fill:url(https://evil.example/a)"/></svg>',
    '<svg viewBox="0 0 1 1"><foreignObject><iframe src="https://evil.example"></iframe><body onload="x()"/></foreignObject></svg>',
    '<svg viewBox="0 0 1 1"><use href="https://evil.example/s.svg#a"/><use xlink:href="data:image/svg+xml;base64,PHN2Zz4="/></svg>',
    '<svg viewBox="0 0 1 1"><image href="https://evil.example/pixel.png" width="1" height="1"/></svg>',
    '<svg viewBox="0 0 1 1"><a href="javascript:alert(1)"><path d="M0 0"/></a></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0"><animate attributeName="d" to="M1 1"/><set attributeName="fill" to="red"/></path></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" fill="url(https://evil.example/f#a)"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" fill="url( javascript:alert(1) )"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" clip-path="url(//evil.example/c#x)"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0&#x22; onload=&#x22;alert(1)"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0 &lt;script&gt;"/></svg>',
    '<svg viewBox="0 0 1 1"><path d=\'M0 0"onload="alert(1)\'/></svg>',
    '<svg viewBox="0 0 1 1"><text>hola <tspan onload="x()">mundo</tspan></text><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><![CDATA[<script>alert(1)</script>]]><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><!-- <script>alert(1)</script> --><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><scr<script>ipt>alert(1)</scr</script>ipt><path d="M0 0"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" id="a&quot;b"/></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0" transform="translate(1) javascript:alert(1)"/></svg>',
  ];
  for (const caso of casos) {
    const s = seguro(caso);
    // si la imagen sobrevive, es sin lo activo
    if (s) assert.doesNotMatch(s, /alert|evil|CDATA/i, caso);
  }
});

test("SVG: una entidad externa no se expande ni deja rastro", () => {
  const xxe = '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY leer SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 1 1"><text>&leer;</text><path d="M0 0"/></svg>';
  assert.equal(detectarTipo(bytes(xxe)), "svg");
  const s = seguro(xxe)!;
  assert.doesNotMatch(s, /passwd|ENTITY|leer|DOCTYPE/);
  // la bomba de entidades tampoco: el texto nunca pasa
  const bomba = `<!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><svg viewBox="0 0 1 1"><path d="M0 0" id="&b;"/></svg>`;
  assert.ok(seguro(bomba) === null || !seguro(bomba)!.includes("&"));
});

test("SVG: lo que no es un SVG con tamaño, o se pasa de tamaño, se rechaza", () => {
  assert.equal(sanearSvg("<html><body>hola</body></html>"), null);
  assert.equal(sanearSvg("<svg><path d='M0 0'/></svg>"), null);
  assert.equal(sanearSvg('<svg viewBox="0 0 0 0"><path d="M0 0"/></svg>'), null);
  assert.equal(sanearSvg('<svg viewBox="0 0 a b"><path d="M0 0"/></svg>'), null);
  assert.equal(sanearSvg('<svg viewBox="0 0 1 1"/>'), null);
  assert.equal(sanearSvg(`<svg viewBox="0 0 1 1">${'<g>'.repeat(40)}<path d="M0 0"/></svg>`), null);
  assert.equal(sanearSvg(`<svg viewBox="0 0 1 1">${'<path d="M0 0"/>'.repeat(600)}</svg>`), null);
  assert.equal(sanearSvg(`<svg viewBox="0 0 1 1"><path d="${"M0 0 ".repeat(50_000)}"/></svg>`), null);
});

test("SVG: nada de lo que venga después del cierre ni dentro de otro svg sale suelto", () => {
  const s = seguro('<svg viewBox="0 0 1 1"><svg viewBox="0 0 9 9" onload="x()"><path d="M1 1"/></svg><path d="M2 2"/></svg><path d="M9 9"/><script>x()</script>')!;
  assert.equal((s.match(/<svg/g) ?? []).length, 1);
  assert.ok(!s.includes("M9 9"));
  assert.ok(s.includes("M1 1") && s.includes("M2 2"));
  assert.equal(seguro('<path d="M0 0"/><svg viewBox="0 0 1 1"><path d="M3 3"/></svg>'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M3 3"/></svg>');
});

test("SVG: un cierre sin apertura o desordenado no deja etiquetas rotas", () => {
  const s = seguro('<svg viewBox="0 0 1 1"></g></path><g><path d="M0 0"></g></svg>')!;
  assert.equal(s, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><g><path d="M0 0"></path></g></svg>');
});

test("normalizarImagen acepta un SVG ya limpio y descarta uno con solo guiones", () => {
  const bueno = normalizarImagen(bytes(SANO))!;
  assert.equal(bueno.tipo, "image/svg+xml");
  assert.match(new TextDecoder().decode(bueno.bytes), /^<svg /);
  assert.equal(normalizarImagen(bytes("<svg><script>alert(1)</script></svg>")), null);
});
