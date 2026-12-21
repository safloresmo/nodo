import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { test } from "node:test";
import { FOTO_MAX_BYTES, normalizarFoto, validarFotoDePerfil } from "../src/imagen.ts";

const bytes = (...partes: (number[] | Uint8Array | string)[]) => Uint8Array.from(partes.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : [...p])));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >>> 8) & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const trozo = (tipo: string, datos: number[] | Uint8Array) => {
  const cuerpo = bytes(tipo, datos);
  return bytes(be32(datos.length), cuerpo, be32(crc32(cuerpo)));
};
// las medidas viven en la cabecera: una imagen «enorme» no necesita ocupar nada
const png = (ancho: number, alto: number, extras: [string, number[]][] = []) =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], trozo("IHDR", [...be32(ancho), ...be32(alto), 8, 0, 0, 0, 0]), ...extras.map(([t, d]) => trozo(t, d)), trozo("IDAT", deflateSync(bytes([0, 0]))), trozo("IEND", []));
const jpeg = (ancho: number, alto: number) => bytes([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, ...be16(alto), ...be16(ancho), 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 3, 0xff, 0xd9]);
const webp = (ancho: number, alto: number) => {
  const l = ((ancho - 1) & 0x3fff) | (((alto - 1) & 0x3fff) << 14);
  const cuerpo = bytes("VP8L", le32(5), [0x2f, ...le32(l)], [0]);
  return bytes("RIFF", le32(cuerpo.length + 4), "WEBP", cuerpo);
};
const gif = (ancho: number, alto: number) => bytes("GIF89a", le16(ancho), le16(alto), [0, 0, 0, 0x3b]);
const avif = (ancho: number, alto: number) => bytes(be32(24), "ftyp", "avif", [0, 0, 0, 0], "avif", "mif1", be32(20), "ispe", [0, 0, 0, 0], be32(ancho), be32(alto));

test("cada formato admitido se reconoce por sus bytes y trae sus medidas", () => {
  for (const [tipo, datos] of [["image/png", png(30, 20)], ["image/jpeg", jpeg(30, 20)], ["image/webp", webp(30, 20)], ["image/gif", gif(30, 20)], ["image/avif", avif(30, 20)]] as const) {
    const r = normalizarFoto(datos);
    assert.ok("foto" in r, tipo);
    assert.equal(r.foto.tipo, tipo);
    assert.deepEqual([r.foto.ancho, r.foto.alto], [30, 20], tipo);
  }
});

test("PNG y JPEG salen sin metadatos; lo demás se guarda tal cual", () => {
  const conTexto = png(4, 4, [["tEXt", [...Buffer.from("Author\0alguien")]]]);
  const r = normalizarFoto(conTexto);
  assert.ok("foto" in r);
  assert.ok(!Buffer.from(r.foto.bytes).includes("alguien"));
  const j = normalizarFoto(jpeg(4, 4));
  assert.ok("foto" in j);
  assert.ok(!Buffer.from(j.foto.bytes).includes(Buffer.from([0xff, 0xe1])));
});

test("un SVG es código y no entra, venga como venga", () => {
  assert.deepEqual(normalizarFoto(bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script></svg>')), { motivo: "svg" });
  assert.deepEqual(normalizarFoto(bytes('<?xml version="1.0"?><svg viewBox="0 0 1 1"/>')), { motivo: "svg" });
});

test("HTML, texto, ejecutables e iconos no son fotos", () => {
  for (const x of [bytes("<html><img src=x onerror=alert(1)></html>"), bytes("hola"), bytes("MZ", [0x90, 0]), bytes([0, 0, 1, 0, 1, 0, 0, 0, 0, 0]), new Uint8Array(0)]) assert.deepEqual(normalizarFoto(x), { motivo: "no_imagen" });
  // un cajón ISO-BMFF que no es AVIF (un MP4)
  assert.deepEqual(normalizarFoto(bytes(be32(24), "ftyp", "isom", [0, 0, 0, 0], "isom", "mp41")), { motivo: "no_imagen" });
});

test("lo dañado o incompleto se rechaza", () => {
  assert.deepEqual(normalizarFoto(png(10, 10).subarray(0, 40)), { motivo: "danada" });
  assert.deepEqual(normalizarFoto(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 2])), { motivo: "danada" });
  assert.deepEqual(normalizarFoto(bytes("GIF89a", le16(5), le16(5))), { motivo: "danada" });
  assert.deepEqual(normalizarFoto(bytes(be32(24), "ftyp", "avif", [0, 0, 0, 0], "avif", "mif1")), { motivo: "danada" });
});

test("las bombas de dimensiones se rechazan por la cabecera, sin decodificar", () => {
  for (const [nombre, datos] of [["png", png(9000, 100)], ["png alto", png(100, 9000)], ["jpeg", jpeg(60000, 10)], ["webp", webp(9000, 10)], ["gif", gif(65535, 65535)], ["avif", avif(100_000, 100_000)], ["área", png(7000, 7000)]] as const) {
    assert.deepEqual(normalizarFoto(datos), { motivo: "enorme" }, nombre);
  }
  assert.ok("foto" in normalizarFoto(png(8000, 4000)));
});

test("pasar del tope de bytes se rechaza", () => {
  assert.deepEqual(normalizarFoto(new Uint8Array(FOTO_MAX_BYTES + 1)), { motivo: "pesada" });
});

test("la foto de perfil solo admite WebP o JPEG chicos por su cabecera", () => {
  assert.deepEqual(validarFotoDePerfil(webp(256, 256)), { tipo: "image/webp", ancho: 256, alto: 256 });
  assert.deepEqual(validarFotoDePerfil(jpeg(256, 256)), { tipo: "image/jpeg", ancho: 256, alto: 256 });
  assert.match((validarFotoDePerfil(bytes("<svg></svg>")) as { error: string }).error, /WebP o JPEG/);
  assert.match((validarFotoDePerfil(bytes("<html>fake</html>")) as { error: string }).error, /WebP o JPEG/);
  assert.match((validarFotoDePerfil(webp(513, 20)) as { error: string }).error, /512/);
  assert.match((validarFotoDePerfil(new Uint8Array(200 * 1024 + 1)) as { error: string }).error, /200 KB/);
});
