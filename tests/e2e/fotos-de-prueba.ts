import { crc32, deflateSync } from "node:zlib";

// Imágenes de prueba hechas aquí, sin red: un PNG de verdad (se abre en cualquier visor) con un degradado y una forma al centro.

const be32 = (n: number) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const trozo = (tipo: string, datos: Buffer) => Buffer.concat([be32(datos.length), Buffer.from(tipo), datos, be32(crc32(Buffer.concat([Buffer.from(tipo), datos])))]);

type Color = [number, number, number];

/** Un degradado diagonal entre dos colores con un círculo claro al centro: se distingue una foto de otra a simple vista. */
export function fotoDePrueba(desde: Color, hasta: Color, ancho = 320, alto = 240): Buffer {
  const filas: Buffer[] = [];
  const cx = ancho / 2;
  const cy = alto / 2;
  const radio = Math.min(ancho, alto) * 0.28;
  for (let y = 0; y < alto; y++) {
    const fila = Buffer.alloc(1 + ancho * 3);
    for (let x = 0; x < ancho; x++) {
      const t = (x / ancho + y / alto) / 2;
      let c = desde.map((v, i) => Math.round(v + (hasta[i]! - v) * t));
      const d = Math.hypot(x - cx, y - cy);
      if (d < radio) c = c.map((v) => Math.round(v + (255 - v) * 0.78));
      else if (d < radio + 3) c = c.map((v) => Math.round(v * 0.7));
      fila.set(c, 1 + x * 3);
    }
    filas.push(fila);
  }
  const ihdr = Buffer.concat([be32(ancho), be32(alto), Buffer.from([8, 2, 0, 0, 0])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", ihdr), trozo("IDAT", deflateSync(Buffer.concat(filas))), trozo("IEND", Buffer.alloc(0))]);
}
