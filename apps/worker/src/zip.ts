import { once } from "node:events";
import type { Writable } from "node:stream";
import { createDeflateRaw, crc32 } from "node:zlib";

// Un .zip escrito en flujo, sin cargar nada en memoria: cada archivo se comprime con deflate al pasar y sus tamaños y su
// CRC se anotan después (bit 3 de las banderas), así que no hace falta conocerlos de antemano. Sin ZIP64: un archivo o un
// total de 4 GB no caben, y quien lo usa pone un tope mucho menor. Lo comprueban las pruebas leyéndolo de vuelta y con unzip.

const U32 = 0xffffffff;
const hora = (d: Date): [number, number] => [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];

export type Trozo = string | Uint8Array;

export class ZipEnFlujo {
  readonly #salida: Writable;
  readonly #entradas: { nombre: Buffer; crc: number; comprimido: number; tamano: number; desde: number; hora: number; fecha: number }[] = [];
  #posicion = 0;
  #cerrado = false;

  constructor(salida: Writable) {
    this.#salida = salida;
  }

  async #escribir(b: Buffer): Promise<void> {
    const s = this.#salida;
    // una salida que ya falló o se cerró no avisa más: escribirle y esperar «drain» sería esperar para siempre
    if (s.destroyed) throw s.errored ?? new Error("la salida se cerró");
    this.#posicion += b.length;
    if (this.#posicion > U32) throw new Error("el archivo pasa de 4 GB");
    if (s.write(b)) return;
    const quieta = new AbortController();
    const cerrada = once(s, "close", { signal: quieta.signal }).then(() => {
      throw s.errored ?? new Error("la salida se cerró");
    });
    const libre = once(s, "drain", { signal: quieta.signal });
    cerrada.catch(() => {});
    libre.catch(() => {});
    try {
      await Promise.race([libre, cerrada]);
    } finally {
      quieta.abort();
    }
  }

  /** Añade un archivo. `producir` escribe su contenido por `escribir`, tantas veces como quiera; el nombre va con «/» y en UTF-8. */
  async archivo(nombre: string, producir: (escribir: (trozo: Trozo) => Promise<void>) => Promise<void>, fecha = new Date()): Promise<void> {
    if (this.#cerrado) throw new Error("el zip ya se cerró");
    const n = Buffer.from(nombre, "utf8");
    if (n.length === 0 || n.length > 65_535 || nombre.startsWith("/") || nombre.split("/").includes("..")) throw new Error("nombre de archivo no válido");
    const [h, f] = hora(fecha);
    const desde = this.#posicion;
    const cabecera = Buffer.alloc(30);
    cabecera.writeUInt32LE(0x04034b50, 0);
    cabecera.writeUInt16LE(20, 4);
    cabecera.writeUInt16LE(0x0808, 6); // UTF-8 en los nombres y tamaños al final
    cabecera.writeUInt16LE(8, 8); // deflate
    cabecera.writeUInt16LE(h, 10);
    cabecera.writeUInt16LE(f, 12);
    cabecera.writeUInt16LE(n.length, 26);
    await this.#escribir(Buffer.concat([cabecera, n]));

    const deflate = createDeflateRaw({ level: 6 });
    let comprimido = 0;
    let tamano = 0;
    let crc = 0;
    const consumo = (async () => {
      for await (const c of deflate) {
        comprimido += (c as Buffer).length;
        await this.#escribir(c as Buffer);
      }
    })();
    // si el consumo falla mientras se espera «drain», no se queda esperando para siempre
    consumo.catch(() => deflate.destroy());
    try {
      await producir(async (trozo) => {
        const b = typeof trozo === "string" ? Buffer.from(trozo, "utf8") : Buffer.from(trozo.buffer, trozo.byteOffset, trozo.byteLength);
        if (b.length === 0) return;
        tamano += b.length;
        crc = crc32(b, crc);
        if (!deflate.write(b)) await Promise.race([once(deflate, "drain"), consumo]);
      });
      deflate.end();
    } catch (error) {
      deflate.destroy();
      await consumo.catch(() => {});
      throw error;
    }
    await consumo;
    if (tamano > U32) throw new Error("un archivo pasa de 4 GB");
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc >>> 0, 4);
    descriptor.writeUInt32LE(comprimido, 8);
    descriptor.writeUInt32LE(tamano, 12);
    await this.#escribir(descriptor);
    this.#entradas.push({ nombre: n, crc: crc >>> 0, comprimido, tamano, desde, hora: h, fecha: f });
  }

  /** Escribe el directorio central y el cierre. No cierra la salida: quien la abrió la termina. */
  async cerrar(): Promise<void> {
    if (this.#cerrado) return;
    this.#cerrado = true;
    const inicio = this.#posicion;
    for (const e of this.#entradas) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0808, 8);
      c.writeUInt16LE(8, 10);
      c.writeUInt16LE(e.hora, 12);
      c.writeUInt16LE(e.fecha, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.comprimido, 20);
      c.writeUInt32LE(e.tamano, 24);
      c.writeUInt16LE(e.nombre.length, 28);
      c.writeUInt32LE(0o100644 * 65_536 + 0, 38); // permisos de un archivo normal, para quien lo abra en Unix
      c.writeUInt32LE(e.desde, 42);
      await this.#escribir(Buffer.concat([c, e.nombre]));
    }
    const tamanoDelDirectorio = this.#posicion - inicio;
    if (this.#entradas.length > 0xffff) throw new Error("demasiados archivos para un zip sin ZIP64");
    const fin = Buffer.alloc(22);
    fin.writeUInt32LE(0x06054b50, 0);
    fin.writeUInt16LE(this.#entradas.length, 8);
    fin.writeUInt16LE(this.#entradas.length, 10);
    fin.writeUInt32LE(tamanoDelDirectorio, 12);
    fin.writeUInt32LE(inicio, 16);
    await this.#escribir(fin);
  }
}
