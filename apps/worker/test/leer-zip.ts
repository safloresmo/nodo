import assert from "node:assert/strict";
import { crc32, inflateRawSync } from "node:zlib";

/** Un lector mínimo escrito aparte del escritor: directorio central, y cada archivo con su CRC y su tamaño. */
export function leerZip(zip: Buffer): Map<string, Buffer> {
  const fin = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(fin >= 0, "falta el cierre del zip");
  const total = zip.readUInt16LE(fin + 10);
  let p = zip.readUInt32LE(fin + 16);
  const salida = new Map<string, Buffer>();
  for (let i = 0; i < total; i++) {
    assert.equal(zip.readUInt32LE(p), 0x02014b50);
    const metodo = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const comprimido = zip.readUInt32LE(p + 20);
    const tamano = zip.readUInt32LE(p + 24);
    const largoNombre = zip.readUInt16LE(p + 28);
    const desde = zip.readUInt32LE(p + 42);
    const nombre = zip.subarray(p + 46, p + 46 + largoNombre).toString("utf8");
    assert.equal(zip.readUInt32LE(desde), 0x04034b50);
    const datos = desde + 30 + zip.readUInt16LE(desde + 26) + zip.readUInt16LE(desde + 28);
    assert.equal(metodo, 8);
    const contenido = inflateRawSync(zip.subarray(datos, datos + comprimido));
    assert.equal(contenido.length, tamano, `${nombre}: tamaño`);
    assert.equal(crc32(contenido), crc, `${nombre}: crc`);
    // el descriptor que sigue repite los tres
    const d = datos + comprimido;
    assert.equal(zip.readUInt32LE(d), 0x08074b50);
    assert.deepEqual([zip.readUInt32LE(d + 4), zip.readUInt32LE(d + 8), zip.readUInt32LE(d + 12)], [crc, comprimido, tamano]);
    salida.set(nombre, contenido);
    p += 46 + largoNombre + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  return salida;
}
